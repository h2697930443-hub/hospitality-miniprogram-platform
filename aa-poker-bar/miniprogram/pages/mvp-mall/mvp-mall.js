const api = require('../../utils/cloud-api');
const prizeImages = { pillows: '/assets/prizes/sinomax-pillows.jpg', zippo: '/assets/prizes/zippo-poker.jpg', popmart: '/assets/prizes/labubu-3.jpg', powerbank: '/assets/prizes/baseus-titanium.jpg', toothbrush: '/assets/prizes/philips-hx2571.png', rabbit: '/assets/prizes/herberry-annie.jpg' };
Page({
  data: { balance: 0, openid: '', products: [], records: [], ledger: [], loading: false, exchangingId: '', printingId: '' },
  onShow() { this.load(); },
  onPullDownRefresh() { return this.load().finally(() => wx.stopPullDownRefresh()); },
  async load() {
    if (!api.isReady()) return wx.showToast({ title: '云服务未连接', icon: 'none' });
    this.setData({ loading: true });
    try {
      const result = await api.call('mvpMall');
      (result.records || []).forEach(record => { const key = `mvp_request_${result.openid}_${record.productId}`; if (wx.getStorageSync(key) === record.requestId) wx.removeStorageSync(key); });
      this.setData({ balance: result.balance, openid: result.openid, products: (result.products || []).map(item => ({ ...item, image: item.image || prizeImages[item.id] || '' })), records: (result.records || []).map(record => ({ ...record, dateText: new Date(record.createdAt).toLocaleString('zh-CN', { hour12: false }) })), ledger: result.ledger || [] });
    } catch (error) { wx.showToast({ title: error.message || '商城加载失败', icon: 'none' }); }
    finally { this.setData({ loading: false }); }
  },
  exchange(event) {
    if (this.data.exchangingId) return;
    const product = this.data.products.find(item => item.id === event.currentTarget.dataset.id);
    if (!product || !product.enabled || (product.kind === 'physical' && !product.stock)) return wx.showToast({ title: '商品缺货或已下架', icon: 'none' });
    if (this.data.balance < product.cost) return wx.showToast({ title: 'MVP值不足', icon: 'none' });
    wx.showModal({ title: '确认兑换', content: `使用${product.cost} MVP值兑换「${product.name}」，${product.kind === 'drink' ? '酒量值将立即到账' : product.kind === 'draw' ? '一次抽奖机会将立即到账' : '实物到店领取'}。`, success: result => { if (result.confirm) this.submitExchange(product); } });
  },
  async submitExchange(product) {
    if (this.data.exchangingId) return;
    const key = `mvp_request_${this.data.openid}_${product.id}`;
    const requestId = wx.getStorageSync(key) || `mvp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    wx.setStorageSync(key, requestId);
    this.setData({ exchangingId: product.id });
    try {
      const result = await api.call('redeemMvp', { productId: product.id, expectedCost: product.cost, requestId });
      wx.removeStorageSync(key);
      wx.showModal({ title: '兑换成功', content: `${product.kind === 'drink' ? '酒量值已到账' : product.kind === 'draw' ? '一次抽奖机会已到账，可前往积分抽奖使用' : '请到店领取商品'}。${result.printStatus === 'submitted' ? '小票已提交打印。' : '小票尚未成功提交，请在兑换记录中重试打印，不会再次扣除MVP值。'}`, showCancel: false });
    } catch (error) {
      // 网络响应丢失时保留同一请求号，重试只查询已完成兑换，不再次扣款。
      wx.showModal({ title: '兑换未完成或结果待确认', content: `${error.message || '请稍后重试'}。若已有兑换记录，不要重复下单；没有成功记录的失败兑换不会扣除MVP值。`, showCancel: false });
    } finally { this.setData({ exchangingId: '' }); await this.load(); }
  },
  async retryPrint(event) {
    if (this.data.printingId) return;
    const redemptionId = event.currentTarget.dataset.id;
    this.setData({ printingId: redemptionId });
    try { const result = await api.call('retryMvpPrint', { redemptionId }); wx.showToast({ title: result.printStatus === 'submitted' ? '已提交打印' : '打印未完成，请稍后重试', icon: 'none' }); }
    catch (error) { wx.showToast({ title: error.message || '打印失败', icon: 'none' }); }
    finally { this.setData({ printingId: '' }); await this.load(); }
  },
});
