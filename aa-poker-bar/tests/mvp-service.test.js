const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createMvpService } = require('../cloudfunctions/bookingApi/mvp-service');
function harness() {
  let rows = new Map(), tail = Promise.resolve();
  const state = { failWrite: '', prints: [], printFailure: false, admin: true };
  function database(getRows) {
    return { collection(name) {
      let filter = {}, max = Infinity;
      const query = { where(value) { filter = value; return query; }, orderBy() { return query; }, limit(value) { max = value; return query; }, async get() { return { data: [...getRows().entries()].filter(([key, row]) => key.startsWith(name + '/') && Object.entries(filter).every(([field, value]) => row[field] === value)).slice(0, max).map(([key, row]) => ({ _id: key.split('/')[1], ...structuredClone(row) })) }; } };
      return { ...query, doc(id) { const key = name + '/' + id; return {
        async get() { if (!getRows().has(key)) throw new Error('document does not exist'); return { data: { _id: id, ...structuredClone(getRows().get(key)) } }; },
        async set({ data }) { if (state.failWrite === name) throw new Error('模拟写入失败'); getRows().set(key, structuredClone(data)); },
        async update({ data }) { if (!getRows().has(key)) throw new Error('document does not exist'); getRows().set(key, { ...getRows().get(key), ...structuredClone(data) }); },
      }; } };
    } };
  }
  const db = database(() => rows);
  db.runTransaction = work => {
    const result = tail.then(async () => { const copy = new Map([...rows].map(([key, value]) => [key, structuredClone(value)])); const out = await work(database(() => copy)); rows = copy; return out; });
    tail = result.catch(() => {}); return result;
  };
  rows.set('users/user', { openid: 'customer', name: '顾客', phone: '13800000000' });
  rows.set('admins/admin', { openid: 'customer', enabled: true });
  const service = createMvpService(db);
  const cloud = { init() {}, database: () => db, getWXContext: () => ({ OPENID: 'customer' }), async callFunction(options) { state.prints.push(options); return { result: state.printFailure ? { ok: false, error: '打印机离线' } : { ok: true } }; } };
  function api(dir) {
    const context = { exports: {}, console, setTimeout, require: name => name === 'wx-server-sdk' ? cloud : name.startsWith('.') ? require(path.resolve(__dirname, '../cloudfunctions', dir, name)) : require(name) };
    vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../cloudfunctions', dir, 'index.js'), 'utf8'), context);
    return context.exports.main;
  }
  return { service, state, api, rows: () => rows, async seedProduct(stock = 1) { await service.saveProduct({ id: 'zippo', name: '打火机', cost: 8, stock, enabled: true, image: '' }, 0, 'admin'); }, profile: { name: '顾客', phone: '13800000000' } };
}
test('部署到两个云函数的MVP记账代码保持一致', () => {
  assert.equal(fs.readFileSync(path.resolve(__dirname, '../cloudfunctions/bookingApi/mvp-service.js'), 'utf8'), fs.readFileSync(path.resolve(__dirname, '../cloudfunctions/adminServer/mvp-service.js'), 'utf8'));
});
test('顾客商城只展示酒量值和一次抽奖机会，后台仍保留全部商品与配置', async () => {
  const h = harness(); await h.seedProduct();
  const mall = await h.service.mall('customer');
  assert.deepEqual(mall.products.map(item => item.id), ['drink-30000', 'draw-once']);
  assert.equal(mall.products[0].cost, 1);
  const admin = await h.service.adminData();
  assert.equal(admin.products.length, 11);
  assert.equal(admin.products.find(item => item.id === 'zippo').enabled, true);
  assert.equal(admin.products.find(item => item.id === 'zippo').stock, 1);
});
test('1MVP兑换一次抽奖机会，重复并发只到账1000抽奖积分，不增加酒量值', async () => {
  const h = harness(); await h.service.adjust('customer', 2, 'gift-request-draw', 'admin');
  await Promise.all([h.service.redeem('customer', 'draw-once', 'redeem-draw-once', h.profile, {}, 1), h.service.redeem('customer', 'draw-once', 'redeem-draw-once', h.profile, {}, 1)]);
  assert.equal(await h.service.balance('customer'), 1);
  const points = [...h.rows()].filter(([key]) => key.startsWith('member_points_ledger/'));
  assert.equal(points.length, 1); assert.equal(points[0][1].points, 1000); assert.equal(points[0][1].status, '已确认');
  assert.equal([...h.rows().keys()].some(key => key.startsWith('point_ledger/')), false);
  assert.equal((await h.service.mall('customer')).records[0].fulfillment, '已到账');
  await assert.rejects(h.service.redeem('customer', 'draw-once', 'redeem-draw-price', h.profile, {}, 2), /价格已变化/);
});
test('抽奖机会到账失败回滚MVP；成功兑换走API打印流程', async () => {
  const h = harness(); await h.service.adjust('customer', 1, 'gift-request-draw', 'admin');
  h.state.failWrite = 'member_points_ledger';
  await assert.rejects(h.service.redeem('customer', 'draw-once', 'redeem-draw-once', h.profile), /写入失败/);
  assert.equal(await h.service.balance('customer'), 1);
  assert.equal((await h.service.mall('customer')).records.length, 0);
  h.state.failWrite = '';
  const result = await h.api('bookingApi')({ action: 'redeemMvp', productId: 'draw-once', expectedCost: 1, requestId: 'redeem-draw-once' });
  assert.equal(result.ok, true); assert.equal(result.printStatus, 'submitted');
  assert.equal(await h.service.balance('customer'), 0);
  assert.equal(h.state.prints.length, 1);
  await assert.rejects(h.service.redeem('customer', 'draw-once', 'redeem-draw-again', h.profile), /不足/);
});
test('MVP独立余额；后台赠送扣除幂等，不允许负余额、非整数和非法来源', async () => {
  const h = harness();
  await h.service.adjust('customer', 10, 'gift-request-1', 'admin');
  await h.service.adjust('customer', 10, 'gift-request-1', 'admin');
  assert.equal(await h.service.balance('customer'), 10);
  await h.service.adjust('customer', -3, 'deduct-request-1', 'admin');
  assert.equal(await h.service.balance('customer'), 7);
  await assert.rejects(h.service.adjust('customer', -8, 'deduct-request-2', 'admin'), /余额不足/);
  await assert.rejects(h.service.adjust('customer', 1.5, 'gift-request-2', 'admin'), /整数/);
  await assert.rejects(h.service.adjust('customer', 3, 'gift-request-2', 'admin', '买入', 'purchase'), /来源/);
  assert.equal([...h.rows().keys()].some(key => key.startsWith('coin_ledger/')), false);
});
test('3MVP抽奖奖品独立到账，重复发奖不增加AP，未选择奖品不能抽奖', async () => {
  const h = harness();
  await h.service.adjust('customer', 3, 'lottery-claim-1', 'lottery', 'claim-1', 'lottery');
  await h.service.adjust('customer', 3, 'lottery-claim-1', 'lottery', 'claim-1', 'lottery');
  assert.equal(await h.service.balance('customer'), 3);
  await assert.rejects(h.service.adjust('customer', 4, 'lottery-claim-2', 'lottery', 'claim-2', 'lottery'), /固定/);
  assert.match((await h.api('bookingApi')({ action: 'prepareMemberBenefit', requestId: 'draw-123456' })).error, /请选择抽奖奖品/);
});
test('30000酒量值自动到账，重复兑换不重复扣值或入账，商品价格不信任客户端', async () => {
  const h = harness(); await h.service.adjust('customer', 3, 'gift-request-1', 'admin');
  const result = await h.service.redeem('customer', 'drink-30000', 'redeem-request-1', h.profile);
  await h.service.redeem('customer', 'drink-30000', 'redeem-request-1', h.profile);
  assert.equal(await h.service.balance('customer'), 2);
  const points = [...h.rows().entries()].filter(([key]) => key.startsWith('point_ledger/'));
  assert.equal(points.length, 1); assert.equal(points[0][1].points, 30000); assert.equal(points[0][1].status, '已确认');
  assert.equal(result.redemption.fulfillment, '已到账');
  await assert.rejects(h.service.redeem('customer', 'drink-30000', 'redeem-request-2', h.profile, {}, 0), /价格已变化/);
  assert.equal(await h.service.balance('customer'), 2);
});
test('实物立即扣值减库存，待到店领取，不需要后台审批', async () => {
  const h = harness(); await h.seedProduct(); await h.service.adjust('customer', 10, 'gift-request-1', 'admin');
  const result = await h.service.redeem('customer', 'zippo', 'redeem-request-1', h.profile);
  assert.equal(result.redemption.status, 'completed'); assert.equal(result.redemption.fulfillment, '到店领取');
  assert.equal(await h.service.balance('customer'), 2);
  assert.equal((await h.service.adminData()).products.find(item => item.id === 'zippo').stock, 0);
});
test('缺货、余额不足、无手机号、重复请求换商品均不扣值', async () => {
  const h = harness(); await h.seedProduct(0); await h.service.adjust('customer', 2, 'gift-request-1', 'admin');
  await assert.rejects(h.service.redeem('customer', 'zippo', 'redeem-request-1', h.profile), /缺货/);
  await assert.rejects(h.service.redeem('customer', 'drink-30000', 'redeem-request-1', {}), /手机号/);
  await h.service.redeem('customer', 'drink-30000', 'redeem-request-1', h.profile);
  await assert.rejects(h.service.redeem('customer', 'zippo', 'redeem-request-1', h.profile), /不一致/);
  await h.service.redeem('customer', 'drink-30000', 'redeem-request-2', h.profile);
  await assert.rejects(h.service.redeem('customer', 'drink-30000', 'redeem-request-3', h.profile), /不足/);
  assert.equal(await h.service.balance('customer'), 0);
});
test('入账或下单中途失败，MVP、库存和记录全部回滚，重试可成功', async () => {
  const h = harness(); await h.service.adjust('customer', 10, 'gift-request-1', 'admin'); await h.seedProduct();
  h.state.failWrite = 'point_ledger';
  await assert.rejects(h.service.redeem('customer', 'drink-30000', 'redeem-request-1', h.profile), /写入失败/);
  assert.equal(await h.service.balance('customer'), 10);
  h.state.failWrite = 'mvp_redemptions';
  await assert.rejects(h.service.redeem('customer', 'zippo', 'redeem-request-2', h.profile), /写入失败/);
  assert.equal(await h.service.balance('customer'), 10);
  assert.equal((await h.service.adminData()).products.find(item => item.id === 'zippo').stock, 1);
  assert.equal([...h.rows().keys()].some(key => key.startsWith('mvp_redemptions/')), false);
  h.state.failWrite = ''; await h.service.redeem('customer', 'zippo', 'redeem-request-2', h.profile);
  assert.equal(await h.service.balance('customer'), 2);
});
test('并发兑换最后一件只有一笔成功；并发重复请求只扣一次', async () => {
  const h = harness(); await h.seedProduct(); await h.service.adjust('customer', 20, 'gift-request-1', 'admin');
  const result = await Promise.allSettled([h.service.redeem('customer', 'zippo', 'redeem-request-1', h.profile), h.service.redeem('customer', 'zippo', 'redeem-request-2', h.profile)]);
  assert.equal(result.filter(item => item.status === 'fulfilled').length, 1); assert.equal(await h.service.balance('customer'), 12);
  await Promise.all([h.service.redeem('customer', 'drink-30000', 'redeem-request-3', h.profile), h.service.redeem('customer', 'drink-30000', 'redeem-request-3', h.profile)]);
  assert.equal(await h.service.balance('customer'), 11);
});
test('旧库存编辑版本不能覆盖已兑换库存，不能伪造AP或其他资产兑换类型', async () => {
  const h = harness(); await h.seedProduct(); await h.service.adjust('customer', 10, 'gift-request-1', 'admin'); await h.service.redeem('customer', 'zippo', 'redeem-request-1', h.profile);
  await assert.rejects(h.service.saveProduct({ id: 'zippo', name: '打火机', cost: 8, stock: 2, enabled: true }, 1, 'admin'), /刷新/);
  await h.service.saveProduct({ id: 'zippo', name: 'AP奖品', cost: 8, stock: 2, enabled: true, kind: 'ap', drinkPoints: 99999 }, 2, 'admin');
  assert.equal((await h.service.adminData()).products.find(item => item.id === 'zippo').kind, 'physical');
  await assert.rejects(h.service.saveProduct({ id: 'ap', name: '兑换AP', cost: 1, stock: 1, enabled: true }, 3, 'admin'), /不存在/);
});
test('API兑换自动调用打印，打印失败保留成功订单，重试不扣值；后台MVP接口需管理权限', async () => {
  const h = harness(); await h.service.adjust('customer', 3, 'gift-request-1', 'admin');
  const booking = h.api('bookingApi'); h.state.printFailure = true;
  const result = await booking({ action: 'redeemMvp', productId: 'drink-30000', expectedCost: 1, requestId: 'redeem-request-1' });
  assert.equal(result.ok, true); assert.equal(result.printStatus, 'failed'); assert.equal(await h.service.balance('customer'), 2);
  assert.equal((await booking({ action: 'drinkSummary' })).summary.balance, 30000);
  h.state.printFailure = false;
  assert.equal((await booking({ action: 'retryMvpPrint', redemptionId: result.redemption.id })).printStatus, 'submitted');
  assert.equal(await h.service.balance('customer'), 2);
  const admin = h.api('adminServer');
  assert.equal((await admin({ action: 'adjustMvp', openid: 'customer', change: 3, requestId: 'admin-request-1' })).ok, true);
  assert.equal(await h.service.balance('customer'), 5);
  h.rows().delete('admins/admin');
  assert.match((await admin({ action: 'adjustMvp', openid: 'customer', change: 10, requestId: 'admin-request-1' })).error, /权限/);
  assert.match((await admin({ action: 'saveMvpProduct', product: {} })).error, /权限/);
});
