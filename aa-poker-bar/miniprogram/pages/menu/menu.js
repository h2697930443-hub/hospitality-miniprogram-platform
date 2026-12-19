const menuData = require("../../utils/menu-data");
const menuImages = require("../../utils/menu-images");
const store = require("../../utils/admin-store");
const cloudApi = require("../../utils/cloud-api");
const { createPayment } = require("../../utils/wxpay");
const { watchCollection, closeWatchers } = require("../../utils/realtime");
const { parseTableOptions } = require("../../utils/table-config");

const VOUCHER_EXCLUDED = ["自助3小时畅饮", "呕吐清洁费", "水烟"];
const VOUCHER_EXCLUDED_RE = /自助\s*[3三]\s*小时|呕吐清洁|SHISHA|水烟/i;
const voucherExcludedCategory = (id, name = "") => [id, name].some(v => VOUCHER_EXCLUDED.includes(String(v || "")) || VOUCHER_EXCLUDED_RE.test(String(v || "")));
const voucherUnitsFor = item => item.voucherCostUnits == null ? (Number(item.price) < 39 ? 1 : 2) : Number(item.voucherCostUnits);
const WATERPIPE_KEYWORDS = /水烟|hookah|shisha/i;
const isWaterpipeCategory = (id, name = "") => String(id || "") === "水烟" || WATERPIPE_KEYWORDS.test(`${name || ""} ${id || ""}`);
const isWaterpipeItem = (item, cats = []) => !item ? false : (isWaterpipeCategory(item.category, ((Array.isArray(cats) ? cats : []).find(c => c && c.id === item.category) || {}).name) || WATERPIPE_KEYWORDS.test(String(item.name || "")));

Page({
  data: { categories: menuData.categories, products: [], filteredProducts: [], activeCategory: menuData.categories[0].id, activeCategoryName: menuData.categories[0].name, searchTerm: "", cart: [], cartCount: 0, cartTotal: 0, cartOpen: false, submitting: false, currentTable: null, voucherMode: false, voucherId: "", voucherUnits: 0, voucherCart: [], voucherCartCount: 0, voucherCostUnits: 0, voucherSubmitting: false, voucherConfirming: false, pendingVoucherRequestId: "" },
  onLoad(options = {}) { const app = getApp(); let entry = {}; try { entry = wx.getEnterOptionsSync ? wx.getEnterOptionsSync() : {}; } catch (_) {} const scannedTable = parseTableOptions({ query: options }) || parseTableOptions(entry); const voucherMode = options.mode === "voucher"; const voucherId = String(options.voucherId || ""); this.setData({ currentTable: scannedTable || app.globalData.currentTable || wx.getStorageSync("currentTable") || null, voucherMode, voucherId }); if (voucherMode && voucherId) this.restoreVoucherPending(voucherId); },
  onShow() { const app = getApp(); let entry = {}; try { entry = wx.getEnterOptionsSync ? wx.getEnterOptionsSync() : {}; } catch (_) {} const currentTable = this.data.currentTable || app.globalData.currentTable || parseTableOptions(entry) || wx.getStorageSync("currentTable") || null; this.setData({ currentTable }); this.loadProducts(); this.refreshCart(); if (this.data.voucherMode) this.loadVoucherContext(); this.startRealtime(); },
  onHide() { closeWatchers(this); },
  onUnload() { closeWatchers(this); },
  startRealtime() {
    closeWatchers(this);
    if (!cloudApi.isReady()) return;
    this._watchers = [watchCollection('goods', { where: { enabled: true } }, () => this.loadProducts(true), () => {}), watchCollection('product_categories', { where: { id: 'default' } }, () => this.loadProducts(true), () => {})].filter(Boolean);
  },
  loadProducts(silent = false) {
    const render = (rows, savedCategories = wx.getStorageSync("dogge_categories_v1")) => { const allProducts = rows.filter((item) => item.enabled !== false && !item.archivedAt && item.deleted !== true && !isWaterpipeItem(item, (Array.isArray(savedCategories) && savedCategories.length ? savedCategories : menuData.categories))).map((item) => ({ ...item, image: item.image || menuImages[item.id] || (item.sourceProductId ? menuImages[item.sourceProductId] : "") || (item.id === "mt-001" ? menuImages["mt-002"] : ""), initial: String(item.name || "狗").slice(0, 1) })); const products = this.data.voucherMode ? allProducts.filter(item => Number.isSafeInteger(voucherUnitsFor(item)) && voucherUnitsFor(item) > 0 && Number(item.price) >= 0 && item.productType !== "voucher" && item.category !== "酒券" && !voucherExcludedCategory(item.category, (((Array.isArray(savedCategories) && savedCategories.length ? savedCategories : menuData.categories).find(c => c.id === item.category)) || {}).name) && !VOUCHER_EXCLUDED_RE.test(String(item.name || "")) && !/酒券/.test(item.name || "")).map(item => ({ ...item, voucherCostUnits: voucherUnitsFor(item), voucherCount: voucherUnitsFor(item) / 2 })) : allProducts; const allConfigured = (Array.isArray(savedCategories) && savedCategories.length ? savedCategories : menuData.categories).filter(item => !isWaterpipeCategory(item.id, item.name)).map((item) => ({ ...item })); const configured = this.data.voucherMode ? allConfigured.filter(item => products.some(product => product.category === item.id)) : allConfigured; const known = new Set(configured.map((item) => item.id)); const extras = [...new Set(products.map((item) => String(item.category || "其他")).filter((id) => !known.has(id)))].sort((a, b) => a.localeCompare(b, "zh-CN")); const categories = [...configured, ...extras.map((id) => ({ id, name: id }))]; const activeCategory = categories.some(item => item.id === this.data.activeCategory) ? this.data.activeCategory : categories[0]?.id || "其他"; this.setData({ products, categories, activeCategory }, () => this.filterProducts()); };
    render(store.getProducts());
    if (cloudApi.isReady()) cloudApi.call("products").then((result) => { if (Array.isArray(result.products)) { store.replaceProducts(result.products); if (Array.isArray(result.categories)) wx.setStorageSync("dogge_categories_v1", result.categories); render(result.products, result.categories); } }).catch(() => { if (!silent) wx.showToast({ title: "菜单同步失败，请检查网络", icon: "none" }); });
  },
  selectCategory(event) { this.setData({ activeCategory: event.currentTarget.dataset.id, searchTerm: "" }, () => this.filterProducts()); },
  searchProducts(event) { this.setData({ searchTerm: String(event.detail.value || "") }, () => this.filterProducts()); },
  clearSearch() { this.setData({ searchTerm: "" }, () => this.filterProducts()); },
  filterProducts() {
    const query = String(this.data.searchTerm || "").trim().toLowerCase();
    const counts = (this.data.voucherMode ? this.data.voucherCart : this.data.cart).reduce((result, item) => {
      result[item.id] = item.count;
      return result;
    }, {});
    let matched = this.data.products.filter((item) => query ? `${item.name || ""} ${item.desc || ""} ${this.data.categories.find(category => category.id === item.category)?.name || item.category || ""}`.toLowerCase().includes(query) : item.category === this.data.activeCategory);
    if (query) {
      const seen = new Set();
      matched = matched.filter((item) => {
        const key = String(item.name || "").trim().toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    this.setData({
      activeCategoryName: this.data.categories.find(item => item.id === this.data.activeCategory)?.name || this.data.activeCategory,
      filteredProducts: matched.map((item) => ({ ...item, count: counts[item.id] || 0 }))
    });
  },
  addItem(event) { const product = this.data.products.find((item) => item.id === event.currentTarget.dataset.id); if (!product) return; if (this.data.voucherMode) return this.changeVoucherItem(product.id, 1); store.addToCart(product); this.refreshCart(); },
  changeItem(event) { if (this.data.voucherMode) return this.changeVoucherItem(event.currentTarget.dataset.id, Number(event.currentTarget.dataset.delta)); store.changeCart(event.currentTarget.dataset.id, Number(event.currentTarget.dataset.delta)); this.refreshCart(); },
  changeVoucherItem(id, delta) { if (this.data.voucherSubmitting || this.data.voucherConfirming) return; if (this.data.pendingVoucherRequestId) return wx.showToast({ title: "已有未完成兑换，请先重试确认结果", icon: "none" }); const product = this.data.products.find(item => item.id === id); if (!product) return; const current = this.data.voucherCart.find(item => item.id === id); const next = Math.max(0, Number(current?.count || 0) + delta); const voucherCart = this.data.voucherCart.filter(item => item.id !== id); if (next) voucherCart.push({ ...product, count: next }); const voucherCartCount = voucherCart.reduce((sum, item) => sum + item.count, 0); const voucherCostUnits = voucherCart.reduce((sum, item) => sum + item.count * voucherUnitsFor(item), 0); this.setData({ voucherCart, voucherCartCount, voucherCostUnits, cartCount: voucherCartCount, cartTotal: voucherCostUnits / 2 }, () => this.filterProducts()); },
  toggleCart() { if (!this.data.cartCount) return; this.setData({ cartOpen: !this.data.cartOpen }); },
  closeCart() { this.setData({ cartOpen: false }); },
  stopTap() {},
  refreshCart() {
    if (this.data.voucherMode) return this.setData({ cartCount: this.data.voucherCartCount, cartTotal: this.data.voucherCostUnits / 2 }, () => this.filterProducts());
    const cart = store.getCart().filter((item) => !isWaterpipeItem(item, (wx.getStorageSync("dogge_categories_v1") || menuData.categories)));
    this.setData({
      cart,
      cartCount: cart.reduce((sum, item) => sum + item.count, 0),
      cartTotal: cart.reduce((sum, item) => sum + Number(item.price) * item.count, 0),
      cartOpen: cart.length ? this.data.cartOpen : false
    }, () => this.filterProducts());
  },
  submitOrder() { if (this.data.voucherMode) return this.submitVoucherExchange(); if (!this.data.cart.length || this.data.submitting) return; const table = this.data.currentTable || {}; if (!table.id || !table.name) { wx.showModal({ title: "请先扫码绑定桌号", content: "请扫描对应桌位二维码后再下单，避免订单送错桌。", showCancel: false }); return; } if (!cloudApi.isReady()) { wx.showModal({ title: "暂时无法下单", content: "云服务未连接，请检查网络后重试。购物车已为你保留。", showCancel: false }); return; } const user = store.getCurrentUser(); this.setData({ submitting: true }); cloudApi.call("createOrder", { items: this.data.cart, userName: user.name, tableId: table.id, tableName: table.name }).then((result) => { store.clearCart(); this.setData({ cartOpen: false }); this.refreshCart(); this.payOrder(result.order); }).catch((error) => wx.showToast({ title: error.message || "下单失败", icon: "none" })).finally(() => this.setData({ submitting: false })); },
  submitVoucherExchange() { if (this.data.voucherSubmitting || this.data.voucherConfirming || !this.data.voucherCart.length) return; if (this.data.voucherCostUnits < 2) return wx.showToast({ title: "每次兑换至少使用1张酒券", icon: "none" }); if (!this.data.voucherId) return wx.showToast({ title: "酒券信息已失效，请返回会员中心重试", icon: "none" }); if (!cloudApi.isReady()) return wx.showToast({ title: "云服务未连接", icon: "none" }); const items = this.data.voucherCart.map(item => ({ productId: item.id, quantity: item.count })); const names = this.data.voucherCart.map(item => `${item.name} ×${item.count}`).join("、"); const key = `pending_voucher_redeem_${this.data.voucherId}`; const pending = wx.getStorageSync(key) || {}; const requestId = this.data.pendingVoucherRequestId || pending.requestId || `voucher-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`; this.setData({ voucherConfirming: true }); wx.showModal({ title: "确认兑换？", content: `将使用${this.data.voucherCostUnits / 2}张酒券兑换「${names}」，核销后不可撤销。`, confirmText: "确认兑换", cancelText: "再想想", success: modal => { if (!modal.confirm) return this.setData({ voucherConfirming: false }); this.setData({ voucherSubmitting: true, voucherConfirming: false, pendingVoucherRequestId: requestId }); wx.setStorageSync(key, { requestId, items, cart: this.data.voucherCart, voucherId: this.data.voucherId }); const table = this.data.currentTable || {}; cloudApi.call("redeemVoucher", { voucherId: this.data.voucherId, items, requestId, expectedCostUnits: this.data.voucherCostUnits, tableId: table.id || "", tableName: table.name || "" }).then(result => { wx.removeStorageSync(key); this.setData({ voucherCart: [], voucherCartCount: 0, voucherCostUnits: 0, cartCount: 0, cartTotal: 0, cartOpen: false, pendingVoucherRequestId: "" }); wx.showModal({ title: "兑换成功", content: `本次使用${Number(result.redemption?.usedVoucherCount || 0)}张酒券，请凭兑换记录到店领取。`, showCancel: false, success: () => wx.navigateBack({ delta: 1 }) }); }).catch(error => { const message = error?.message || ""; if (/商品酒券用量已变化|可用酒券不足|商品已下架或不能使用酒券兑换|商品价格无效|每次兑换至少使用1张酒券/.test(message)) { wx.removeStorageSync(key); this.setData({ pendingVoucherRequestId: "" }); if (message.includes("商品酒券用量已变化")) { this.setData({ voucherCart: [], voucherCartCount: 0, voucherCostUnits: 0, cartCount: 0, cartTotal: 0 }); this.loadProducts(); } } wx.showToast({ title: message || "兑换失败，请稍后重试", icon: "none" }); }).finally(() => this.setData({ voucherSubmitting: false })); } }); },
  restoreVoucherPending(voucherId) { const pending = wx.getStorageSync(`pending_voucher_redeem_${voucherId}`); if (!pending || pending.voucherId !== voucherId || !pending.requestId || !Array.isArray(pending.cart)) return; const voucherCart = pending.cart.filter(item => item && item.id && Number(item.count) > 0).map(item => ({ ...item, count: Number(item.count), voucherCount: voucherUnitsFor(item) / 2 })); const voucherCartCount = voucherCart.reduce((sum, item) => sum + item.count, 0); const voucherCostUnits = voucherCart.reduce((sum, item) => sum + item.count * voucherUnitsFor(item), 0); this.setData({ voucherCart, voucherCartCount, voucherCostUnits, cartCount: voucherCartCount, cartTotal: voucherCostUnits / 2, pendingVoucherRequestId: String(pending.requestId) }); },
  loadVoucherContext() { if (!this.data.voucherId || !cloudApi.isReady()) return Promise.resolve(null); const originalId = this.data.voucherId; const pending = wx.getStorageSync(`pending_voucher_redeem_${originalId}`) || {}; return cloudApi.call("myVouchers").then(result => { const available = (result.vouchers || []).filter(item => item.status === "available" && Number(item.remainingUnits) > 0); const units = available.reduce((sum, item) => sum + Number(item.remainingUnits || 0), 0); const retrying = pending.voucherId === originalId && !!pending.requestId; const voucher = available.find(item => item.id === originalId) || available[0]; if ((units < 2 || !voucher) && !retrying) { wx.showToast({ title: "酒券已使用或不可用", icon: "none" }); wx.navigateBack({ delta: 1 }); return null; } const voucherId = retrying ? originalId : voucher.id; this.setData({ voucherId, voucherUnits: units }); return { voucherId, voucherUnits: units, retrying }; }).catch(() => { wx.showToast({ title: "酒券信息同步失败", icon: "none" }); return null; }); },
  payOrder(order) {
    if (!order) return;
    wx.showActionSheet({ itemList: ["AP值支付（余额/微信补齐）", "账户余额支付", "微信支付"], success: (choice) => { if (choice.tapIndex === 0) this.payWithAp(order); else if (choice.tapIndex === 1) this.payWithBalance(order); else this.payWithWechat(order); } });
  },
  async payWithAp(order) {
    wx.showLoading({ title: "计算 AP 抵扣" });
    let settlement; let wxRequestStarted = false;
    try {
      settlement = await cloudApi.call("payOrderWithAp", { orderId: order.id });
      if (settlement.wechatDue > 0) {
        const payment = await createPayment(order.id);
        wxRequestStarted = true;
        await new Promise((resolve, reject) => wx.requestPayment({ ...payment, success: resolve, fail: reject }));
      }
      wx.hideLoading();
      const message = `AP值抵扣 ¥${Number(settlement.apPaid || 0).toFixed(2)}，余额抵扣 ¥${Number(settlement.balancePaid || 0).toFixed(2)}${settlement.wechatDue > 0 ? `，微信支付 ¥${Number(settlement.wechatDue).toFixed(2)}` : "，已完成支付"}。`;
      if (settlement.wechatDue === 0) cloudApi.call("printOrder", { orderId: order.id }).catch(() => {});
      wx.showModal({ title: settlement.wechatDue > 0 ? "支付已提交" : "支付成功", content: message, showCancel: false, success: () => wx.navigateTo({ url: "/pages/orders/orders" }) });
    } catch (error) {
      const cancelled = String(error.errMsg || "").includes("cancel");
      if (settlement && settlement.wechatDue > 0 && (!wxRequestStarted || cancelled)) {
        await cloudApi.call("releaseApPayment", { orderId: order.id }).catch(() => {});
      }
      wx.hideLoading();
      const message = settlement && settlement.wechatDue > 0 && wxRequestStarted && !cancelled ? "微信支付结果未确认，AP值和余额已暂时锁定。可在“我的订单”继续支付或取消订单退回。" : cancelled ? "已取消支付，AP值和余额抵扣已退回。" : error.message || "AP值支付失败";
      wx.showModal({ title: cancelled ? "已取消支付" : "支付未完成", content: message, showCancel: false });
    }
  },
  payWithBalance(order) {
    wx.showLoading({ title: "余额支付中" });
    cloudApi.call("payOrderWithBalance", { orderId: order.id }).then((result) => { cloudApi.call("printOrder", { orderId: order.id }).catch(() => {}); return wx.showModal({ title: "支付成功", content: `已使用余额支付 ¥${Number(order.total || 0).toFixed(2)}，剩余余额 ¥${Number(result.balance || 0).toFixed(2)}`, showCancel: false, success: () => wx.navigateTo({ url: "/pages/orders/orders" }) }); }).catch((error) => wx.showModal({ title: "余额支付失败", content: error.message || "余额不足或订单状态已变化", showCancel: false })).finally(() => wx.hideLoading());
  },
  payWithWechat(order) { wx.showLoading({ title: "发起支付" }); createPayment(order.id).then((payment) => new Promise((resolve, reject) => wx.requestPayment({ ...payment, success: resolve, fail: reject }))).then(() => { setTimeout(() => cloudApi.call("printOrder", { orderId: order.id }).catch(() => {}), 1800); return wx.showModal({ title: `取餐号 ${order.pickupNo}`, content: "支付结果正在确认，请在我的订单中查看。", showCancel: false, success: () => wx.navigateTo({ url: "/pages/orders/orders" }) }); }).catch((error) => wx.showModal({ title: "支付未完成", content: error.errMsg || error.message || "请稍后重试", showCancel: false })).finally(() => wx.hideLoading()); }
});
