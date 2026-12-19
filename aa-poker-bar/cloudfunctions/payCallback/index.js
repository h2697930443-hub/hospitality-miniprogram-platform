const cloud = require("wx-server-sdk"); cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV }); const db = cloud.database(); const $ = db.command;
async function queuePrint(orderId) { try { await cloud.callFunction({ name: "printOrder", data: { orderId } }); } catch (error) { console.warn("[printOrder]", error.message || error); } }

function chinaDayRange(timestamp) { const offset = 8 * 60 * 60 * 1000; const shifted = new Date(timestamp + offset); const key = `${shifted.getUTCFullYear()}${String(shifted.getUTCMonth() + 1).padStart(2, "0")}${String(shifted.getUTCDate()).padStart(2, "0")}`; const start = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - offset; return { key, start, end: start + 24 * 60 * 60 * 1000 }; }

async function grantDrinkPoints(order, paidAt) { if (!order.openid) return; const points = Math.floor(Math.max(0, Number(order.total || 0)) * 260); if (!points) return; const id = `spend_drink_${order.id}`; try { await db.collection("point_ledger").doc(id).get(); } catch (_) { await db.collection("point_ledger").doc(id).set({ data: { id, userId: order.openid, openid: order.openid, userName: order.userName || "到店顾客", type: "gift", points, status: "已确认", reason: "消费赠送酒量值（每1元260酒量值）", createdAt: paidAt, confirmedAt: paidAt, source: "spend_drink_points", sourceOrderId: order.id } }); } }
async function grantWineVouchers(order, paidAt) { const items = Array.isArray(order.items) ? order.items : []; const count = items.reduce((sum, item) => sum + (item.productType === "voucher" || item.id === "wine-voucher-78" || item.category === "酒券" || /酒券/.test(item.name || "") ? Math.max(1, Number(item.count) || 1) : 0), 0); if (!order.openid || !count) return; for (let index = 1; index <= count; index += 1) { const data = { id: `voucher_${order.id}_${index}`, openid: order.openid, sourceOrderId: order.id, sequence: index, batchValue: 78, faceValue: 78, totalUnits: 2, usedUnits: 0, voucherType: "wine", status: "available", createdAt: paidAt, updatedAt: paidAt }; try { await db.collection("wine_vouchers").doc(data.id).get(); } catch (_) { await db.collection("wine_vouchers").doc(data.id).set({ data }); } } }

exports.main = async (event = {}) => {
  const data = event.data || event;
  const orderId = String(data.outTradeNo || "");
  if (!orderId || String(data.resultCode || "") !== "SUCCESS") return { errcode: 0, errmsg: "ok" };
  const result = await db.collection("orders").where({ id: orderId }).limit(1).get();
  const order = result.data && result.data[0];
  if (!order || !["待支付", "待微信补款", "已支付"].includes(order.status)) return { errcode: 0, errmsg: "ok" };

  // For AP + balance + WeChat orders, WeChat only collects the remaining amount.
  const isSplitPayment = order.paymentMethod === "ap_split";
  const expectedCents = isSplitPayment
    ? Math.round(Number(order.wechatDue || order.wechatPaid || 0) * 100)
    : Math.round(Number(order.total || 0) * 100);
  if (expectedCents <= 0 || expectedCents !== Number(data.totalFee)) return { errcode: 0, errmsg: "ok" };

  const paidAt = Number(order.paidAt || Date.now());
  if (order.status !== "已支付") {
    const confirmedAt = Date.now();
    const paymentMethod = isSplitPayment ? "ap_split" : (order.paymentMethod || "wechat");
    const wechatPaid = Number((expectedCents / 100).toFixed(2));
    await db.collection("orders").doc(order._id).update({ data: {
      status: "已支付", paymentMethod, wechatPaid, paidAt: confirmedAt, updatedAt: confirmedAt,
      transactionId: data.transactionId || "", cancelledAt: null
    } });
    Object.assign(order, { status: "已支付", paymentMethod, wechatPaid, paidAt: confirmedAt });
  } else if (!order.paymentMethod) {
    // Backfill the method for older WeChat-paid orders when a valid callback is replayed.
    await db.collection("orders").doc(order._id).update({ data: { paymentMethod: "wechat", wechatPaid: Number((expectedCents / 100).toFixed(2)) } });
    order.paymentMethod = "wechat";
    order.wechatPaid = Number((expectedCents / 100).toFixed(2));
  }
  await grantDrinkPoints(order, Number(order.paidAt || paidAt));
  await grantWineVouchers(order, Number(order.paidAt || paidAt));
  await queuePrint(order.id);
  return { errcode: 0, errmsg: "ok" };
};
