/**
 * UNO 购物车 + 订单
 */
const TABLE_KEY = "uno_table_selection";
const ORDER_KEY = "uno_orders";

function ck() { const t = wx.getStorageSync(TABLE_KEY); return t ? "uno_cart_" + t.tableId : "uno_cart"; }
function getCart() { return wx.getStorageSync(ck()) || []; }
function saveCart(c) { wx.setStorageSync(ck(), c); }
function getMemberProfile() { return wx.getStorageSync("uno_member_profile") || null; }
function isCurrentMember() {
  const member = getMemberProfile();
  return !!(member && (member._id || member.openid));
}
function discountFromLevel(level) {
  const value = Number(level) || 0;
  if (value >= 5) return 8.5;
  if (value >= 4) return 8.8;
  if (value >= 3) return 9.2;
  if (value >= 2) return 9.5;
  if (value >= 1) return 9.8;
  return 10;
}

function addItem(product, qty, variant = "single") {
  const cart = getCart();
  qty = qty || 1;
  const id = product._id || product.id;
  const originalPrice = Number(product.price) || 0;
  const variantPrice = variant === "halfDozen" ? Number(product.halfDozenPrice) : variant === "dozen" ? Number(product.dozenPrice) : 0;
  const member = getMemberProfile();
  const discount = member ? discountFromLevel(member.level) : 10;
  const useMemberPrice = isCurrentMember() && discount < 10;
  const flashActive = !!(product.isFlashSale && Number(product.flashPrice) > 0 && Number(product.flashLimit || 0) > Number(product.flashSold || 0));
  const memberPrice = Math.round((variantPrice || originalPrice) * discount * 10) / 100;
  const effectivePrice = flashActive && variant === "single" ? Number(product.flashPrice) : (variantPrice || memberPrice);
  const key = variant === "single" ? id : `${id}:${variant}`;
  const found = cart.find(i => i.productId === key);
  if (found) found.quantity += qty;
  else cart.push({
    productId: key,
    baseProductId: id,
    variant,
    name: product.name,
    price: effectivePrice,
    originalPrice: variantPrice || originalPrice,
    levelDiscount: discount,
    // 套餐价是商家设置的整包价，不再标记为单件会员折扣价。
    isMemberPrice: !flashActive && useMemberPrice && variant === "single",
    isFlashSale: flashActive && variant === "single",
    image: product.image || "",
    quantity: qty
  });
  saveCart(cart);
}

function removeItem(pid) { saveCart(getCart().filter(i => i.productId !== pid)); }
function updateQuantity(pid, q) {
  saveCart(getCart().map(i => i.productId === pid ? { ...i, quantity: Math.max(0, q) } : i).filter(i => i.quantity > 0));
}
function clearCart() { wx.removeStorageSync(ck()); }
function getTotal() { return getCart().reduce((s, i) => s + i.price * i.quantity, 0); }
function getItemCount() { return getCart().reduce((s, i) => s + i.quantity, 0); }
function getTableSelection() { return wx.getStorageSync(TABLE_KEY) || null; }
function setTableSelection(table) {
  if (!table) return;
  const tableId = String(table.tableId || table.id || table.tableNo || table.name || "").trim();
  const tableName = String(table.tableName || table.name || tableId && `${tableId}号桌` || "").trim();
  if (!tableId || !tableName) return;
  wx.setStorageSync(TABLE_KEY, { tableId, tableName, tableType: table.tableType || table.type || "" });
}

function cloudErrorMessage(error) {
  if (!error) return "未知错误";
  const raw = [
    error.message,
    error.errMsg,
    error.errCode,
    error.code
  ].filter(Boolean).join(" ");
  if (/FunctionName|function not found|not found|不存在|404/i.test(raw)) {
    return "云函数 adminServer 未上传或未部署";
  }
  if (/permission|unauthorized|unauthenticated|auth|denied|权限|未认证/i.test(raw)) {
    return "云开发权限未配置，需上传 adminServer 云函数或调整数据库权限";
  }
  return raw || "未知错误";
}

async function createOrderByFunction(order) {
  const res = await wx.cloud.callFunction({
    name: "adminServer",
    data: { action: "createOrder", data: order }
  });
  const result = res && res.result ? res.result : res;
  if (result && result.error) throw new Error(result.error);
  const id = result && (result._id || result.id);
  if (!id) throw new Error("云函数未返回订单 ID");
  return { ...order, _id: id };
}

async function createOrderDirect(order, table) {
  const db = wx.cloud.database();
  const res = await db.collection("orders").add({ data: order });
  const cloudOrder = { ...order, _id: res._id };
  try {
    const t = await db.collection("tables").where({ name: table.tableName }).limit(1).get();
    if (t.data.length) {
      await db.collection("tables").doc(t.data[0]._id).update({
        data: { status: "occupied", currentOrderId: cloudOrder._id }
      });
    }
  } catch (e) {
    console.warn("[cart] table update failed:", e);
  }
  return cloudOrder;
}

async function createOrder(options = {}) {
  const cart = getCart();
  const table = getTableSelection();
  const member = getMemberProfile();
  if (!cart.length || !table) return null;

  const order = {
    clientOrderId: "UNO" + Date.now().toString(36).toUpperCase(),
    tableId: table.tableId,
    tableName: table.tableName,
    openid: member && member.openid || "",
    memberId: member && member._id || "",
    memberName: member && (member.name || member.nickName) || "",
    isMember: !!member,
    items: cart.map(i => ({
      productId: i.baseProductId || i.productId,
      variant: i.variant || "single",
      name: i.name,
      price: Number(i.price) || 0,
      originalPrice: Number(i.originalPrice) || Number(i.price) || 0,
      levelDiscount: Number(i.levelDiscount) || 10,
      isFlashSale: !!i.isFlashSale,
      isMemberPrice: !!i.isMemberPrice,
      finalPrice: (Number(i.price) || 0) * (Number(i.quantity) || 0),
      image: i.image || "",
      quantity: i.quantity
    })),
    totalPrice: getTotal(),
    orderStatus: "pending",
    paymentStatus: "unpaid",
    useBalance: !!options.useBalance,
    createTime: new Date().toISOString()
  };

  let cloudOrder = null;
  let lastError = null;
  try {
    cloudOrder = await createOrderByFunction(order);
    console.log("[cart] saved by cloud function", cloudOrder._id);
  } catch (e) {
    lastError = e;
    console.warn("[cart] cloud function failed:", e);
    try {
      cloudOrder = await createOrderDirect(order, table);
      console.log("[cart] saved to cloud directly", cloudOrder._id);
    } catch (err) {
      console.error("[cart] cloud write failed:", err);
      throw new Error(cloudErrorMessage(lastError || err));
    }
  }

  const orders = wx.getStorageSync(ORDER_KEY) || [];
  orders.unshift(cloudOrder);
  wx.setStorageSync(ORDER_KEY, orders);
  clearCart();
  console.log("[cart] saved to localStorage");

  return cloudOrder;
}

function getOrders() { return wx.getStorageSync(ORDER_KEY) || []; }

module.exports = { getCart, addItem, removeItem, updateQuantity, clearCart, getTotal, getItemCount,
  getTableSelection, setTableSelection, createOrder, getOrders,
  getMemberProfile, isCurrentMember, discountFromLevel,
  getStatusLabel: s => ({ pending: "待接单", accepted: "已接单", making: "制作中", completed: "已完成" }[s] || s)
};
