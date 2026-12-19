const store = require("../../utils/admin-store");
const cloudApi = require("../../utils/cloud-api");
const { createPayment } = require("../../utils/wxpay");
const { watchCollection, closeWatchers } = require("../../utils/realtime");
const formatOrderTime = require("../../utils/order-time");

Page({
  data: { orders: [], loading: true, payingId: "", cancellingId: "", printingId: "" },
  onShow() { this.loadOrders(); this.startRealtime(); },
  onHide() { closeWatchers(this); if (this._payTimer) { clearTimeout(this._payTimer); this._payTimer = null; } },
  onUnload() { closeWatchers(this); if (this._payTimer) { clearTimeout(this._payTimer); this._payTimer = null; } },
  startRealtime() {
    closeWatchers(this);
    if (!cloudApi.isReady()) return;
    const openid = store.getCurrentUser().id;
    if (!openid || openid === 'local-guest') return;
    this._watchers = [watchCollection('orders', { where: { openid } }, () => this.loadOrders(true), () => {})].filter(Boolean);
  },
  loadOrders(silent = false) {
    if (this.ordersRequesting) return Promise.resolve();
    this.ordersRequesting = true;
    const user = store.getCurrentUser();
    const format = (rows, redemptions = []) => [
      ...rows.map((item) => ({ ...item, recordType: "order", time: formatOrderTime(item.createdAt) || item.time || "—", sortTime: Number(item.createdAt || 0) })),
      ...redemptions.map((item) => ({ ...item, isRedemption: true, recordLabel: item.recordType === "snack_redemption" ? "小吃券兑换" : "酒券兑换", displayTitle: item.recordType === "snack_redemption" ? item.productName : (item.productName || (item.items || []).map((product) => `${product.productName} ×${product.quantity}`).join("、")), voucherUsage: item.recordType === "wine_redemption" ? `${Number(item.usedVoucherCount ?? Number(item.costUnits || 0) / 2)}张` : "", time: formatOrderTime(item.createdAt) || "—", sortTime: Number(item.createdAt || 0) }))
    ].sort((a, b) => b.sortTime - a.sortTime);
    if (!cloudApi.isReady()) {
      this.setData({ orders: format(store.getOrders().filter((item) => item.userId === user.id || item.openid === user.id)), loading: false });
      this.ordersRequesting = false;
      return Promise.resolve();
    }
    return cloudApi.call("myOrders").then((result) => {
      this.setData({ orders: format(result.orders || [], result.redemptions || []), loading: false });
    }).catch(() => {
      if (!silent) wx.showToast({ title: "订单同步失败，请稍后重试", icon: "none" });
      this.setData({ loading: false });
    }).finally(() => { this.ordersRequesting = false; });
  },
  async retryRedemptionPrint(event) {
    if (this.data.printingId) return;
    const redemptionId = event.currentTarget.dataset.id;
    this.setData({ printingId: redemptionId });
    try {
      const result = await cloudApi.call("retryRedemptionPrint", { redemptionId });
      wx.showToast({ title: result.printStatus === "submitted" ? "小票已提交" : "打印未完成，请稍后重试", icon: "none" });
      await this.loadOrders(true);
    } catch (error) { wx.showToast({ title: error.message || "打印失败", icon: "none" }); }
    finally { this.setData({ printingId: "" }); }
  },
  payOrder(event) {
    const order = this.data.orders.find((item) => item.id === event.currentTarget.dataset.id);
    if (!order || !["待支付", "待微信补款"].includes(order.status) || this.data.payingId) return;
    if (order.status === "待微信补款") return this.payWithWechat(order);
    wx.showActionSheet({ itemList: ["AP值支付（余额/微信补齐）", "账户余额支付", "微信支付"], success: (choice) => { if (choice.tapIndex === 0) this.payWithAp(order); else if (choice.tapIndex === 1) this.payWithBalance(order); else this.payWithWechat(order); } });
  },
  async payWithAp(order) {
    this.setData({ payingId: order.id }); wx.showLoading({ title: "计算 AP 抵扣" }); let settlement; let wxRequestStarted = false;
    try {
      settlement = await cloudApi.call("payOrderWithAp", { orderId: order.id });
      if (settlement.wechatDue > 0) { const payment = await createPayment(order.id); wxRequestStarted = true; await new Promise((resolve, reject) => wx.requestPayment({ ...payment, success: resolve, fail: reject })); }
      if (settlement.wechatDue === 0) cloudApi.call("printOrder", { orderId: order.id }).catch(() => {});
      wx.showToast({ title: settlement.wechatDue > 0 ? "支付结果确认中" : "支付成功", icon: "none" });
      this._payTimer = setTimeout(() => { this._payTimer = null; this.loadOrders(true); }, 1200);
    } catch (error) {
      const cancelled = String(error.errMsg || "").includes("cancel");
      if (settlement && settlement.wechatDue > 0 && (!wxRequestStarted || cancelled)) await cloudApi.call("releaseApPayment", { orderId: order.id }).catch(() => {});
      wx.showModal({ title: cancelled ? "已取消支付" : "支付未完成", content: settlement && settlement.wechatDue > 0 && wxRequestStarted && !cancelled ? "AP值和余额已暂时锁定，请继续支付或取消订单退回。" : cancelled ? "AP值和余额抵扣已退回。" : error.message || "AP值支付失败", showCancel: false });
    } finally { wx.hideLoading(); this.setData({ payingId: "" }); }
  },
  payWithBalance(order) {
    this.setData({ payingId: order.id });
    wx.showLoading({ title: "余额支付中" });
    cloudApi.call("payOrderWithBalance", { orderId: order.id }).then(() => { cloudApi.call("printOrder", { orderId: order.id }).catch(() => {}); return this.loadOrders(true); }).catch((error) => wx.showModal({ title: "余额支付失败", content: error.message || "余额不足或订单状态已变化", showCancel: false })).finally(() => { wx.hideLoading(); this.setData({ payingId: "" }); });
  },
  async payWithWechat(order) {
    this.setData({ payingId: order.id });
    wx.showLoading({ title: "发起支付" });
    let wxRequestStarted = false;
    try {
      const payment = await createPayment(order.id);
      wxRequestStarted = true;
      await new Promise((resolve, reject) => wx.requestPayment({ ...payment, success: resolve, fail: reject }));
      setTimeout(() => cloudApi.call("printOrder", { orderId: order.id }).catch(() => {}), 1800);
      wx.showToast({ title: "支付结果确认中", icon: "none" });
      this._payTimer = setTimeout(() => { this._payTimer = null; this.loadOrders(true); }, 1500);
    } catch (error) {
      const cancelled = String(error.errMsg || "").includes("cancel");
      if (order.status === "待微信补款" && (cancelled || !wxRequestStarted)) await cloudApi.call("releaseApPayment", { orderId: order.id }).catch(() => {});
      if (!cancelled) wx.showModal({ title: "支付未完成", content: order.status === "待微信补款" && wxRequestStarted ? "AP值和余额已暂时锁定，请继续支付或取消订单退回。" : error.errMsg || error.message || "请稍后重试", showCancel: false });
    } finally { wx.hideLoading(); this.setData({ payingId: "" }); }
  },
  cancelOrder(event) {
    const order = this.data.orders.find((item) => item.id === event.currentTarget.dataset.id);
    if (!order || !["待支付", "待微信补款"].includes(order.status) || this.data.cancellingId) return;
    wx.showModal({ title: "取消订单", content: `确认取消取餐号 ${order.pickupNo} 的订单吗？`, success: (modalResult) => {
      if (!modalResult.confirm) return;
      this.setData({ cancellingId: order.id });
      if (!cloudApi.isReady()) {
        store.cancelPendingOrder(order.id);
        wx.showToast({ title: "订单已取消", icon: "success" });
        this.setData({ cancellingId: "" });
        return this.loadOrders(true);
      }
      cloudApi.call("cancelOrder", { orderId: order.id }).then(() => {
        wx.showToast({ title: "订单已取消", icon: "success" });
        return this.loadOrders(true);
      }).catch((error) => wx.showToast({ title: error.message || "取消失败", icon: "none" }))
        .finally(() => this.setData({ cancellingId: "" }));
    } });
  },
  reorder() { wx.navigateTo({ url: "/pages/menu/menu" }); }
});
