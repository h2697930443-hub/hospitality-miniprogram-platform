const cloud = require("wx-server-sdk");
const https = require("https");
const crypto = require("crypto");
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

function sign(params, secret) {
  const query = Object.keys(params).sort().map((key) => `${key}=${params[key]}`).join("&");
  return crypto.createHash("md5").update(`${query}&appsecret=${secret}`).digest("hex").toUpperCase();
}

function requestPrint(params) {
  return new Promise((resolve, reject) => {
    const body = new URLSearchParams(params).toString();
    const req = https.request({ hostname: "open.spyun.net", path: "/v1/printer/print", method: "POST", timeout: 10000, headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(body) } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { text += chunk; });
      res.on("end", () => { try { resolve({ statusCode: res.statusCode, data: JSON.parse(text || "{}") }); } catch (_) { resolve({ statusCode: res.statusCode, data: { errormsg: text } }); } });
    });
    req.on("timeout", () => req.destroy(new Error("商鹏云打印请求超时")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

function paymentLabel(order) {
  const method = order.paymentMethod || "wechat";
  if (!["wechat", "ap", "ap_split", "balance"].includes(method)) return method;
  const ap = Number(order.apPaid || 0) > 0;
  const balance = Number(order.balancePaid || 0) > 0 || method === "balance";
  const wechat = Number(order.wechatPaid || 0) > 0 || Number(order.wechatDue || 0) > 0 || method === "wechat";
  if (balance) return [wechat && "微信", ap && "AP", "余额"].filter(Boolean).join("加") + "支付";
  if (wechat || method === "ap_split") return ap ? "微信＋AP支付" : "微信支付";
  return ap || method === "ap" ? "纯AP" : "微信支付";
}

function formatContent(order) {
  const phone = String(order.phone || order.phoneLast4 || "").replace(/\D/g, "");
  const phoneLast4 = phone ? phone.slice(-4) : "未提供";
  const orderTime = order.createdAt ? new Date(Number(order.createdAt)).toLocaleString("zh-CN", { hour12: false, timeZone: "Asia/Shanghai" }) : "未记录";
  const lines = ["AA Poker Bar", `下单时间：${orderTime}`, `桌号：${order.tableName || "未绑定桌号"}`, `昵称：${order.userName || "到店顾客"}`, `手机号后四位：${phoneLast4}`, `取餐号：${order.pickupNo || "—"}`, "------------------------------", "商品明细："];
  (order.items || []).forEach((item) => lines.push(`${item.name || "商品"} x${item.count || 1}  ¥${(Number(item.price || 0) * Number(item.count || 1)).toFixed(2)}`));
  lines.push("------------------------------", `合计：¥${Number(order.total || 0).toFixed(2)}`, `支付：${paymentLabel(order)}`);
  if (Number(order.apPaid || 0) > 0 && (Number(order.wechatPaid || 0) > 0 || Number(order.wechatDue || 0) > 0)) {
    const wechatPaid = order.wechatPaid == null ? order.wechatDue : order.wechatPaid;
    lines.push(`微信支付：¥${Number(wechatPaid || 0).toFixed(2)}`, `AP抵扣：${Number(order.apPaid).toFixed(2)} AP`);
    if (Number(order.balancePaid || 0) > 0) lines.push(`余额支付：¥${Number(order.balancePaid).toFixed(2)}`);
  }
  lines.push(`订单：${order.id}`, "请按取餐号出品");
  return lines.join("\n");
}
function formatDrinkContent(request) {
  const action = request.type === "withdraw" ? "取酒量值" : "存酒量值";
  const sign = request.type === "withdraw" ? "-" : "+";
  const phoneLast4 = String(request.phoneLast4 || "").replace(/\D/g, "").slice(-4) || "未提供";
  const operationTime = request.createdAt ? new Date(Number(request.createdAt)).toLocaleString("zh-CN", { hour12: false, timeZone: "Asia/Shanghai" }) : "未记录";
  return ["AA Poker Bar", `操作时间：${operationTime}`, `桌号：${request.tableName || "未绑定桌号"}`, `昵称：${request.userName || "到店顾客"}`, `手机号后四位：${phoneLast4}`, "操作：酒量值变动", "------------------------------", `类型：${action}`, `数量：${sign}${Number(request.points || 0)} 酒量值`, `原因：${request.reason || "—"}`, `记录：${request.id}`, "请按记录核对"].join("\n");
}
function formatMvpContent(redemption) {
  const phoneLast4 = String(redemption.phoneLast4 || redemption.phone || "").replace(/\D/g, "").slice(-4) || "未提供";
  const operationTime = redemption.createdAt ? new Date(Number(redemption.createdAt)).toLocaleString("zh-CN", { hour12: false, timeZone: "Asia/Shanghai" }) : "未记录";
  const fulfilled = redemption.kind === "drink" ? "酒量值已入客户账户" : redemption.kind === "draw" ? "一次抽奖机会已入客户账户" : "实物到店领取";
  return ["AA Poker Bar", "MVP商城兑换", `时间：${operationTime}`, `昵称：${redemption.userName || "到店顾客"}`, `手机号后四位：${phoneLast4}`, `桌号：${redemption.tableName || "未绑定桌号"}`, "------------------------------", `商品：${redemption.productName || "MVP兑换商品"}`, `消耗：${Number(redemption.cost || 0)} MVP值`, `类型：${fulfilled}`, redemption.kind === "drink" ? `到账酒量值：${Number(redemption.drinkPoints || 0)}` : redemption.kind === "draw" ? "到账抽奖机会：1次（1000抽奖积分）" : "领取方式：到店领取", `兑换记录：${redemption.id}`, "请按记录核对"].join("\n");
}
function formatBenefitContent(claim) {
  const prize = claim.prize || {};
  const phoneLast4 = String(claim.phoneLast4 || claim.phone || "").replace(/\D/g, "").slice(-4) || "未提供";
  const operationTime = claim.issuedAt || claim.createdAt ? new Date(Number(claim.issuedAt || claim.createdAt)).toLocaleString("zh-CN", { hour12: false, timeZone: "Asia/Shanghai" }) : "未记录";
  return ["AA Poker Bar", "抽奖实物中奖", `时间：${operationTime}`, `昵称：${claim.userName || "到店顾客"}`, `手机号后四位：${phoneLast4}`, `桌号：${claim.tableName || "未绑定桌号"}`, "------------------------------", `奖品：${prize.name || "实物奖品"} x${Number(prize.amount || 1)}`, `中奖记录：${claim.id}`, "领取方式：到店领取", "请按中奖记录核对"].join("\n");
}
async function sendPrint(order, jobId, formatter = formatContent) {
  const appid = String(process.env.SPYUN_APPID || "").trim(); const appsecret = String(process.env.SPYUN_APPSECRET || "").trim(); const sn = String(process.env.SPYUN_PRINTER_SN || "").trim();
  if (!appid || !appsecret || !sn) return { ok: false, error: "未配置商鹏云打印环境变量" };
  const params = { appid, timestamp: Math.floor(Date.now() / 1000), sn, content: formatter(order), times: 1 }; params.sign = sign(params, appsecret);
  const result = await requestPrint(params); const success = result.statusCode === 200 && Number(result.data.errorcode) === 0; return { ok: success, jobId, error: success ? "" : String(result.data.errormsg || "商鹏云打印失败") };
}

async function runTransactionWithRetry(work, attempts = 4) {
  let lastError;
  for (let index = 0; index < attempts; index += 1) {
    try { return await db.runTransaction(work); }
    catch (error) {
      lastError = error;
      const message = String(error && (error.message || error.errMsg) || "");
      if (!/TransactionBusy|TRANSACTION_BUSY|501001/i.test(message) || index === attempts - 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 150 * (index + 1)));
    }
  }
  throw lastError;
}

async function claimPrintJob(orderId, prefix = "print") {
  const jobId = `${prefix}_${orderId}`;
  const now = Date.now();
  const token = crypto.randomBytes(8).toString("hex");
  try {
    return await runTransactionWithRetry(async (transaction) => {
    let existing;
    try { existing = (await transaction.collection("print_jobs").doc(jobId).get()).data; } catch (_) {}
    if (existing?.status === "printed") return { jobId, done: true };
    if (existing?.status === "printing" && now - Number(existing.updatedAt || 0) < 30000) return { jobId, busy: true };
    const data = { id: jobId, orderId, status: "printing", attempts: Number(existing?.attempts || 0) + 1, lockToken: token, createdAt: existing?.createdAt || now, updatedAt: now };
    if (existing) await transaction.collection("print_jobs").doc(jobId).update({ data }); else await transaction.collection("print_jobs").doc(jobId).set({ data });
    return { jobId, token };
    });
  } catch (error) {
    // Older environments may not have run initDB yet. Printing itself should
    // not be blocked by the optional job-audit collection.
    if (/print_jobs|COLLECTION_NOT_EXIST|ResourceNotFound/i.test(String(error && error.message || ""))) return { jobId, token, tracking: false };
    throw error;
  }
}

async function updatePrintJob(jobId, data) {
  try { await db.collection("print_jobs").doc(jobId).update({ data }); } catch (error) {
    if (!/print_jobs|COLLECTION_NOT_EXIST|ResourceNotFound/i.test(String(error && error.message || ""))) throw error;
  }
}

async function printOrder(event = {}) {
  const orderId = String(event.orderId || "").trim();
  const redemptionId = String(event.redemptionId || "").trim();
  const drinkRequestId = String(event.drinkRequestId || "").trim();
  const mvpRedemptionId = String(event.mvpRedemptionId || "").trim();
  const memberBenefitClaimId = String(event.memberBenefitClaimId || "").trim();
  if (!orderId && !redemptionId && !drinkRequestId && !mvpRedemptionId && !memberBenefitClaimId) return { ok: false, error: "订单号不能为空" };
  if (drinkRequestId) {
    const found = await db.collection("point_ledger").where({ id: drinkRequestId }).limit(1).get();
    const request = found.data && found.data[0];
    if (!request) return { ok: false, error: "酒量值记录不存在" };
    return sendPrint(request, `drink_${drinkRequestId}`, formatDrinkContent);
  }
  if (redemptionId) {
    let found = await db.collection("voucher_redemptions").where({ id: redemptionId }).limit(1).get();
    let redemption = found.data && found.data[0];
    let redemptionType = "酒券核销";
    if (!redemption) {
      found = await db.collection("snack_gift_redemptions").where({ id: redemptionId }).limit(1).get().catch(() => ({ data: [] }));
      redemption = found.data && found.data[0];
      redemptionType = "小吃券兑换";
    }
    if (!redemption) return { ok: false, error: "核销记录不存在" };
    if (["失败", "已失败", "取消", "已取消"].includes(String(redemption.status || ""))) return { ok: false, skipped: true, error: "核销记录未成功，不打印" };
    const items = redemption.items || [{ name: redemption.productName || "兑换商品", price: Number(redemption.productPrice || 0), count: Number(redemption.quantity || 1) }];
    const total = Number(redemption.productPrice || items.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.quantity || item.count || 1), 0));
    const usage = redemptionType === "酒券核销" ? ` ${Number(redemption.usedVoucherCount ?? Number(redemption.costUnits || 0) / 2)}张` : "";
    const order = { id: redemption.id, status: "已支付", total, paymentMethod: `${redemptionType}${usage}`, userName: redemption.userName || "到店顾客", phone: redemption.phone || "", phoneLast4: redemption.phoneLast4 || "", tableName: redemption.tableName || "", createdAt: redemption.createdAt, pickupNo: "核销", items: items.map((item) => ({ ...item, name: item.name || item.productName, count: item.count || item.quantity || 1 })) };
    const lock = await claimPrintJob(redemptionId, "redeem");
    if (lock.tracking === false) return { ok: false, error: "请先创建print_jobs集合后重试打印", jobId: lock.jobId };
    if (lock.done) return { ok: true, printed: true, replayed: true, jobId: lock.jobId };
    if (lock.busy) return { ok: true, queued: true, message: "打印任务处理中", jobId: lock.jobId };
    const appid = String(process.env.SPYUN_APPID || "").trim();
    const appsecret = String(process.env.SPYUN_APPSECRET || "").trim();
    const sn = String(process.env.SPYUN_PRINTER_SN || "").trim();
    if (!appid || !appsecret || !sn) {
      await updatePrintJob(lock.jobId, { status: "disabled", error: "未配置商鹏云打印环境变量", updatedAt: Date.now() });
      return { ok: false, skipped: true, error: "未配置商鹏云打印环境变量", jobId: lock.jobId };
    }
    try {
      const result = await sendPrint(order, lock.jobId);
      await updatePrintJob(lock.jobId, { status: result.ok ? "printed" : "failed", error: result.error || "", response: result, printedAt: result.ok ? Date.now() : null, updatedAt: Date.now() });
      return { ...result, jobId: lock.jobId };
    } catch (error) {
      await updatePrintJob(lock.jobId, { status: "failed", error: String(error.message || "打印请求失败").slice(0, 200), updatedAt: Date.now() });
      return { ok: false, jobId: lock.jobId, error: error.message || "打印请求失败" };
    }
  }
  if (mvpRedemptionId) {
    let redemption;
    try { redemption = (await db.collection("mvp_redemptions").doc(mvpRedemptionId).get()).data; } catch (_) {}
    if (!redemption) return { ok: false, error: "MVP兑换记录不存在" };
    if (redemption.status !== "completed") return { ok: false, skipped: true, error: "MVP兑换尚未完成，不打印" };
    const lock = await claimPrintJob(mvpRedemptionId, "mvp");
    if (lock.tracking === false) return { ok: false, error: "请先创建print_jobs集合后重试打印，兑换资产不受影响", jobId: lock.jobId };
    if (lock.done) return { ok: true, printed: true, replayed: true, jobId: lock.jobId };
    if (lock.busy) return { ok: true, queued: true, message: "打印任务处理中", jobId: lock.jobId };
    const appid = String(process.env.SPYUN_APPID || "").trim();
    const appsecret = String(process.env.SPYUN_APPSECRET || "").trim();
    const sn = String(process.env.SPYUN_PRINTER_SN || "").trim();
    if (!appid || !appsecret || !sn) {
      await updatePrintJob(lock.jobId, { status: "disabled", error: "未配置商鹏云打印环境变量", updatedAt: Date.now() });
      return { ok: false, skipped: true, error: "未配置商鹏云打印环境变量", jobId: lock.jobId };
    }
    try {
      const result = await sendPrint(redemption, lock.jobId, formatMvpContent);
      await updatePrintJob(lock.jobId, { status: result.ok ? "printed" : "failed", error: result.error || "", response: result, printedAt: result.ok ? Date.now() : null, updatedAt: Date.now() });
      return { ...result, jobId: lock.jobId };
    } catch (error) {
      await updatePrintJob(lock.jobId, { status: "failed", error: String(error.message || "打印请求失败").slice(0, 200), updatedAt: Date.now() });
      return { ok: false, jobId: lock.jobId, error: error.message || "打印请求失败" };
    }
  }
  if (memberBenefitClaimId) {
    if (!/^benefit_[\w-]+$/.test(memberBenefitClaimId)) return { ok: false, error: "中奖记录无效" };
    let claim;
    try {
      const found = await db.collection("member_benefit_claims").where({ id: memberBenefitClaimId }).limit(1).get();
      claim = found.data && found.data[0];
    } catch (_) {}
    if (!claim) return { ok: false, error: "中奖记录不存在" };
    if (claim.status !== "issued") return { ok: false, skipped: true, error: "中奖记录尚未发放，不打印" };
    if (claim.prize?.type !== "physical") return { ok: true, skipped: true, message: "非实物奖品无需打印" };
    const lock = await claimPrintJob(memberBenefitClaimId, "benefit");
    if (lock.tracking === false) return { ok: false, error: "请先创建print_jobs集合后重试打印", jobId: lock.jobId };
    if (lock.done) return { ok: true, printed: true, replayed: true, jobId: lock.jobId };
    if (lock.busy) return { ok: true, queued: true, message: "打印任务处理中", jobId: lock.jobId };
    const appid = String(process.env.SPYUN_APPID || "").trim();
    const appsecret = String(process.env.SPYUN_APPSECRET || "").trim();
    const sn = String(process.env.SPYUN_PRINTER_SN || "").trim();
    if (!appid || !appsecret || !sn) {
      await updatePrintJob(lock.jobId, { status: "disabled", error: "未配置商鹏云打印环境变量", updatedAt: Date.now() });
      return { ok: false, skipped: true, error: "未配置商鹏云打印环境变量", jobId: lock.jobId };
    }
    try {
      const result = await sendPrint(claim, lock.jobId, formatBenefitContent);
      await updatePrintJob(lock.jobId, { status: result.ok ? "printed" : "failed", error: result.error || "", response: result, printedAt: result.ok ? Date.now() : null, updatedAt: Date.now() });
      return { ...result, jobId: lock.jobId };
    } catch (error) {
      await updatePrintJob(lock.jobId, { status: "failed", error: String(error.message || "打印请求失败").slice(0, 200), updatedAt: Date.now() });
      return { ok: false, jobId: lock.jobId, error: error.message || "打印请求失败" };
    }
  }
  // 后台控制台常复制文档 _id，而前端通常传业务订单 id；两者都支持。
  let found = await db.collection("orders").where({ id: orderId }).limit(1).get();
  let order = found.data && found.data[0];
  if (!order) {
    try {
      found = await db.collection("orders").doc(orderId).get();
      order = found.data;
    } catch (_) {}
  }
  if (!order) return { ok: false, error: "订单不存在" };
  if (order.status !== "已支付") return { ok: false, skipped: true, error: "订单尚未支付，不打印" };
  if (!order.phone && order.openid) {
    try {
      const userResult = await db.collection("users").where({ openid: order.openid }).limit(1).get();
      const phone = String(userResult.data?.[0]?.phone || "").replace(/\D/g, "");
      if (phone) { order.phone = phone; order.phoneLast4 = phone.slice(-4); }
    } catch (_) {}
  }
  const lock = await claimPrintJob(orderId);
  if (lock.done) return { ok: true, printed: true, replayed: true };
  if (lock.busy) return { ok: true, queued: true, message: "打印任务处理中" };
  const appid = String(process.env.SPYUN_APPID || "").trim();
  const appsecret = String(process.env.SPYUN_APPSECRET || "").trim();
  const sn = String(process.env.SPYUN_PRINTER_SN || "").trim();
  if (!appid || !appsecret || !sn) { await updatePrintJob(lock.jobId, { status: "disabled", error: "未配置商鹏云打印环境变量", updatedAt: Date.now() }); return { ok: false, skipped: true, error: "未配置商鹏云打印环境变量" }; }
  const params = { appid, timestamp: Math.floor(Date.now() / 1000), sn, content: formatContent(order), times: 1 };
  params.sign = sign(params, appsecret);
  try {
    const result = await requestPrint(params);
    const success = result.statusCode === 200 && Number(result.data.errorcode) === 0;
    await updatePrintJob(lock.jobId, { status: success ? "printed" : "failed", response: result.data, error: success ? "" : String(result.data.errormsg || "商鹏云打印失败").slice(0, 200), printedAt: success ? Date.now() : null, updatedAt: Date.now() });
    return { ok: success, jobId: lock.jobId, error: success ? "" : String(result.data.errormsg || "商鹏云打印失败") };
  } catch (error) { await updatePrintJob(lock.jobId, { status: "failed", error: String(error.message || "打印请求失败").slice(0, 200), updatedAt: Date.now() }); return { ok: false, jobId: lock.jobId, error: error.message || "打印请求失败" }; }
}

exports.main = async (event = {}) => { try { return await printOrder(event); } catch (error) { return { ok: false, error: error.message || "打印失败" }; } };
