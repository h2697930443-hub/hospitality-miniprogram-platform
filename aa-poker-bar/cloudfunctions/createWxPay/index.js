const cloud = require("wx-server-sdk");

const ENV_ID = "cloud-env-venue-a-redacted";
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event = {}) => {
  const openid = cloud.getWXContext().OPENID || "";
  const orderId = String(event.orderId || "");
  if (!openid || !orderId) return { ok: false, error: "订单信息无效" };

  const result = await db.collection("orders").where({ id: orderId, openid }).limit(1).get();
  const order = result.data && result.data[0];
  if (!order) return { ok: false, error: "订单不存在或无权支付" };
  if (order.status !== "待支付") return { ok: false, error: "订单状态不可支付" };

  const totalFee = Math.round(Number(order.total) * 100);
  if (totalFee <= 0) return { ok: false, error: "订单金额无效" };

  const subMchId = String(process.env.SUB_MCH_ID || "").trim();
  if (!subMchId) return { ok: false, error: "微信支付商户号尚未配置，请先绑定商户号" };

  try {
    const payment = await cloud.cloudPay.unifiedOrder({
      body: "AA Poker bar 店内点单",
      outTradeNo: order.id,
      totalFee,
      spbillCreateIp: "127.0.0.1",
      tradeType: "JSAPI",
      openid,
      subMchId,
      envId: ENV_ID,
      functionName: "payCallback"
    });
    if (payment.returnCode !== "SUCCESS" || (payment.resultCode && payment.resultCode !== "SUCCESS")) {
      return { ok: false, error: payment.errCodeDes || payment.returnMsg || "微信支付下单失败" };
    }
    return { ok: true, payment };
  } catch (error) {
    return { ok: false, error: `微信支付下单失败：${error.message || "请检查商户配置"}` };
  }
};
