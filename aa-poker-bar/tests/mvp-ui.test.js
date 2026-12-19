const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
function pageHarness() {
  let page, responseLost = true;
  const storage = {}, calls = [], modals = [], records = [];
  const product = { id: 'drink-30000', name: '30000酒量值', cost: 1, kind: 'drink', enabled: true };
  const api = { isReady: () => true, async call(action, payload) {
    calls.push({ action, payload });
    if (action === 'mvpMall') return { openid: 'customer', balance: records.length ? 2 : 3, products: [product], records, ledger: [] };
    if (action === 'redeemMvp') { if (responseLost) { responseLost = false; throw new Error('网络响应丢失'); } records.push({ id: 'record', requestId: payload.requestId, productId: product.id, createdAt: Date.now(), printStatus: 'failed' }); return { ok: true, printStatus: 'failed' }; }
    if (action === 'retryMvpPrint') return { ok: true, printStatus: 'submitted' };
  } };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'pages/mvp-mall/mvp-mall.js'), 'utf8'), {
    require: () => api, Page: value => { page = value; },
    wx: { getStorageSync: key => storage[key], setStorageSync: (key, value) => { storage[key] = value; }, removeStorageSync: key => { delete storage[key]; }, showModal: value => modals.push(value), showToast() {} },
  });
  page.setData = value => Object.assign(page.data, value);
  return { page, calls, storage, modals, product };
}
test('商城网络失败后复用请求号，兑换成功清除待处理请求；打印重试不调用兑换', async () => {
  const h = pageHarness(); await h.page.load();
  await h.page.submitExchange(h.product);
  const first = h.calls.find(item => item.action === 'redeemMvp').payload.requestId;
  assert.ok(Object.values(h.storage).includes(first));
  await h.page.submitExchange(h.product);
  const exchanges = h.calls.filter(item => item.action === 'redeemMvp');
  assert.equal(exchanges[1].payload.requestId, first);
  assert.equal(Object.values(h.storage).includes(first), false);
  assert.equal(h.page.data.exchangingId, '');
  await h.page.retryPrint({ currentTarget: { dataset: { id: 'record' } } });
  assert.equal(h.calls.filter(item => item.action === 'redeemMvp').length, 2);
  assert.equal(h.calls.filter(item => item.action === 'retryMvpPrint').length, 1);
});
test('MVP入口、实物库存编辑、后台赠送扣除入口齐全；商城不提供AP转换或购买', () => {
  const profile = fs.readFileSync(path.join(root, 'pages/profile/profile.wxml'), 'utf8');
  assert.match(profile, /bindtap="goMvpMall"/);
  const mall = fs.readFileSync(path.join(root, 'pages/mvp-mall/mvp-mall.wxml'), 'utf8');
  assert.match(mall, /不可购买或转换为AP值/);
  assert.match(mall, /到店领取/);
  assert.match(mall, /重试打印（不扣值）/);
  assert.ok(JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).pages.includes('pages/mvp-mall/mvp-mall'));
  const admin = fs.readFileSync('/workspace/狗哥小程序-本地资料备份-20260920/DOGGE_ADMIN/admin.js', 'utf8');
  assert.match(admin, /data-adjust-mvp/); assert.match(admin, /data-edit-mvp/); assert.match(admin, /data-print-mvp/);
});
