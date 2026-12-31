const cartUtil = require("../../utils/cart");

Page({
  data: { cart: [], total: 0, tableName: "", member: null, useBalance: false },

  onShow() {
    const t = cartUtil.getTableSelection();
    this.setData({
      cart: cartUtil.getCart(),
      total: cartUtil.getTotal(),
      tableName: t ? t.tableName : "",
      member: cartUtil.getMemberProfile()
    });
  },

  toggleBalance(e) { this.setData({ useBalance: !!e.detail.value }); },

  refresh() {
    this.setData({
      cart: cartUtil.getCart(),
      total: cartUtil.getTotal()
    });
  },

  plus(e) {
    const id = e.currentTarget.dataset.id;
    const item = this.data.cart.find(i => i.productId === id);
    if (!item) return;
    cartUtil.updateQuantity(id, item.quantity + 1);
    this.refresh();
  },

  minus(e) {
    const id = e.currentTarget.dataset.id;
    const item = this.data.cart.find(i => i.productId === id);
    if (!item) return;
    if (item.quantity <= 1) {
      cartUtil.removeItem(id);
    } else {
      cartUtil.updateQuantity(id, item.quantity - 1);
    }
    this.refresh();
  },

  async submit() {
    const cart = cartUtil.getCart();
    const table = cartUtil.getTableSelection();
    console.log("[cart] submit: cart=", cart, "table=", table);
    if (!cart.length) {
      wx.showToast({ title: "购物车为空", icon: "none" });
      return;
    }
    if (!table) {
      wx.showToast({ title: "请先选桌位", icon: "none" });
      return;
    }
    wx.showLoading({ title: "提交中" });
    try {
      const order = await cartUtil.createOrder({ useBalance: this.data.useBalance });
      wx.hideLoading();
      console.log("[cart] order created:", order);
      wx.showToast({ title: "提交成功", icon: "success" });
      setTimeout(() => wx.navigateTo({ url: "/pages/orders/orders" }), 800);
    } catch(e) {
      wx.hideLoading();
      console.error("[cart] submit error:", e);
      wx.showModal({
        title: "提交失败",
        content: e.message || "订单未同步到后台，请检查云开发配置",
        showCancel: false
      });
    }
  }
});
