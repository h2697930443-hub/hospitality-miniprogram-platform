const crypto = require("crypto");
const DEFAULT_PRODUCTS = [
  { id: "zippo", name: "AP × Zippo打火机", cost: 8 },
  { id: "drink-30000", name: "30000酒量值", cost: 1, kind: "drink", drinkPoints: 30000 },
  { id: "draw-once", name: "一次抽奖机会", cost: 1, kind: "draw", drawPoints: 1000 },
  { id: "toothbrush", name: "AP × 飞利浦电动牙刷", cost: 7 },
  { id: "pillows", name: "AP × 赛诺记忆棉枕头2个", cost: 6 },
  { id: "popmart", name: "AP × POPMART 3.0挂件", cost: 3 },
  { id: "rabbit", name: "AP × HERBERRY安妮兔公仔", cost: 4 },
  { id: "tshirt", name: "AA all in T恤", cost: 3 },
  { id: "powerbank", name: "AP × 倍思磁吸充电宝", cost: 6 },
  { id: "bag", name: "AP × 帕拉丁多功能包", cost: 5 },
  { id: "meal", name: "AP烤肉酒水套餐（4–6人餐）", cost: 18 },
].map(item => ({ kind: "physical", drinkPoints: 0, image: "", stock: 0, enabled: false, ...item, ...(["drink", "draw"].includes(item.kind) ? { stock: null, enabled: true } : {}) }));
const hash = value => crypto.createHash("sha256").update(value).digest("hex").slice(0, 40);
const accountId = openid => "mvp_" + hash(openid);
const missing = error => /document.*(not exist|not found)|DOCUMENT_NOT_EXIST/i.test(error.message || error.errMsg || "");
async function readDoc(database, collection, id) {
  try { return (await database.collection(collection).doc(id).get()).data || null; }
  catch (error) { if (missing(error)) return null; throw error; }
}
function positiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > 1000000) throw new Error(label + "必须为1到1000000的整数");
  return value;
}
function createMvpService(db) {
  let ready;
  async function ensure() {
    if (!ready) ready = Promise.all(["mvp_accounts", "mvp_ledger", "mvp_catalog", "mvp_redemptions", "member_points_ledger"].map(async name => {
      try { await db.collection(name).limit(1).get(); }
      catch (error) {
        if (!/collection.*(not exist|not found)|COLLECTION_NOT_EXIST|-502005/i.test(error.message || error.errMsg || "")) throw error;
        try { await db.createCollection(name); } catch (createError) { if (!/exist|已存在/i.test(createError.message || createError.errMsg || "")) throw createError; }
      }
    })).catch(error => { ready = null; throw error; });
    await ready;
  }
  async function transact(work) {
    for (let attempt = 0; ; attempt++) {
      try { return await db.runTransaction(work); }
      catch (error) {
        if (attempt >= 2 || !/TransactionBusy|TRANSACTION_BUSY|501001/i.test(error.message || "")) throw error;
        await new Promise(resolve => setTimeout(resolve, 120 * (attempt + 1)));
      }
    }
  }
  function productsOf(config) {
    return DEFAULT_PRODUCTS.map(base => ({ ...base, ...(config?.products || []).find(item => item.id === base.id), kind: base.kind, drinkPoints: base.drinkPoints, ...(base.kind === "draw" ? { cost: 1, drawPoints: 1000 } : {}) }));
  }
  async function balance(openid) {
    await ensure();
    return Number((await readDoc(db, "mvp_accounts", accountId(openid)))?.balance || 0);
  }
  async function mall(openid) {
    await ensure();
    const [config, amount, records, ledger] = await Promise.all([
      readDoc(db, "mvp_catalog", "default"), balance(openid),
      db.collection("mvp_redemptions").where({ openid }).orderBy("createdAt", "desc").limit(50).get(),
      db.collection("mvp_ledger").where({ openid }).orderBy("createdAt", "desc").limit(50).get(),
    ]);
    return { ok: true, openid, balance: amount, products: productsOf(config).filter(item => ["drink-30000", "draw-once"].includes(item.id)), version: Number(config?.version || 0), records: records.data || [], ledger: ledger.data || [] };
  }
  async function adminData() {
    await ensure();
    const [config, accounts, records, ledger] = await Promise.all([readDoc(db, "mvp_catalog", "default"), db.collection("mvp_accounts").limit(1000).get(), db.collection("mvp_redemptions").orderBy("createdAt", "desc").limit(100).get(), db.collection("mvp_ledger").orderBy("createdAt", "desc").limit(100).get()]);
    return { products: productsOf(config), version: Number(config?.version || 0), accounts: accounts.data || [], records: records.data || [], ledger: ledger.data || [] };
  }
  async function adjust(openid, change, requestId, operator, reason = "后台调整MVP值", source = "admin_manual") {
    if (!openid || !/^[\w-]{8,100}$/.test(requestId)) throw new Error("MVP调整请求无效");
    positiveInteger(Math.abs(change), "MVP数量");
    if (!["admin_manual", "lottery"].includes(source)) throw new Error("MVP来源无效");
    if (source === "lottery" && change !== 3) throw new Error("MVP抽奖奖品固定为3 MVP值");
    await ensure();
    const id = "mvp_adjust_" + hash(openid + ":" + requestId);
    return transact(async transaction => {
      const old = await readDoc(transaction, "mvp_ledger", id);
      if (old) {
        if (old.change !== change || old.source !== source) throw new Error("重复请求参数不一致");
        return { ok: true, repeated: true, balance: Number((await readDoc(transaction, "mvp_accounts", accountId(openid)))?.balance || 0) };
      }
      const account = await readDoc(transaction, "mvp_accounts", accountId(openid));
      const next = Number(account?.balance || 0) + change;
      if (!Number.isSafeInteger(next) || next < 0) throw new Error("MVP值余额不足，不能扣成负数");
      const now = Date.now();
      await transaction.collection("mvp_accounts").doc(accountId(openid)).set({ data: { openid, balance: next, updatedAt: now } });
      await transaction.collection("mvp_ledger").doc(id).set({ data: { id, openid, change, source, reason: source === "lottery" ? "抽奖获得3 MVP值" : String(reason).slice(0, 80), ...(source === "lottery" ? { claimId: reason } : {}), operator, createdAt: now } });
      return { ok: true, balance: next };
    });
  }
  // Must be called from the caller's transaction so the claim and MVP ledger
  // are committed together with the lottery charge/claim state.
  async function grantLottery(transaction, openid, claimId, now = Date.now()) {
    if (!openid || !/^[\w-]{8,160}$/.test(String(claimId || ""))) throw new Error("MVP抽奖发放请求无效");
    if (!Number.isSafeInteger(now) || now <= 0) throw new Error("MVP发放时间无效");
    const id = "mvp_lottery_" + hash(openid + ":" + claimId);
    const old = await readDoc(transaction, "mvp_ledger", id);
    const accountIdValue = accountId(openid);
    const account = await readDoc(transaction, "mvp_accounts", accountIdValue);
    const current = Number(account?.balance || 0);
    if (old) {
      if (old.openid !== openid || old.claimId !== String(claimId) || old.change !== 3 || old.source !== "lottery") throw new Error("MVP抽奖发放记录冲突");
      return { ok: true, repeated: true, balance: current, ledgerId: id };
    }
    const next = current + 3;
    if (!Number.isSafeInteger(next)) throw new Error("MVP值余额超出安全范围");
    await transaction.collection("mvp_accounts").doc(accountIdValue).set({ data: { openid, balance: next, updatedAt: now } });
    await transaction.collection("mvp_ledger").doc(id).set({ data: { id, openid, change: 3, source: "lottery", reason: "抽奖获得3 MVP值", claimId: String(claimId), createdAt: now } });
    return { ok: true, balance: next, ledgerId: id };
  }
  async function saveProduct(input, version, operator) {
    const base = DEFAULT_PRODUCTS.find(item => item.id === input?.id);
    if (!base) throw new Error("MVP商品不存在");
    const name = String(input.name || "").trim(), image = String(input.image || "").trim();
    if (!name || name.length > 80) throw new Error("请输入80字以内商品名称");
    positiveInteger(input.cost, "MVP兑换价格");
    if (base.kind === "draw" && input.cost !== 1) throw new Error("一次抽奖机会固定为1 MVP值");
    if (image && (!/^https:\/\//i.test(image) || image.length > 1000)) throw new Error("商品图片需为HTTPS地址");
    if (base.kind === "physical" && (!Number.isSafeInteger(input.stock) || input.stock < 0 || input.stock > 1000000)) throw new Error("库存需为0到1000000的整数");
    await ensure();
    return transact(async transaction => {
      const saved = await readDoc(transaction, "mvp_catalog", "default");
      if (Number(saved?.version || 0) !== Number(version || 0)) throw new Error("库存或商品已变化，请刷新后重试");
      const products = productsOf(saved).map(item => item.id === base.id ? { ...item, name, image, cost: input.cost, stock: base.kind === "physical" ? input.stock : null, enabled: input.enabled === true } : item);
      await transaction.collection("mvp_catalog").doc("default").set({ data: { products, version: Number(saved?.version || 0) + 1, updatedAt: Date.now(), updatedBy: operator } });
      return { ok: true };
    });
  }
  async function redeem(openid, productId, requestId, profile, table = {}, expectedCost) {
    if (!openid || !/^[\w-]{8,100}$/.test(requestId)) throw new Error("兑换请求无效");
    if (!profile?.phone) throw new Error("请先在首页绑定手机号");
    await ensure();
    const id = "mvp_redeem_" + hash(openid + ":" + requestId);
    return transact(async transaction => {
      const old = await readDoc(transaction, "mvp_redemptions", id);
      if (old) {
        if (old.productId !== productId) throw new Error("重复兑换请求商品不一致");
        return { ok: true, repeated: true, redemption: old };
      }
      const config = await readDoc(transaction, "mvp_catalog", "default");
      const product = productsOf(config).find(item => item.id === productId);
      if (!product || !product.enabled) throw new Error("商品已下架，未扣除MVP值");
      if (expectedCost !== undefined && expectedCost !== product.cost) throw new Error("兑换价格已变化，请刷新后重新确认，未扣除MVP值");
      if (product.kind === "physical" && product.stock <= 0) throw new Error("商品缺货，未扣除MVP值");
      const account = await readDoc(transaction, "mvp_accounts", accountId(openid));
      const next = Number(account?.balance || 0) - positiveInteger(product.cost, "兑换价格");
      if (next < 0) throw new Error("MVP值不足");
      const now = Date.now();
      const record = { id, openid, requestId, productId, productName: product.name, cost: product.cost, kind: product.kind, drinkPoints: product.drinkPoints, ...(product.kind === "draw" ? { drawPoints: 1000 } : {}), status: "completed", fulfillment: product.kind === "physical" ? "到店领取" : "已到账", userName: profile.name || "到店顾客", phone: profile.phone, phoneLast4: profile.phone.slice(-4), tableName: table.name || "", createdAt: now, printStatus: "pending" };
      await transaction.collection("mvp_accounts").doc(accountId(openid)).set({ data: { openid, balance: next, updatedAt: now } });
      await transaction.collection("mvp_ledger").doc(id).set({ data: { id, openid, change: -product.cost, source: "mall_redeem", reason: product.name, redemptionId: id, createdAt: now } });
      if (product.kind === "physical") {
        const products = productsOf(config).map(item => item.id === productId ? { ...item, stock: item.stock - 1 } : item);
        await transaction.collection("mvp_catalog").doc("default").set({ data: { products, version: Number(config?.version || 0) + 1, updatedAt: now } });
      } else if (product.kind === "draw") {
        await transaction.collection("member_points_ledger").doc(id).set({ data: { id, openid, userId: openid, type: "gift", points: 1000, status: "已确认", reason: "MVP兑换一次抽奖机会", source: "mvp_redeem", redemptionId: id, createdAt: now, updatedAt: now, confirmedAt: now } });
      } else {
        await transaction.collection("point_ledger").doc(id).set({ data: { id, openid, userId: openid, type: "gift", points: product.drinkPoints, status: "已确认", reason: "MVP商城兑换酒量值", source: "mvp_redeem", redemptionId: id, createdAt: now, updatedAt: now, confirmedAt: now } });
      }
      await transaction.collection("mvp_redemptions").doc(id).set({ data: record });
      return { ok: true, redemption: record, balance: next };
    });
  }
  return { ensure, balance, mall, adminData, adjust, grantLottery, saveProduct, redeem };
}
module.exports = { createMvpService, DEFAULT_PRODUCTS };
