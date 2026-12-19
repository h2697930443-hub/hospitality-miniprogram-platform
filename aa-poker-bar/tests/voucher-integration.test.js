const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cloudHarness } = require('./helpers/cloud-harness');
test('后台保存酒券用量→页面显示→实际扣券；旧请求保留设置，清空恢复默认', async () => {
  const h = cloudHarness(), admin = h.api('adminServer'), main = h.api('bookingApi');
  const product = { id: 'custom-cost', name: '测试小吃', category: '小吃', price: 25, enabled: true };
  h.seed('wine_vouchers', 'v1', { id: 'v1', openid: 'customer', totalUnits: 20, usedUnits: 0, status: 'available' });
  const ui = h.page('pages/menu/menu.js', main, { '../../utils/admin-store': { getProducts: () => [], replaceProducts() {}, getCart: () => [] } });
  ui.page.onLoad({ mode: 'voucher', voucherId: 'v1' });
  for (const units of [1, 2, 3]) {
    assert.equal((await admin({ action: 'saveProduct', product: { ...product, voucherCostUnits: units } })).ok, true);
    ui.page.loadProducts(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(ui.page.data.products[0].voucherCount, units / 2);
    const quantity = units === 1 ? 2 : 1;
    const result = await main({ action: 'redeemVoucher', voucherId: 'v1', items: [{ productId: product.id, quantity }], expectedCostUnits: units * quantity, requestId: 'admin-cost-' + units });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.redemption.usedVoucherCount, units * quantity / 2);
  }
  for (const invalid of [-1, 0, 1.5, 2001]) {
    assert.equal((await admin({ action: 'saveProduct', product: { ...product, voucherCostUnits: invalid } })).ok, false);
    assert.equal(h.records('goods')[0].voucherCostUnits, 3);
  }
  assert.equal((await admin({ action: 'saveProduct', product })).ok, true);
  assert.equal(h.records('goods')[0].voucherCostUnits, 3);
  assert.equal((await admin({ action: 'saveProduct', product: { ...product, voucherCostUnits: null } })).ok, true);
  assert.equal((await main({ action: 'myVouchers' })).products[0].voucherCostUnits, 1);
  assert.equal(h.records('wine_vouchers')[0].usedUnits, 7);
});
test('全部分类可兑换；自定义酒券用量在页面和核销一致', async () => {
  const h = cloudHarness(), main = h.api('bookingApi');
  h.seed('product_categories', 'default', { id: 'default', categories: [{ id: 'custom-beer', name: '啤酒' }, { id: '小吃', name: '小吃' }, { id: '深夜解酒泡面', name: '深夜解酒泡面' }, { id: '机打啤酒', name: '机打啤酒' }] });
  for (const [id, category, voucherCostUnits] of [['beer', 'custom-beer', 3], ['snack', '小吃', null], ['noodle', '深夜解酒泡面', 2], ['excluded', '机打啤酒', 1]]) h.seed('goods', id, { id, category, name: id, price: 25, enabled: true, voucherCostUnits });
  h.seed('wine_vouchers', 'v1', { id: 'v1', openid: 'customer', totalUnits: 10, usedUnits: 0, status: 'available' });
  const products = (await main({ action: 'myVouchers' })).products;
  assert.deepEqual(products.map(x => x.id).sort(), ['beer', 'excluded', 'noodle', 'snack']);
  const ui = h.page('pages/menu/menu.js', main, { '../../utils/admin-store': { getProducts: () => [], replaceProducts() {}, getCart: () => [] } });
  ui.page.onLoad({ mode: 'voucher', voucherId: 'v1' });
  ui.page.loadProducts(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(ui.page.data.categories.length, 4);
  assert.equal(ui.page.data.products.find(x => x.id === 'beer').voucherCount, 1.5);
  ui.page.changeVoucherItem('beer', 1);
  assert.equal(ui.page.data.voucherCostUnits, 3);
  const request = { action: 'redeemVoucher', voucherId: 'v1', items: [{ productId: 'beer', quantity: 1, voucherCostUnits: 1 }], expectedCostUnits: 1, requestId: 'custom-cost-1' };
  assert.equal((await main(request)).ok, false);
  assert.equal(h.records('wine_vouchers')[0].usedUnits, 0);
  const result = await main({ ...request, expectedCostUnits: 3 });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.redemption.usedVoucherCount, 1.5);
  assert.equal(result.redemption.items[0].voucherCostUnits, 3);
  assert.equal((await main({ ...request, expectedCostUnits: 3 })).replayed, true);
  assert.equal((await main({ ...request, items: [{ productId: 'excluded', quantity: 2 }], expectedCostUnits: 2, requestId: 'exclude-cost-1' })).ok, true);
  assert.equal(h.records('wine_vouchers')[0].usedUnits, 5);
});
function setup() {
  const h = cloudHarness();
  h.seed('goods', 'drink', { id: 'drink', name: '39元饮品', category: '啤酒', price: 38, enabled: true });
  h.seed('goods', 'snack', { id: 'snack', name: '小吃', category: '小吃', price: 78, enabled: true });
  h.seed('goods', 'ticket', { id: 'wine-voucher-78', name: '酒券', category: '酒券', price: 39, productType: 'voucher', enabled: true });
  h.seed('wine_vouchers', 'v1', { id: 'v1', openid: 'customer', totalUnits: 2, usedUnits: 1, status: 'available' });
  h.seed('wine_vouchers', 'v2', { id: 'v2', openid: 'customer', totalUnits: 2, usedUnits: 1, status: 'available' });
  h.seed('product_categories', 'default', { id: 'default', version: 0, categories: [{ id: '啤酒', name: '瓶装啤酒' }, { id: '小吃', name: '下酒小吃' }, { id: '酒券', name: '酒券' }] });
  return { ...h, main: h.api('bookingApi'), admin: h.api('adminServer') };
}
test('后台删除→前台列表/下单/酒券兑换都拦截；历史订单仍可查询', async () => {
  const h = setup();
  h.seed('orders', 'old', { id: 'old', openid: 'customer', items: [{ id: 'drink', name: '39元饮品', price: 39, count: 1 }], total: 39, status: '已支付', createdAt: 1 });
  assert.equal((await h.admin({ action: 'deleteProduct', id: 'drink' })).ok, true);
  // Even a stale legacy writer setting enabled=true cannot revive an archived item.
  const archived = h.records('goods').find(item => item.id === 'drink');
  h.seed('goods', 'drink', { ...archived, enabled: true });
  assert.equal((await h.main({ action: 'products' })).products.some(item => item.id === 'drink'), false);
  assert.equal((await h.main({ action: 'myVouchers' })).products.some(item => item.id === 'drink'), false);
  assert.equal((await h.main({ action: 'createOrder', items: [{ id: 'drink', count: 1 }] })).ok, false);
  assert.equal((await h.main({ action: 'redeemVoucher', voucherId: 'v1', items: [{ productId: 'drink', quantity: 2 }], requestId: 'deleted-request' })).ok, false);
  assert.equal((await h.main({ action: 'myOrders' })).orders[0].total, 39);
  assert.equal(h.records('wine_vouchers')[0].usedUnits, 1);
});
test('两个0.5张可合并兑换；38元一件拒绝，两件扣1张，重复网络请求不重复扣券', async () => {
  const h = setup();
  const payload = { action: 'redeemVoucher', voucherId: 'v1', items: [{ productId: 'drink', quantity: 1 }], requestId: 'voucher-request-1' };
  assert.equal((await h.main(payload)).ok, false);
  payload.items[0].quantity = 2;
  const result = await h.main(payload);
  assert.equal(result.ok, true, result.error); assert.equal(result.redemption.usedVoucherCount, 1);
  assert.equal((await h.main(payload)).replayed, true);
  assert.equal(h.records('voucher_redemptions').length, 1);
  assert.ok(h.records('wine_vouchers').every(item => item.usedUnits === 2));
  assert.equal((await h.main({ ...payload, items: [{ productId: 'snack', quantity: 1 }] })).ok, false);
});
test('券兑换保持1.5张可用、禁止酒券换酒券；未知商品不扣券', async () => {
  const h = setup(); h.seed('wine_vouchers', 'v3', { id: 'v3', openid: 'customer', totalUnits: 2, usedUnits: 0, status: 'available' });
  for (const id of ['wine-voucher-78', 'missing']) {
    assert.equal((await h.main({ action: 'redeemVoucher', voucherId: 'v1', items: [{ productId: id, quantity: 2 }], requestId: 'reject-' + id })).ok, false);
  }
  const result = await h.main({ action: 'redeemVoucher', voucherId: 'v1', items: [{ productId: 'drink', quantity: 1 }, { productId: 'snack', quantity: 1 }], requestId: 'one-and-half-1' });
  assert.equal(result.ok, true, result.error); assert.equal(result.redemption.usedVoucherCount, 1.5); assert.equal(result.remainingUnits, 1);
});
test('抽奖获得的小吃券可直接使用，重试不重复扣，归档商品不可兑换', async () => {
  const h = setup();
  h.seed('drink_coupons', 'gift', { id: 'gift', openid: 'customer', kind: 'snack_gift', quantity: 2, status: 'available' });
  const request = { action: 'redeemSnackGift', giftId: 'gift', productId: 'snack', requestId: 'snack-request-1' };
  assert.equal((await h.main(request)).ok, true);
  assert.equal((await h.main(request)).replayed, true);
  assert.equal(h.records('drink_coupons')[0].quantity, 1);
  assert.equal((await h.main({ ...request, productId: 'drink' })).ok, false);
  assert.equal((await h.admin({ action: 'deleteProduct', id: 'snack' })).ok, true);
  assert.equal((await h.main({ ...request, requestId: 'snack-request-2' })).ok, false);
  assert.equal(h.records('drink_coupons')[0].quantity, 1);
});
test('兑换打印失败可从订单页补打；不再扣券且不能补打他人的兑换', async () => {
  const h = setup(); h.state.printFailure = true;
  const result = await h.main({ action: 'redeemVoucher', voucherId: 'v1', items: [{ productId: 'drink', quantity: 2 }], requestId: 'print-retry-1' });
  assert.equal(result.ok, true); assert.equal(h.records('voucher_redemptions')[0].printStatus, 'failed');
  h.state.printFailure = false;
  const ui = h.page('pages/orders/orders.js', h.main, { '../../utils/admin-store': { getCurrentUser: () => ({ id: 'customer' }) }, '../../utils/realtime': { watchCollection() {}, closeWatchers() {} } });
  await ui.page.retryRedemptionPrint({ currentTarget: { dataset: { id: result.redemption.id } } });
  assert.equal(ui.page.data.orders[0].printStatus, 'submitted');
  assert.equal(h.records('voucher_redemptions').length, 1);
  assert.ok(h.records('wine_vouchers').every(item => item.usedUnits === 2));
  h.state.openid = 'other';
  assert.equal((await h.main({ action: 'retryRedemptionPrint', redemptionId: result.redemption.id })).ok, false);
});
test('分类兑换页面→商品分类API→酒券核销→打印调用完整联动，普通购物车保持原样', async () => {
  const h = setup();
  const cashCart = [{ id: 'cash', count: 1 }];
  const ui = h.page('pages/menu/menu.js', h.main, {
    '../../utils/admin-store': { getProducts: () => [], replaceProducts() {}, getCart: () => cashCart, getCurrentUser: () => ({}) },
    '../../utils/realtime': { watchCollection: () => null, closeWatchers() {} },
  });
  ui.wx.showModal = options => { ui.notifications.push(options); options.success?.({ confirm: true }); };
  ui.page.onLoad({ mode: 'voucher', voucherId: 'v1' });
  ui.page.loadProducts(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(ui.page.data.products.length, 2);
  assert.equal(ui.page.data.categories[0].name, '瓶装啤酒');
  assert.equal(ui.page.data.categories.some(item => item.id === '酒券'), false);
  await ui.page.loadVoucherContext();
  ui.page.changeVoucherItem('drink', 2);
  ui.page.submitVoucherExchange(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.records('voucher_redemptions').length, 1, JSON.stringify(ui.notifications));
  assert.equal(h.records('voucher_redemptions')[0].usedVoucherCount, 1);
  assert.equal(h.state.prints[0].name, 'printOrder');
  assert.equal(ui.page.data.voucherCart.length, 0);
  assert.deepEqual(cashCart, [{ id: 'cash', count: 1 }]);
});

test('默认价格边界：38.99半张、39一张、高价商品一张', () => { const {voucherUnitCost,isVoucherProduct}=require('../cloudfunctions/bookingApi/voucher-rules'); for(const [price,units] of [[38.99,1],[39,2],[78,2],[999,2]]) { const p={id:'new',name:'商品',category:'任意新分类',price,enabled:true};assert.equal(voucherUnitCost(p),units);assert.equal(isVoucherProduct(p),true); } });
test('自助畅饮、呕吐清洁费、SHISHA 分类商品不可用酒券兑换，即使价格符合', async () => {
  const h = cloudHarness(), main = h.api('bookingApi');
  h.seed('product_categories', 'default', { id: 'default', categories: [{ id: '小吃', name: '小吃' }, { id: '自助3小时畅饮', name: '自助3小时畅饮' }, { id: '呕吐清洁费', name: '呕吐清洁费' }, { id: '水烟', name: 'SHISHA 一套' }, { id: 'renamed', name: '自助3小时畅饮' }] });
  for (const [id, category] of [['ok', '小吃'], ['a', '自助3小时畅饮'], ['b', '呕吐清洁费'], ['c', '水烟'], ['d', 'renamed']]) h.seed('goods', id, { id, category, name: id, price: 25, enabled: true });
  h.seed('wine_vouchers', 'v1', { id: 'v1', openid: 'customer', totalUnits: 20, usedUnits: 0, status: 'available' });
  assert.deepEqual((await main({ action: 'myVouchers' })).products.map(x => x.id), ['ok']);
  for (const id of ['a', 'b', 'c', 'd']) {
    assert.equal((await main({ action: 'redeemVoucher', voucherId: 'v1', items: [{ productId: id, quantity: 2 }], requestId: 'ex-req-' + id })).ok, false);
  }
  assert.equal(h.records('wine_vouchers')[0].usedUnits, 0);
  const okr = await main({ action: 'redeemVoucher', voucherId: 'v1', items: [{ productId: 'ok', quantity: 2 }], requestId: 'ex-req-ok' }); assert.equal(okr.ok, true, okr.error);
});
