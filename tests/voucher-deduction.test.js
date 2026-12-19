const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cloudHarness } = require('./helpers/cloud-harness');
function setup() {
  const h = cloudHarness();
  h.seed('wine_vouchers', 'v1', { id: 'v1', openid: 'customer', totalUnits: 2, usedUnits: 1, status: 'available' });
  h.seed('wine_vouchers', 'v2', { id: 'v2', openid: 'customer', totalUnits: 4, usedUnits: 0, status: 'available' });
  h.seed('wine_vouchers', 'other', { id: 'other', openid: 'other', totalUnits: 10, usedUnits: 0, status: 'available' });
  return { ...h, admin: h.api('adminServer'), main: h.api('bookingApi') };
}
test('后台扣除支持半张和跨券；前台余额同步、保留操作审计，不影响他人', async () => {
  const h = setup();
  const result = await h.admin({ action: 'deductVoucher', phone: '13100001234', count: 1.5, reason: '误赠扣回', requestId: 'deduct-test-1' });
  assert.equal(result.ok, true, result.error);
  const vouchers = (await h.main({ action: 'myVouchers' })).vouchers;
  assert.equal(vouchers.filter(v => v.status === 'available').reduce((sum, v) => sum + v.remainingUnits, 0), 2);
  assert.equal(h.rows().get('wine_vouchers/v1').status, 'used');
  assert.equal(h.rows().get('wine_vouchers/other').usedUnits, 0);
  assert.equal(h.records('voucher_adjustments')[0].count, 1.5);
  assert.equal(h.records('voucher_adjustments')[0].reason, '误赠扣回');
  assert.equal(h.records('voucher_adjustments')[0].operator, 'customer');
});
test('重复并发扣除只扣一次，修改同一请求参数被拒绝', async () => {
  const h = setup(), event = { action: 'deductVoucher', openid: 'customer', count: 0.5, reason: '后台扣除', requestId: 'deduct-test-2' };
  const results = await Promise.all([h.admin(event), h.admin(event)]);
  assert.ok(results.every(r => r.ok), JSON.stringify(results));
  assert.equal(h.records('voucher_adjustments').length, 1);
  assert.equal(h.records('wine_vouchers').find(v => v.id === 'v1').usedUnits, 2);
  assert.equal((await h.admin({ ...event, count: 1 })).ok, false);
});
test('酒券不足、非法数值、无权限不扣券；事务失败全部回滚', async () => {
  const h = setup(), event = { action: 'deductVoucher', openid: 'customer', count: 3, reason: '测试', requestId: 'deduct-test-3' };
  assert.match((await h.admin(event)).error, /不足/);
  for (const count of [0, -1, 0.1, 21, 'bad']) assert.equal((await h.admin({ ...event, count })).ok, false);
  h.state.failWrite = 'voucher_adjustments';
  assert.equal((await h.admin({ ...event, count: 1 })).ok, false);
  assert.equal(h.rows().get('wine_vouchers/v1').usedUnits, 1);
  assert.equal(h.rows().get('wine_vouchers/v2').usedUnits, 0);
  h.state.failWrite = '';
  h.rows().delete('admins/customer');
  assert.match((await h.admin({ ...event, count: 1 })).error, /权限/);
});
