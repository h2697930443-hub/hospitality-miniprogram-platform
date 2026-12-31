const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLotteryService } = require('../cloudfunctions/bookingApi/lottery-service');

function harness() {
  let rows = new Map(), tail = Promise.resolve(), fail = '';
  const get = (name, source, transaction = false) => {
    const path = (row, key) => key.split('.').reduce((value, part) => value?.[part], row);
    const match = (row, filter) => Object.entries(filter).every(([key, expected]) => path(row, key) === expected);
    return {
      where(filter) { this.filter = filter; return this; },
      skip(value) { this.offset = value; return this; },
      limit(value) { this.max = value; return this; },
      async get() {
        let data = [...source.entries()].filter(([key]) => key.startsWith(name + '/')).map(([key, row]) => ({ _id: key.slice(name.length + 1), ...structuredClone(row) }));
        if (this.filter) data = data.filter(row => match(row, this.filter));
        return { data: data.slice(this.offset || 0, (this.offset || 0) + (this.max ?? 100)) };
      },
      async update({ data }) { for (const [key, row] of source) if (key.startsWith(name + '/')) source.set(key, { ...row, ...data }); },
    };
  };
  const database = source => ({ collection(name) { const query = get(name, source); return { ...query, doc(id) { const key = `${name}/${id}`; return { async get() { if (!source.has(key)) throw new Error('document does not exist'); return { data: { _id: id, ...structuredClone(source.get(key)) } }; }, async set({ data }) { if (fail === name) throw new Error('simulated write failure'); source.set(key, structuredClone(data)); }, async update({ data }) { if (fail === name) throw new Error('simulated write failure'); source.set(key, { ...source.get(key), ...data }); } }; }, async add({ data }) { source.set(`${name}/new-${source.size}`, structuredClone(data)); } }; } });
  const db = { collection(name) { return database(rows).collection(name); }, createCollection: async () => {} };
  db.runTransaction = work => { const result = tail.then(async () => { const copy = new Map([...rows].map(([key, row]) => [key, structuredClone(row)])); const out = await work(database(copy)); rows = copy; return out; }); tail = result.catch(() => {}); return result; };
  return { db, seed(name, id, value) { rows.set(`${name}/${id}`, structuredClone(value)); }, rows: () => rows, fail(value) { fail = value; } };
}

function setup({ minDraws = 2, maxDraws = minDraws, type = 'mvp' } = {}) {
  const h = harness();
  h.seed('member_points_ledger', 'deposit', { openid: 'customer', type: 'gift', points: 5000, status: '已确认' });
  const mvp = { ensure: async () => {}, grantLottery: async (tx, openid, claimId, now) => tx.collection('mvp_ledger').doc(`mvp_${claimId}`).set({ data: { openid, claimId, change: 3, source: 'lottery', createdAt: now } }) };
  const service = createLotteryService(h.db, mvp, work => h.db.runTransaction(work), () => { throw new Error('selection must be explicit'); }, async () => {});
  const config = { prizes: [{ id: 'wine', name: '酒券', type, amount: 1, minDraws, maxDraws, enabled: true, stock: 100 }] };
  return { ...h, service, config };
}

test('每1000积分抽一次，未中奖也扣1000并保存进度，达到目标中奖后归零', async () => {
  const h = setup({ minDraws: 2 });
  const one = await h.service.issue('customer', 'request-0001', { name: '顾客', phone: '13100001234' }, h.config, 'wine');
  assert.equal(one.claim.won, false); assert.equal(one.claim.progress, 1);
  const two = await h.service.issue('customer', 'request-0002', { name: '顾客', phone: '13100001234' }, h.config, 'wine');
  assert.equal(two.claim.won, true); assert.equal(two.claim.progress, 0);
  assert.equal(h.rows().get('member_benefit_config/progress_' + require('crypto').createHash('sha256').update('customer:wine').digest('hex').slice(0, 40)).progress, 0);
  assert.equal(h.rows().get('member_points_ledger/draw_benefit_' + require('crypto').createHash('sha256').update('customer:request-0001').digest('hex').slice(0, 40)).points, 1000);
});

test('不同奖品进度独立，重复请求不重复扣分', async () => {
  const h = setup({ minDraws: 3 }); h.config.prizes.push({ id: 'snack', name: '小吃券', type: 'snack_gift', amount: 1, minDraws: 3, maxDraws: 3, enabled: true });
  const first = await h.service.issue('customer', 'request-0003', {}, h.config, 'wine');
  const repeat = await h.service.issue('customer', 'request-0003', {}, h.config, 'wine');
  assert.equal(repeat.repeated, true); assert.equal([...h.rows().keys()].filter(key => key.includes('draw_')).length, 1);
  const other = await h.service.issue('customer', 'request-0004', {}, h.config, 'snack');
  assert.equal(other.claim.progress, 1);
  assert.equal(first.claim.progress, 1);
});

test('同一请求改抽另一奖品会拒绝，缺积分不扣分', async () => {
  const h = setup({ minDraws: 2 }); h.config.prizes.push({ id: 'other', name: '其他', type: 'mvp', amount: 3, minDraws: 2, maxDraws: 2, enabled: true });
  await h.service.issue('customer', 'request-0005', {}, h.config, 'wine');
  await assert.rejects(h.service.issue('customer', 'request-0005', {}, h.config, 'other'), /不一致/);
  h.seed('member_points_ledger', 'negative', { openid: 'poor', type: 'draw', points: 1000, status: '已确认' });
  await assert.rejects(h.service.issue('poor', 'request-0006', {}, h.config, 'wine'), /积分不足/);
});

test('中奖发奖写入失败时积分和进度一起回滚', async () => {
  const h = setup({ minDraws: 1 }); h.fail('member_benefit_claims');
  await assert.rejects(h.service.issue('customer', 'request-0007', {}, h.config, 'wine'));
  assert.equal([...h.rows().keys()].filter(key => key.includes('draw_')).length, 0);
  assert.equal([...h.rows().keys()].filter(key => key.includes('progress_')).length, 0);
});

test('状态返回进度和库存，不返回随机目标', async () => {
  const h = setup({ minDraws: 2, maxDraws: 4 });
  await h.service.issue('customer', 'request-0008', {}, h.config, 'wine');
  const status = await h.service.status('customer', h.config);
  assert.equal(status.pointsBalance, 4000); assert.equal(status.drawCount, 4);
  assert.equal(status.prizes[0].progress, 1); assert.equal(status.prizes[0].available, true);
  assert.equal(Object.hasOwn(status.prizes[0], 'target'), false);
});

test('默认实物库存为0仍能返回状态，活动关闭时不可抽且已有记录可重放', async () => {
  const h = setup({ minDraws: 1 });
  h.config.prizes.push({ id: 'physical', name: '桌游', type: 'physical', amount: 1, minDraws: 1, maxDraws: 1, enabled: true, stock: 0 });
  const status = await h.service.status('customer', h.config);
  assert.equal(status.prizes.find(item => item.id === 'physical').available, false);
  await assert.rejects(h.service.issue('customer', 'request-0009', {}, h.config, 'physical'), /领完/);
  const first = await h.service.issue('customer', 'request-0010', {}, h.config, 'wine');
  const closed = { ...h.config, enabled: false };
  const replay = await h.service.issue('customer', 'request-0010', {}, closed, 'wine');
  assert.equal(replay.repeated, true); assert.equal(replay.claim.id, first.claim.id);
  await assert.rejects(h.service.issue('customer', 'request-0011', {}, closed, 'wine'), /暂未开放/);
});

test('连抽10次与连抽50次：保持单抽进度规则不变，支持单次连抽多次中奖与准确扣分', async () => {
  const h = setup({ minDraws: 17, maxDraws: 20, type: 'wine_voucher' });
  h.seed('member_points_ledger', 'deposit', { openid: 'customer', type: 'gift', points: 100000, status: '已确认' });
  const ten = await h.service.issue('customer', 'request-ten-01', { name: '顾客', phone: '13100001234' }, h.config, 'wine', 10);
  assert.equal(ten.claim.drawCount, 10); assert.equal(ten.claim.winCount, 0); assert.equal(ten.claim.won, false); assert.equal(ten.claim.progress, 10);
  const fifty = await h.service.issue('customer', 'request-fifty-01', { name: '顾客', phone: '13100001234' }, h.config, 'wine', 50);
  assert.equal(fifty.claim.drawCount, 50); assert.equal(fifty.claim.won, true);
  assert.ok(fifty.claim.winCount >= 3 && fifty.claim.winCount <= 4, `expected 3..4 wins in 60 total draws, got ${fifty.claim.winCount}`);
  const vouchers = [...h.rows().keys()].filter(key => key.startsWith('wine_vouchers/'));
  assert.equal(vouchers.length, fifty.claim.winCount);
  const status = await h.service.status('customer', h.config);
  assert.equal(status.pointsBalance, 100000 - 60000);
  assert.equal(status.prizes[0].progress, fifty.claim.progress);
  const replay = await h.service.issue('customer', 'request-fifty-01', {}, h.config, 'wine', 50);
  assert.equal(replay.repeated, true);
  assert.equal((await h.service.status('customer', h.config)).pointsBalance, 40000);
});

test('连抽中途库存耗尽自动停止，只扣除实际已抽次数积分；非法次数与积分不足拒绝', async () => {
  const h = setup({ minDraws: 4, maxDraws: 4, type: 'wine_voucher' });
  h.config.prizes[0].stock = 2;
  h.seed('member_points_ledger', 'deposit', { openid: 'customer', type: 'gift', points: 55000, status: '已确认' });
  const result = await h.service.issue('customer', 'request-stock-stop', {}, h.config, 'wine', 10);
  assert.equal(result.claim.drawCount, 8);
  assert.equal(result.claim.winCount, 2);
  assert.equal(result.claim.stoppedByStock, true);
  const status = await h.service.status('customer', h.config);
  assert.equal(status.pointsBalance, 55000 - 8000);
  assert.equal(status.prizes[0].available, false);
  assert.equal(status.prizes[0].remainingStock, 0);
  await assert.rejects(h.service.issue('customer', 'request-bad-cnt', {}, h.config, 'wine', 5), /仅支持/);
  await assert.rejects(h.service.issue('customer', 'request-no-pts', {}, { prizes: [{ id: 'snack', name: '小吃', type: 'snack_gift', amount: 1, minDraws: 10, maxDraws: 10, enabled: true }] }, 'snack', 50), /积分不足/);
});
