function normalizePaymentResult(result = {}) {
  if (result.ok === false) throw new Error(result.error || "微信支付下单失败");

  const raw = result.payment || result.data || result;
  if (raw.returnCode === "FAIL" || (raw.resultCode && raw.resultCode !== "SUCCESS")) {
    throw new Error(raw.errCodeDes || raw.returnMsg || "微信支付下单失败");
  }
  const candidates = [raw && raw.payment, raw && raw.data, raw && raw.result, raw];
  const source = candidates.find((item) => item && typeof item === "object" && (
    item.timeStamp || item.timestamp || item.nonceStr || item.package || item.packageVal || item.paySign
  ));
  if (!source) throw new Error(result.error || "支付参数为空");

  const payment = {
    timeStamp: String(source.timeStamp || source.timestamp || ""),
    nonceStr: String(source.nonceStr || ""),
    package: String(source.package || source.packageVal || ""),
    signType: String(source.signType || "MD5"),
    paySign: String(source.paySign || "")
  };
  const missing = ["timeStamp", "nonceStr", "package", "signType", "paySign"].filter((key) => !payment[key]);
  if (missing.length) throw new Error(`支付参数不完整：${missing.join("、")}`);
  return payment;
}

module.exports = { normalizePaymentResult };
