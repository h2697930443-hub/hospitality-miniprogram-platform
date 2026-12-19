const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { cloudHarness } = require('./helpers/cloud-harness');

function booking() {
  const harness = cloudHarness();
  return { harness, main: harness.api('bookingApi') };
}

test('余额支付在严格 doc 事务中完成并扣除订单余额', async () => {
  const { harness, main } = booking();
  harness.seed('orders', 'order-balance', { id: 'balance-order', openid: 'customer', status: '待支付', total: 10 });
  harness.seed('balance_ledger', 'balance-seed', { openid: 'customer', change: 20, status: '已确认' });
  const result = await main({ action: 'payOrderWithBalance', orderId: 'balance-order' });
  assert.equal(result.ok, true);
  assert.equal(harness.rows().get('orders/order-balance').status, '已支付');
  assert.equal(harness.rows().get('balance_ledger/balance_pay_balance-order').change, -10);
});

test('AP 支付在严格 doc 事务中完成，并拒绝其他顾客订单', async () => {
  const { harness, main } = booking();
  harness.seed('orders', 'order-ap', { id: 'ap-order', openid: 'customer', status: '待支付', total: 10 });
  harness.seed('coin_ledger', 'ap-seed', { openid: 'customer', change: 20 });
  const result = await main({ action: 'payOrderWithAp', orderId: 'ap-order' });
  assert.equal(result.ok, true);
  assert.equal(harness.rows().get('orders/order-ap').status, '已支付');
  assert.equal(harness.rows().get('coin_ledger/ap_pay_ap-order').change, -10);

  harness.seed('orders', 'order-other', { id: 'other-order', openid: 'other-user', status: '待支付', total: 1 });
  const denied = await main({ action: 'payOrderWithAp', orderId: 'other-order' });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /不存在|无权/);
});

test('AP 分摊订单释放抵扣资产在严格 doc 事务中幂等完成', async () => {
  const { harness, main } = booking();
  harness.seed('orders', 'order-release', { id: 'release-order', openid: 'customer', status: '待微信补款', paymentMethod: 'ap_split', apPaid: 5, balancePaid: 2, wechatDue: 3 });
  const result = await main({ action: 'releaseApPayment', orderId: 'release-order' });
  assert.equal(result.ok, true);
  assert.equal(harness.rows().get('orders/order-release').status, '待支付');
  assert.equal(harness.rows().get('coin_ledger/ap_refund_release-order').change, 5);
  assert.equal(harness.rows().get('balance_ledger/balance_refund_release-order').change, 2);
});

test('使用抵消卡取酒量值在严格 doc 事务中核验归属和状态', async () => {
  const { harness, main } = booking();
  harness.seed('point_ledger', 'points-seed', { openid: 'customer', type: 'deposit', points: 100, status: '已确认', createdAt: Date.now() });
  harness.seed('offset_cards', 'offset-1', { id: 'offset-1', openid: 'customer', status: 'available' });
  const result = await main({ action: 'submitDrinkRequest', type: 'withdraw', amount: 10 });
  assert.equal(result.ok, true);
  assert.equal(harness.rows().get('offset_cards/offset-1').status, 'used');
  assert.ok([...harness.rows().keys()].some(key => key.startsWith('point_ledger/drink_')));
});

test('四个函数源码不在事务中使用 where/add', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../cloudfunctions/bookingApi/index.js'), 'utf8');
  for (const name of ['submitDrinkRequest', 'releaseApPayment', 'payOrderWithBalance', 'payOrderWithAp']) {
    const start = source.indexOf(`async function ${name}`);
    const end = source.indexOf('\nasync function ', start + 1);
    const body = source.slice(start, end < 0 ? source.length : end);
    assert.doesNotMatch(body, /transaction\.collection\([^)]*\)\.(where|add)\(/, name);
  }
});
