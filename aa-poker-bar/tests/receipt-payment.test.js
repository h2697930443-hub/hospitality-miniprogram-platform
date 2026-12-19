const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const context = { exports: {}, require: name => name === 'wx-server-sdk' ? { init() {}, database: () => ({}) } : require(name) };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../cloudfunctions/printOrder/index.js'), 'utf8'), context);
test('小票按实际扣款区分微信、微信＋AP支付和纯AP，旧ap_split全额微信不误标AP', () => {
  for (const [payment, expected] of [
    [{ paymentMethod: 'wechat', wechatPaid: 78 }, '微信支付'],
    [{ paymentMethod: 'ap_split', apPaid: 0, balancePaid: 0, wechatPaid: 78 }, '微信支付'],
    [{ paymentMethod: 'ap_split', apPaid: 10, wechatPaid: 68 }, '微信＋AP支付'],
    [{ paymentMethod: 'ap', apPaid: 78, wechatDue: 0 }, '纯AP'],
    [{ paymentMethod: 'ap' }, '纯AP'],
    [{ paymentMethod: 'balance' }, '余额支付'],
    [{ paymentMethod: 'ap_split', balancePaid: 10, wechatPaid: 68 }, '微信加余额支付'],
    [{ paymentMethod: '酒券兑换1张' }, '酒券兑换1张'],
  ]) {
    const receipt = context.formatContent({ id: 'order-test', total: 78, ...payment });
    assert.ok(receipt.split('\n').includes('支付：' + expected), receipt);
    assert.doesNotMatch(receipt, /支付：(?:ap_split|wechat|balance|ap)\n/);
  }
});
test('微信与AP混合支付小票分别显示实际金额，优先已支付金额并兼容旧订单补款字段', () => {
  const receipt = context.formatContent({ id: 'mixed', total: 78, paymentMethod: 'ap_split', apPaid: 10.5, wechatPaid: 67.5, wechatDue: 78 });
  assert.match(receipt, /支付：微信＋AP支付/);
  assert.match(receipt, /微信支付：¥67\.50/);
  assert.match(receipt, /AP抵扣：10\.50 AP/);
  const legacy = context.formatContent({ id: 'legacy', total: 78, paymentMethod: 'ap_split', apPaid: 10, wechatDue: 68 });
  assert.match(legacy, /微信支付：¥68\.00/);
  const split = context.formatContent({ id: 'three-way', total: 78, paymentMethod: 'ap_split', apPaid: 10, balancePaid: 8, wechatPaid: 60 });
  assert.match(split, /微信支付：¥60\.00/);
  assert.match(split, /AP抵扣：10\.00 AP/);
  assert.match(split, /余额支付：¥8\.00/);
  const wechat = context.formatContent({ id: 'wechat', total: 78, paymentMethod: 'ap_split', apPaid: 0, wechatPaid: 78 });
  assert.doesNotMatch(wechat, /AP抵扣/);
});
