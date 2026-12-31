const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { cloudHarness } = require('./helpers/cloud-harness');
const { progressConfig } = require('../cloudfunctions/bookingApi/lottery-config');
function setup() {
  const h = cloudHarness(), config = progressConfig();
  config.prizes.forEach(prize => { if (prize.type === 'physical') prize.stock = 1; });
  h.seed('member_points_ledger', 'gift', { openid: 'customer', type: 'gift', points: 200000, status: '已确认' });
  h.seed('member_benefit_config', 'default', { id: 'default', ...config });
  return { ...h, config, main: h.api('bookingApi') };
}
function readyToWin(h, prizeId) {
  const prize = h.config.prizes.find(row => row.id === prizeId);
  const id = 'progress_' + crypto.createHash('sha256').update('customer:' + prizeId).digest('hex').slice(0, 40);
  h.seed('member_benefit_config', id, { id, openid: 'customer', prizeId, progress: prize.minDraws - 1, target: prize.minDraws });
}
test('聚焦奖品页左右切换保持边界，抽奖期间禁止切换，滑动同步选中奖品', async () => {
  const h = setup(), ui = h.page('pages/member-benefit/member-benefit.js', h.main);
  await ui.page.loadStatus();
  const switchBy = step => ui.page.switchPrize({ currentTarget: { dataset: { step } } });
  switchBy(-1); assert.equal(ui.page.data.activeIndex, 0);
  switchBy(1); assert.equal(ui.page.data.selectedPrize.id, ui.page.data.cards[1].id);
  ui.page.setData({ claiming: true }); switchBy(1); assert.equal(ui.page.data.activeIndex, 1);
  ui.page.setData({ claiming: false });
  for (let i = 0; i < 10; i++) switchBy(1);
  assert.equal(ui.page.data.activeIndex, ui.page.data.cards.length - 1);
  ui.page.onSwiperChange({ detail: { current: 0 } });
  assert.equal(ui.page.data.selectedPrize.id, ui.page.data.cards[0].id);
});
test('商城前端兑换1次抽奖机会后，抽奖前端可用一次并扣回1000积分', async () => {
  const h = setup();
  h.seed('member_points_ledger', 'gift', { openid: 'customer', type: 'gift', points: 0, status: '已确认' });
  const admin = h.api('adminServer');
  assert.equal((await admin({ action: 'adjustMvp', openid: 'customer', change: 1, requestId: 'e2e-mvp-gift' })).ok, true);
  const mall = h.page('pages/mvp-mall/mvp-mall.js', h.main);
  await mall.page.load();
  const product = mall.page.data.products.find(item => item.id === 'draw-once');
  assert.equal(product.cost, 1);
  await mall.page.submitExchange(product);
  assert.equal(mall.page.data.balance, 0);
  assert.equal(mall.page.data.records[0].kind, 'draw');
  const lottery = h.page('pages/member-benefit/member-benefit.js', h.main);
  await lottery.page.loadStatus();
  assert.equal(lottery.page.data.status.pointsBalance, 1000);
  assert.equal(lottery.page.data.status.drawCount, 1);
  const result = await h.main({ action: 'prepareMemberBenefit', prizeId: h.config.prizes[0].id, requestId: 'e2e-mvp-draw' });
  assert.equal(result.ok, true, result.error);
  await lottery.page.loadStatus();
  assert.equal(lottery.page.data.status.pointsBalance, 0);
  assert.equal(lottery.page.data.status.drawCount, 0);
});
test('六奖品两轮完整抽奖：中奖次数在约定区间、仅自身归零、每抽1000分', async () => {
  const h = setup();
  h.seed('member_points_ledger', 'gift', { openid: 'customer', type: 'gift', points: 1000000, status: '已确认' });
  h.config.prizes.forEach(prize => { prize.stock = null; });
  h.seed('member_benefit_config', 'default', { id: 'default', ...h.config });
  let draws = 0;
  for (const prize of h.config.prizes) {
    for (let cycle = 0; cycle < 2; cycle++) {
      let won = false;
      for (let count = 1; count <= prize.maxDraws; count++) {
        const result = await h.main({ action: 'prepareMemberBenefit', prizeId: prize.id, requestId: 'range-draw-' + (++draws) });
        assert.equal(result.ok, true, result.error);
        if (result.claim.won) {
          assert.ok(count >= prize.minDraws && count <= prize.maxDraws);
          assert.equal(result.claim.progress, 0); won = true; break;
        }
        assert.equal(result.claim.progress, count);
      }
      assert.ok(won, prize.id + ' failed guarantee');
    }
  }
  const status = await h.main({ action: 'memberBenefitStatus' });
  assert.equal(status.pointsBalance, 1000000 - draws * 1000);
  assert.equal(h.records('member_benefit_claims').filter(row => row.status === 'issued').length, 12);
});
test('各虚拟奖品进正确账户；不打印、不增加AP', async () => {
  for (const [prizeId, collection, field, expected] of [
    ['mvp-3', 'mvp_ledger', 'change', 3], ['drink-50000', 'point_ledger', 'points', 50000],
    ['snack-1', 'drink_coupons', 'quantity', 1], ['wine-1', 'wine_vouchers', 'totalUnits', 2],
  ]) {
    const h = setup(); readyToWin(h, prizeId);
    const result = await h.main({ action: 'prepareMemberBenefit', requestId: 'request-award-1', prizeId });
    assert.equal(result.ok, true, result.error); assert.equal(result.claim.won, true);
    assert.equal(h.records(collection)[0][field], expected);
    assert.equal(h.records('member_points_ledger').filter(row => row.type === 'draw').length, 1);
    assert.equal(h.state.prints.length, 0); assert.equal(h.records('coin_ledger').length, 0);
  }
});
test('同一请求并发只扣一次；实物库存耗尽后不再扣分', async () => {
  const h = setup(); readyToWin(h, 'card-press');
  const results = await Promise.all([1, 2].map(() => h.main({ action: 'prepareMemberBenefit', requestId: 'same-request-1', prizeId: 'card-press' })));
  assert.ok(results.every(result => result.ok), JSON.stringify(results));
  assert.equal(h.records('member_points_ledger').filter(row => row.type === 'draw').length, 1);
  assert.equal(h.records('member_benefit_claims').length, 1);
  assert.equal((await h.main({ action: 'prepareMemberBenefit', requestId: 'other-request-2', prizeId: 'card-press' })).ok, false);
});
test('发奖写入失败整体回滚，原请求重试只发一次', async () => {
  const h = setup(); readyToWin(h, 'mvp-3'); h.state.failWrite = 'member_benefit_claims';
  const request = { action: 'prepareMemberBenefit', requestId: 'rollback-request', prizeId: 'mvp-3' };
  assert.equal((await h.main(request)).ok, false);
  assert.equal(h.records('mvp_ledger').length, 0); assert.equal(h.records('member_points_ledger').length, 1);
  h.state.failWrite = ''; assert.equal((await h.main(request)).ok, true);
  assert.equal(h.records('mvp_accounts')[0].balance, 3);
});
test('实物打印失败可从页面重试，不重抽不扣分，拒绝打印他人奖品', async () => {
  const h = setup(); readyToWin(h, 'card-press'); h.state.printFailure = true;
  const result = await h.main({ action: 'prepareMemberBenefit', requestId: 'physical-request', prizeId: 'card-press' });
  assert.equal(result.ok, true, result.error); assert.equal(result.claim.printStatus, 'failed');
  h.state.printFailure = false;
  const ui = h.page('pages/member-benefit/member-benefit.js', h.main);
  await ui.page.retryPrint({ currentTarget: { dataset: { id: result.claim.id } } });
  assert.equal(h.records('member_benefit_claims')[0].printStatus, 'submitted');
  assert.equal(h.records('member_points_ledger').filter(row => row.type === 'draw').length, 1);
  h.state.openid = 'other';
  assert.equal((await h.main({ action: 'retryBenefitPrint', claimId: result.claim.id })).ok, false);
});
test('页面抽奖响应丢失后切换奖品，仍恢复原结果且只扣一次；进度重新进入保留', async () => {
  const h = setup(); let loseResponse = true;
  const ui = h.page('pages/member-benefit/member-benefit.js', async event => {
    const result = await h.main(event);
    if (event.action === 'prepareMemberBenefit' && loseResponse) { loseResponse = false; throw new Error('网络中断'); }
    return result;
  });
  await ui.page.loadStatus(); assert.equal(ui.page.data.cards.length, 6);
  await ui.page.startClaim(); assert.ok(ui.page.data.pending);
  ui.page.onSwiperChange({ detail: { current: 1 } });
  await ui.page.startClaim();
  assert.equal(ui.page.data.result.prize.id, 'wine-1'); assert.equal(ui.page.data.result.won, false);
  assert.equal(ui.page.data.result.prize.maxDraws, 20);
  assert.equal(h.records('member_points_ledger').filter(row => row.type === 'draw').length, 1);
  const reopened = h.page('pages/member-benefit/member-benefit.js', h.main);
  await reopened.page.loadStatus(); assert.equal(reopened.page.data.cards[0].progress, 1);
  assert.equal(reopened.page.data.cards[1].progress, 0);
});
test('状态保留会员原有AP和小吃券，不泄露中奖目标；关闭拒绝新抽但可恢复旧结果', async () => {
  const h = setup();
  h.seed('coin_ledger', 'ap', { openid: 'customer', change: 188 });
  h.seed('drink_coupons', 'snack', { openid: 'customer', kind: 'snack_gift', status: 'available', quantity: 1 });
  const request = { action: 'prepareMemberBenefit', requestId: 'original-request', prizeId: 'wine-1' };
  assert.equal((await h.main(request)).ok, true);
  const status = await h.main({ action: 'memberBenefitStatus' });
  assert.equal(status.ok, true, status.error); assert.equal(status.apBalance, 188); assert.equal(status.snackGifts.length, 1);
  assert.equal(JSON.stringify(status).includes('"target"'), false);
  h.seed('member_benefit_config', 'default', { id: 'default', ...h.config, enabled: false });
  assert.equal((await h.main({ ...request, requestId: 'new-request-123' })).ok, false);
  assert.equal((await h.main(request)).ok, true);
});
test('历史抽奖失败退回积分继续计入余额，超过1000条也不截断', async () => {
  const h = setup();
  for (let index = 0; index < 1005; index++) h.seed('member_points_ledger', 'refund-' + index, { openid: 'customer', type: 'refund', points: 1000, status: '已确认' });
  const result = await h.main({ action: 'memberBenefitStatus' });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.pointsBalance, 1205000);
});
test('MVP兑换酒量值与抽奖机会扣MVP并出票，实物保持隐藏', async () => {
  const h = cloudHarness(), main = h.api('bookingApi'), admin = h.api('adminServer');
  assert.equal((await admin({ action: 'adjustMvp', openid: 'customer', change: 10, requestId: 'admin-gift-1' })).ok, true);
  assert.equal((await admin({ action: 'saveMvpProduct', product: { id: 'zippo', name: '打火机', cost: 8, stock: 1, enabled: true, image: '' }, version: 0 })).ok, true);
  const ui = h.page('pages/mvp-mall/mvp-mall.js', main);
  await ui.page.load();
  await ui.page.submitExchange(ui.page.data.products.find(item => item.id === 'drink-30000'));
  assert.equal(ui.page.data.products.some(item => item.id === 'zippo'), false);
  await ui.page.submitExchange(ui.page.data.products.find(item => item.id === 'draw-once'));
  assert.equal(ui.page.data.balance, 8); assert.equal(ui.page.data.records.length, 2);
  assert.equal(h.records('point_ledger')[0].points, 30000); assert.equal(h.state.prints.length, 2);
});

test('抽奖前端触发连抽10次与连抽50次，正确扣分、发券、更新进度并支持断网重放', async () => {
  const h = setup();
  let dropOnce = true;
  const ui = h.page('pages/member-benefit/member-benefit.js', async event => {
    const result = await h.main(event);
    if (event.action === 'prepareMemberBenefit' && event.drawCount === 50 && dropOnce) { dropOnce = false; throw new Error('网络中断'); }
    return result;
  });
  await ui.page.loadStatus();
  assert.equal(ui.page.data.status.pointsBalance, 200000);
  await ui.page.startClaim({ currentTarget: { dataset: { count: 10 } } });
  assert.equal(ui.page.data.showResult, true);
  assert.equal(ui.page.data.result.drawCount, 10);
  assert.equal(ui.page.data.result.won, false);
  assert.equal(ui.page.data.status.pointsBalance, 190000);
  assert.equal(ui.page.data.cards[0].progress, 10);
  await ui.page.startClaim({ currentTarget: { dataset: { count: 50 } } });
  assert.equal(ui.page.data.pending.drawCount, 50);
  await ui.page.startClaim();
  assert.equal(ui.page.data.pending, null);
  assert.equal(ui.page.data.result.drawCount, 50);
  assert.equal(ui.page.data.result.won, true);
  assert.ok(ui.page.data.result.winCount >= 3);
  assert.equal(ui.page.data.status.pointsBalance, 140000);
  assert.equal(h.records('wine_vouchers').length, ui.page.data.result.winCount);
});
