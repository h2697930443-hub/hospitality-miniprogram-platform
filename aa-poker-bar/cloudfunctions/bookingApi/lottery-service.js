const crypto = require('crypto');

const hash = value => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 40);
const missing = error => /document.*(not exist|not found)|DOCUMENT_NOT_EXIST/i.test(error?.message || error?.errMsg || '');
const positiveInt = (value, label) => {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0 || number > 1000000) throw new Error(`${label}必须为1到1000000的整数`);
  return number;
};
const nonNegativeInt = (value, label) => {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > 1000000) throw new Error(`${label}必须为0到1000000的整数`);
  return number;
};

async function readDoc(database, collection, id) {
  try { return (await database.collection(collection).doc(id).get()).data || null; }
  catch (error) { if (missing(error)) return null; throw error; }
}

async function queryAll(database, collection, build, pageSize = 100) {
  const rows = [];
  for (let skip = 0; ; skip += pageSize) {
    let query = build(database.collection(collection));
    if (typeof query.skip === 'function') query = query.skip(skip);
    const page = await query.limit(pageSize).get();
    const data = page.data || [];
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

function randomTarget(min, max) { return crypto.randomInt(min, max + 1); }

function normalizedPrize(prize) {
  if (!prize || !prize.id) throw new Error('请选择抽奖奖品');
  const type = prize.type === 'coin' ? 'ap' : prize.type;
  const minDraws = positiveInt(prize.minDraws, '最小中奖次数');
  const maxDraws = positiveInt(prize.maxDraws, '最大中奖次数');
  if (minDraws > maxDraws) throw new Error('中奖次数范围无效');
  if (!['ap', 'mvp', 'drink_points', 'wine_voucher', 'drink_coupon', 'snack_gift', 'physical'].includes(type)) throw new Error('奖品类型无效');
  const amount = type === 'mvp' ? 3 : Number(prize.amount ?? 1);
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 1000000) throw new Error('奖品数量无效');
  if (['wine_voucher', 'drink_coupon'].includes(type) && amount > 20) throw new Error('单次酒券奖品数量不能超过20张');
  return { id: String(prize.id), name: String(prize.name || '抽奖奖品'), subtitle: String(prize.subtitle || ''), type, amount, image: String(prize.image || ''), minDraws, maxDraws };
}

function createLotteryService(db, mvp, transact, pickPrize, touchWalletLock) {
  async function ensureCollections() {
    for (const name of ['member_benefit_config', 'member_benefit_claims', 'member_points_ledger']) {
      try { await db.collection(name).limit(1).get(); } catch (error) {
        if (!/collection.*(not exist|not found)|COLLECTION_NOT_EXIST|-502005/i.test(error?.message || error?.errMsg || '')) throw error;
        try { await db.createCollection(name); } catch (createError) { if (!/exist|已存在/i.test(createError?.message || createError?.errMsg || '')) throw createError; }
      }
    }
  }

  async function pointsBalance(openid) {
    const rows = await queryAll(db, 'member_points_ledger', query => query.where({ openid }));
    return rows.filter(row => row.status === '已确认').reduce((sum, row) => sum + (['draw', 'withdraw', 'revoke_gift'].includes(row.type) ? -Math.abs(Number(row.points || 0)) : Math.abs(Number(row.points || 0))), 0);
  }

  async function usedStock(prizeId) {
    const rows = await queryAll(db, 'member_benefit_claims', query => query.where({ 'prize.id': prizeId, status: 'issued' }));
    return rows.reduce((sum, row) => sum + Math.max(1, Number(row.winCount || 1)), 0);
  }

  async function legacyClaim(openid, requestId) {
    return (await queryAll(db, 'member_benefit_claims', query => query.where({ openid, requestId }), 100))[0] || null;
  }

  async function issue(openid, requestId, profile, config, prizeId, rawDrawCount = 1) {
    if (!openid || !/^[\w-]{8,100}$/.test(String(requestId || ''))) throw new Error('抽奖请求无效');
    if (!prizeId) throw new Error('请选择抽奖奖品');
    const drawCount = rawDrawCount === undefined || rawDrawCount === null || rawDrawCount === '' ? 1 : Number(rawDrawCount);
    if (![1, 10, 50].includes(drawCount)) throw new Error('抽奖次数仅支持 1 次、10 次或 50 次');
    await mvp.ensure();
    await ensureCollections();
    const id = 'benefit_' + hash(`${openid}:${requestId}`);
    const previousOutside = await readDoc(db, 'member_benefit_claims', id);
    if (previousOutside) {
      if (String(previousOutside.prize?.id) !== String(prizeId) || Number(previousOutside.requestedDraws || 1) !== drawCount) throw new Error('重复抽奖请求奖品不一致');
      return { ok: true, repeated: true, claim: previousOutside };
    }
    const configured = (config?.prizes || []).find(item => String(item?.id) === String(prizeId));
    if (config?.enabled === false) throw new Error('抽奖活动暂未开放');
    if (!configured || configured.enabled === false) throw new Error('奖品不可抽取');
    const prize = normalizedPrize(configured);
    return transact(async transaction => {
      const previous = await readDoc(transaction, 'member_benefit_claims', id);
      if (previous) {
        if (String(previous.prize?.id) !== prize.id || Number(previous.requestedDraws || 1) !== drawCount) throw new Error('重复抽奖请求奖品不一致');
        return { ok: true, repeated: true, claim: previous };
      }
      const legacy = await legacyClaim(openid, requestId);
      if (legacy) {
        if (String(legacy.prize?.id) === prize.id && Number(legacy.requestedDraws || 1) === drawCount) return { ok: true, repeated: true, claim: legacy };
        throw new Error('重复抽奖请求奖品不一致');
      }
      const now = Date.now();
      await readDoc(transaction, 'member_benefit_config', 'issuance_lock');
      await transaction.collection('member_benefit_config').doc('issuance_lock').set({ data: { id: 'issuance_lock', updatedAt: now } });
      await touchWalletLock(transaction, openid, now);
      const balance = await pointsBalance(openid);
      if (balance < drawCount * 1000) throw new Error(drawCount === 1 ? '积分不足，每1000积分可抽1次' : `积分不足，连抽${drawCount}次需要${drawCount * 1000}积分`);
      const stockLimit = configured.stock == null ? null : nonNegativeInt(configured.stock, '奖品库存');
      let remainingStock = stockLimit == null ? Infinity : Math.max(0, stockLimit - (await usedStock(prize.id)));
      if (remainingStock <= 0) throw new Error('该奖品已领完');
      const progressId = `progress_${hash(`${openid}:${prize.id}`)}`;
      const oldProgress = await readDoc(transaction, 'member_benefit_config', progressId);
      let target = oldProgress?.target || randomTarget(prize.minDraws, prize.maxDraws);
      let progress = Number(oldProgress?.progress || 0);
      let actualDraws = 0;
      let winCount = 0;
      for (let i = 0; i < drawCount; i++) {
        if (remainingStock <= 0) break;
        actualDraws += 1;
        progress += 1;
        if (progress >= target) {
          winCount += 1;
          remainingStock -= 1;
          progress = 0;
          target = randomTarget(prize.minDraws, prize.maxDraws);
        }
      }
      const won = winCount > 0;
      const nextTarget = target;
      const nextProgress = progress;
      const stoppedByStock = actualDraws < drawCount;
      const publicPrize = { ...prize };
      delete publicPrize.minDraws;
      delete publicPrize.maxDraws;
      const claim = { id, requestId, openid, status: won ? 'issued' : 'missed', won, drawCount: actualDraws, requestedDraws: drawCount, winCount, stoppedByStock, progress: nextProgress, maxDraws: prize.maxDraws, prize: publicPrize, userName: profile?.name || '到店顾客', phone: profile?.phone || '', phoneLast4: String(profile?.phone || '').slice(-4), createdAt: now, updatedAt: now, ...(won ? { issuedAt: now, fulfillment: prize.type === 'physical' ? '到店领取' : '已到账' } : {}), ...(won && prize.type === 'physical' ? { printStatus: 'pending' } : {}) };
      const ledger = { id, openid, userId: openid, source: 'member_benefit', claimId: id, createdAt: now, updatedAt: now };
      await transaction.collection('member_points_ledger').doc(`draw_${id}`).set({ data: { ...ledger, id: `draw_${id}`, type: 'draw', points: actualDraws * 1000, drawCount: actualDraws, status: '已确认', reason: actualDraws > 1 ? `会员连抽${actualDraws}次消耗` : '会员抽奖消耗' } });
      if (won) {
        if (prize.type === 'mvp') for (let winIndex = 0; winIndex < winCount; winIndex++) await mvp.grantLottery(transaction, openid, winIndex === 0 ? id : `${id}_w${winIndex}`, now);
        else if (prize.type === 'ap') await transaction.collection('coin_ledger').doc(id).set({ data: { ...ledger, change: prize.amount * winCount, balanceType: 'ap', reason: '抽奖获得AP值' } });
        else if (prize.type === 'drink_points') await transaction.collection('point_ledger').doc(id).set({ data: { ...ledger, type: 'gift', points: prize.amount * winCount, status: '已确认', confirmedAt: now, reason: '抽奖获得酒量值' } });
        else if (prize.type === 'snack_gift') await transaction.collection('drink_coupons').doc(id).set({ data: { ...ledger, kind: 'snack_gift', name: prize.name, quantity: prize.amount * winCount, status: 'available' } });
        else if (prize.type === 'wine_voucher' || prize.type === 'drink_coupon') for (let index = 0; index < prize.amount * winCount; index++) await transaction.collection('wine_vouchers').doc(`${id}_wine_${index}`).set({ data: { ...ledger, id: `${id}_wine_${index}`, faceValue: 78, batchValue: 78, totalUnits: 2, usedUnits: 0, status: 'available' } });
      }
      await transaction.collection('member_benefit_config').doc(progressId).set({ data: { id: progressId, openid, prizeId: prize.id, progress: nextProgress, target: nextTarget, minDraws: prize.minDraws, maxDraws: prize.maxDraws, updatedAt: now } });
      await transaction.collection('member_benefit_claims').doc(id).set({ data: claim });
      return { ok: true, claim };
    });
  }

  async function status(openid, config) {
    if (!openid) throw new Error('无法识别当前用户');
    await ensureCollections();
    const points = await pointsBalance(openid);
    const prizes = [];
    for (const configured of config?.prizes || []) {
      if (!configured) continue;
      const prize = normalizedPrize(configured);
      const progress = await readDoc(db, 'member_benefit_config', `progress_${hash(`${openid}:${prize.id}`)}`);
      const stock = configured.stock == null ? null : nonNegativeInt(configured.stock, '奖品库存');
      const used = stock == null || stock === 0 ? 0 : await usedStock(prize.id);
      const current = Number(progress?.progress || 0);
      const percent = Math.min(100, Math.round(current / prize.maxDraws * 100));
      const enabled = config?.enabled !== false && configured.enabled !== false;
      prizes.push({ ...prize, progress: current, percent, progressPercent: percent, enabled, available: enabled && (stock == null || used < stock), remainingStock: stock == null ? null : Math.max(0, stock - used) });
    }
    return { ok: true, openid, pointsBalance: Math.max(0, points), drawCount: Math.max(0, Math.floor(Math.max(0, points) / 1000)), prizes };
  }

  return { issue, status };
}

module.exports = { createLotteryService, randomTarget };
