const cloud = require("wx-server-sdk");
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization"
};

function isHttpEvent(event) {
  return !!(event && (event.httpMethod || event.requestContext || event.headers));
}

function normalizeEvent(event) {
  if (!isHttpEvent(event)) return event || {};
  if (event.httpMethod === "OPTIONS") return { action: "__options" };
  if (typeof event.body === "string" && event.body) {
    try {
      return JSON.parse(event.body);
    } catch (e) {
      return { action: "__bad_request", error: "invalid json body" };
    }
  }
  return event.body && typeof event.body === "object" ? event.body : event || {};
}

function httpResponse(data, statusCode = 200) {
  return {
    statusCode,
    headers: corsHeaders,
    body: JSON.stringify(data)
  };
}

async function findTableByName(tableName) {
  if (!tableName) return null;
  const tables = await db.collection("tables").where({ name: tableName }).limit(1).get();
  return tables.data && tables.data[0] ? tables.data[0] : null;
}

async function findActiveReservationByTable(tableName, excludeId = "") {
  if (!tableName) return null;
  const res = await db.collection("reservations").where({ tableName }).limit(20).get();
  const active = (res.data || []).find(item => {
    const status = item.status || "pending";
    return item._id !== excludeId && !["cancelled", "arrived", "completed"].includes(status);
  });
  return active || null;
}

function tableBusyError(table) {
  if (!table) return "";
  if (table.status === "occupied") return `${table.name} 已开台，不能重复预约或开台`;
  if (table.status === "reserved") return `${table.name} 已被预约，不能重复预约或开台`;
  return "";
}

async function markTable(table, data) {
  if (!table || !table._id) return;
  await db.collection("tables").doc(table._id).update({
    data: Object.assign({ updateTime: new Date() }, data)
  });
}

function now() {
  return new Date();
}

function currentOpenid() {
  try {
    return cloud.getWXContext().OPENID || "";
  } catch (e) {
    return "";
  }
}

function currentUid(event = {}, context = {}) {
  const auth = context.auth || context.userInfo || event.userInfo || event.auth || {};
  let cloudContext = {};
  try { cloudContext = cloud.getCloudBaseContext ? (cloud.getCloudBaseContext() || {}) : {}; } catch (e) {}
  return String(
    auth.uid || auth.userId || auth.id ||
    cloudContext.TCB_UUID || cloudContext.TCB_CUSTOM_USER_ID ||
    event.clientUid || ""
  );
}

async function requireAdmin(event, context) {
  const uid = currentUid(event, context);
  if (!uid) throw new Error("未找到 CloudBase 身份，请先登录后台账号");
  const result = await db.collection("users").where({ uid, role: "admin", enabled: true }).limit(1).get();
  if (!result.data || !result.data.length) throw new Error("当前账号没有管理权限");
  return result.data[0];
}

async function findMemberByOpenid(openid) {
  if (!openid) return null;
  const res = await db.collection("members").where({ openid }).limit(1).get();
  return res.data && res.data[0] ? res.data[0] : null;
}

const LEVELS = [
  { level: 0, threshold: 0, discount: 10 },
  { level: 1, threshold: 100, discount: 9.8 },
  { level: 2, threshold: 500, discount: 9.5 },
  { level: 3, threshold: 1500, discount: 9.2 },
  { level: 4, threshold: 4000, discount: 8.8 },
  { level: 5, threshold: 10000, discount: 8.5 }
];

function levelFromPoints(points) {
  const value = Number(points) || 0;
  return LEVELS.reduce((level, item) => value >= item.threshold ? item.level : level, 0);
}

function discountFromLevel(level) {
  const found = LEVELS.find(item => item.level === Number(level));
  return found ? found.discount : 10;
}

function nextLevelText(points) {
  const value = Number(points) || 0;
  const next = LEVELS.find(item => item.threshold > value);
  return next ? `距 LEVEL${next.level} 还差 ${next.threshold - value} 酒量值` : "已达到最高等级";
}

function isPendingRechargeStatus(status) {
  return ["pending", "pending_offline_pay", "unpaid", "待处理"].includes(status || "pending");
}

async function applyMemberPricing(data, member) {
  const level = member ? levelFromPoints(member.points) : 0;
  const discount = member ? discountFromLevel(level) : 10;
  const items = [];
  for (const item of (data.items || [])) {
    const requestedPrice = Number(item.originalPrice || item.price) || 0;
    const quantity = Number(item.quantity) || 0;
    let product = null;
    if (item.productId) {
      const productDoc = await db.collection("goods").doc(item.productId).get().catch(() => null);
      product = productDoc && productDoc.data;
    }
    const variantPrice = product && item.variant === "halfDozen"
      ? Number(product.halfDozenPrice) || 0
      : product && item.variant === "dozen"
        ? Number(product.dozenPrice) || 0
        : Number(product && product.price) || requestedPrice;
    const originalPrice = variantPrice || requestedPrice;
    const packageVariant = item.variant === "halfDozen" || item.variant === "dozen";
    const saleEnabled = !!(product && !packageVariant && (!item.variant || item.variant === "single") && product.isFlashSale && Number(product.flashPrice) > 0 && Number(product.flashLimit || 0) > Number(product.flashSold || 0));
    // 半打/一打是商家设置的整包价，不再重复套会员折扣；秒杀只作用于单杯/单瓶。
    const memberPrice = packageVariant ? originalPrice : Math.round(originalPrice * discount * 10) / 100;
    const price = saleEnabled ? Number(product.flashPrice) : memberPrice;
    items.push(Object.assign({}, item, {
      price,
      originalPrice,
      levelDiscount: discount,
      isMemberPrice: !saleEnabled && !!member && discount < 10,
      isFlashSale: saleEnabled,
      finalPrice: Math.round(price * quantity * 100) / 100
    }));
  }
  const totalPrice = Math.round(items.reduce((sum, item) => sum + (Number(item.finalPrice) || 0), 0) * 100) / 100;
  return Object.assign({}, data, {
    isMember: !!member,
    memberId: member ? member._id : "",
    memberName: member ? (member.name || member.nickName || "UNO会员") : "",
    memberLevel: level,
    levelDiscount: discount,
    items,
    totalPrice
  });
}

async function handle(rawEvent, context) {
  const event = normalizeEvent(rawEvent);
  const a = event.action;
  const collection = event.collection;
  if (a === "__options") return httpResponse({ ok: true });
  if (a === "__bad_request") return httpResponse({ error: event.error }, 400);
  try {
    const adminActions = new Set(["list", "dashboard", "confirmRecharge", "adjustMemberBalance", "update", "syncTableOccupancy", "occupyTable", "releaseTable", "updateDoc", "deleteDoc", "consumeWine", "addDoc", "uploadBase64Image"]);
    if (adminActions.has(a)) await requireAdmin(event, context);
    if (a === "collectionList" && !["goods", "tables", "activity_popup"].includes(collection || "orders")) {
      await requireAdmin(event, context);
    }
    if (a === "list") return (await db.collection("orders").orderBy("createTime","desc").limit(50).get()).data;
    if (a === "collectionList") {
      let cmd = db.collection(collection || "orders");
      if (event.query) cmd = cmd.where(event.query);
      if (event.orderBy) cmd = cmd.orderBy(event.orderBy.field, event.orderBy.dir || "desc");
      return (await cmd.limit(event.limit || 100).get()).data;
    }
    if (a === "myOrders" || a === "myReservations") {
      const openid = currentOpenid();
      if (!openid) return [];
      const collectionName = a === "myOrders" ? "orders" : "reservations";
      const result = await db.collection(collectionName)
        .where({ openid })
        .limit(100)
        .get();
      return (result.data || []).sort((left, right) =>
        new Date(right.createTime || 0).getTime() - new Date(left.createTime || 0).getTime()
      );
    }
    if (a === "dashboard") {
      const [o,t] = await Promise.all([db.collection("orders").limit(100).get(), db.collection("tables").limit(100).get()]);
      return { total:o.data.length, pending:o.data.filter(x=>x.orderStatus==="pending").length, making:o.data.filter(x=>x.orderStatus==="making").length, occupied:t.data.filter(x=>x.status==="occupied").length, totalTables:t.data.length };
    }
    if (a === "getCurrentMember") {
      const openid = currentOpenid();
      if (!openid) return { ok: true, isMember: false, member: null };
      const member = await findMemberByOpenid(openid);
      if (member) {
        const level = levelFromPoints(member.points);
        member.level = level;
        member.discount = discountFromLevel(level);
        member.nextLevelText = nextLevelText(member.points);
      }
      return { ok: true, openid, isMember: !!member, member };
    }
    if (a === "createOrUpdateCurrentMember") {
      const openid = currentOpenid();
      if (!openid) return { error: "无法获取微信用户身份，请在小程序内操作" };
      const data = event.data || {};
      const member = await findMemberByOpenid(openid);
      const base = {
        openid,
        name: data.name || data.nickName || "UNO会员",
        nickName: data.nickName || data.name || "UNO会员",
        phone: data.phone || "",
        // 客户端不能自填酒量值，酒量值只允许在订单完成时累计。
        points: 0,
        balance: Number(data.balance) || 0,
        updateTime: now()
      };
      base.level = levelFromPoints(base.points);
      base.discount = discountFromLevel(base.level);
      base.nextLevelText = nextLevelText(base.points);
      if (member) {
        const points = Number(member.points) || 0;
        const level = levelFromPoints(points);
        const nextMember = Object.assign({}, member, {
          name: base.name,
          nickName: base.nickName,
          phone: base.phone || member.phone || "",
          level,
          discount: discountFromLevel(level),
          nextLevelText: nextLevelText(points)
        });
        await db.collection("members").doc(member._id).update({
          data: {
            name: nextMember.name,
            nickName: nextMember.nickName,
            phone: nextMember.phone,
            level: nextMember.level,
            discount: nextMember.discount,
            nextLevelText: nextMember.nextLevelText,
            updateTime: base.updateTime
          }
        });
        return { ok: true, id: member._id, member: nextMember };
      }
      const res = await db.collection("members").add({ data: Object.assign({}, base, { createTime: now() }) });
      return { ok: true, id: res._id, member: Object.assign({}, base, { _id: res._id }) };
    }
    if (a === "rechargeCurrentMember") {
      const openid = currentOpenid();
      if (!openid) return { error: "无法获取微信用户身份，请在小程序内操作" };
      const member = await findMemberByOpenid(openid);
      if (!member) return { error: "请先成为会员" };
      const amount = Number(event.amount) || 0;
      const gift = Number(event.gift) || 0;
      if (amount <= 0) return { error: "充值金额不正确" };
      const points = Number(member.points) || 0;
      const res = await db.collection("recharges").add({
        data: {
          openid,
          memberId: member._id,
          memberName: member.name || member.nickName || "UNO会员",
          amount,
          gift,
          total: amount + gift,
          status: "pending",
          createTime: now()
        }
      });
      return { ok: true, pending: true, id: res._id, member };
    }
    if (a === "confirmRecharge") {
      const rechargeDoc = await db.collection("recharges").doc(event.id).get().catch(() => null);
      const recharge = rechargeDoc && rechargeDoc.data;
      if (!recharge) return { error: "充值记录不存在" };
      if (!isPendingRechargeStatus(recharge.status)) return { ok: true, alreadyHandled: true };
      const memberId = recharge.memberId;
      const memberDoc = memberId ? await db.collection("members").doc(memberId).get().catch(() => null) : null;
      const member = memberDoc && memberDoc.data;
      if (!member) return { error: "会员账户不存在，无法确认充值" };
      const balance = Math.round(((Number(member.balance) || 0) + (Number(recharge.amount) || 0) + (Number(recharge.gift) || 0)) * 100) / 100;
      await db.collection("members").doc(member._id).update({ data: { balance, updateTime: now() } });
      await db.collection("recharges").doc(event.id).update({ data: { status: "completed", confirmedTime: now(), updateTime: now() } });
      return { ok: true, balance };
    }
    if (a === "adjustMemberBalance") {
      const memberDoc = await db.collection("members").doc(event.id).get().catch(() => null);
      const member = memberDoc && memberDoc.data;
      if (!member) return { error: "会员账户不存在" };
      const amount = Number(event.amount);
      if (!Number.isFinite(amount) || amount === 0) return { error: "余额变动金额不正确" };
      const before = Math.round((Number(member.balance) || 0) * 100) / 100;
      const after = Math.round((before + amount) * 100) / 100;
      if (after < 0) return { error: "扣减金额不能超过当前余额" };
      const changeTime = now();
      const log = {
        memberId: member._id,
        memberName: member.name || member.nickName || "UNO会员",
        amount: Math.round(amount * 100) / 100,
        before,
        after,
        type: amount > 0 ? "credit" : "debit",
        reason: event.reason || (amount > 0 ? "后台增加余额" : "后台扣减余额"),
        createTime: changeTime
      };
      // Keep the balance operation independent from the optional audit table.
      // Older environments may not have member_balance_logs and must still
      // accept balance changes.
      await db.collection("members").doc(member._id).update({ data: { balance: after, updateTime: changeTime } });
      // Record history only when the optional collection is already present.
      // A missing collection must never roll back or fail the balance change.
      try {
        await db.collection("member_balance_logs").add({ data: log });
      } catch (e) {
        // The balance update above is the source of truth.
      }
      return { ok: true, before, after, log };
    }
    if (a === "update") {
      const orderDoc = await db.collection("orders").doc(event.id).get().catch(() => null);
      const order = orderDoc && orderDoc.data;
      if (event.status === "completed" && order && order.useBalance && order.isMember && !order.balanceDeducted) {
        const memberDoc = order.memberId ? await db.collection("members").doc(order.memberId).get().catch(() => null) : null;
        const member = memberDoc && memberDoc.data;
        const amount = Math.round(Number(order.totalPrice || order.total || 0) * 100) / 100;
        if (!member) return { error: "会员余额账户不存在，无法完成订单" };
        if ((Number(member.balance) || 0) < amount) return { error: "会员余额不足，无法完成订单" };
      }
      await db.collection("orders").doc(event.id).update({ data: { orderStatus: event.status, paymentStatus: event.status==="completed"?"paid":"unpaid" } });
      if (event.status === "completed" && order && order.isMember && !order.pointsGranted) {
        const memberId = order.memberId;
        let member = null;
        if (memberId) {
          const memberDoc = await db.collection("members").doc(memberId).get().catch(() => null);
          member = memberDoc && memberDoc.data;
        }
        if (!member && order.openid) member = await findMemberByOpenid(order.openid);
        if (member && member._id) {
          const addPoints = Math.floor(Number(order.totalPrice || order.total || 0) || 0);
          const points = (Number(member.points) || 0) + addPoints;
          const level = levelFromPoints(points);
          await db.collection("members").doc(member._id).update({
            data: { points, level, discount: discountFromLevel(level), nextLevelText: nextLevelText(points), updateTime: now() }
          });
          await db.collection("orders").doc(event.id).update({ data: { pointsGranted: true, grantedPoints: addPoints } });
        }
      }
      if (event.status === "completed" && order && order.useBalance && order.isMember && !order.balanceDeducted) {
        const memberDoc = order.memberId ? await db.collection("members").doc(order.memberId).get().catch(() => null) : null;
        const member = memberDoc && memberDoc.data;
        const amount = Math.round(Number(order.totalPrice || order.total || 0) * 100) / 100;
        if (!member) return { error: "会员余额账户不存在，无法完成订单" };
        if ((Number(member.balance) || 0) < amount) return { error: "会员余额不足，无法完成订单" };
        const balance = Math.round(((Number(member.balance) || 0) - amount) * 100) / 100;
        await db.collection("members").doc(member._id).update({ data: { balance, updateTime: now() } });
        await db.collection("orders").doc(event.id).update({ data: { balanceDeducted: true, paidBy: "balance" } });
      }
      if (event.status === "completed" && order && !order.flashSoldGranted) {
        for (const item of (order.items || [])) {
          if (!item.isFlashSale || !item.productId) continue;
          const productDoc = await db.collection("goods").doc(item.productId).get().catch(() => null);
          const product = productDoc && productDoc.data;
          if (!product) continue;
          const sold = (Number(product.flashSold) || 0) + (Number(item.quantity) || 0);
          await db.collection("goods").doc(item.productId).update({ data: { flashSold: Math.min(sold, Number(product.flashLimit) || sold), updateTime: now() } });
        }
        await db.collection("orders").doc(event.id).update({ data: { flashSoldGranted: true } });
      }
      if (["accepted", "making"].includes(event.status) && order) {
        const tableName = order.tableName || order.tableNo || order.table || "";
        const table = tableName ? await findTableByName(tableName) : null;
        if (table) {
          await markTable(table, {
            status: "occupied",
            currentOrderId: event.id,
            currentReservationId: "",
            reservedName: "",
            reservedTime: ""
          });
        }
      }
      if (event.status === "completed") {
        const tables = await db.collection("tables").where({ currentOrderId: event.id }).limit(1).get();
        if (tables.data.length) {
          await db.collection("tables").doc(tables.data[0]._id).update({
            data: { status: "available", currentOrderId: "" }
          });
        }
      }
      return { ok: true };
    }
    if (a === "syncTableOccupancy") {
      const orders = await db.collection("orders").limit(100).get();
      const activeOrders = (orders.data || []).filter(order => !["completed", "cancelled"].includes(order.orderStatus || "pending"));
      let updated = 0;
      for (const order of activeOrders) {
        const tableName = order.tableName || order.tableNo || order.table || "";
        if (!tableName) continue;
        const table = await findTableByName(tableName);
        if (!table) continue;
        await markTable(table, {
          status: "occupied",
          currentOrderId: order._id,
          currentReservationId: "",
          reservedName: "",
          reservedTime: ""
        });
        updated += 1;
      }
      return { ok: true, updated };
    }
    if (a === "occupyTable") {
      const table = await findTableByName(event.tableName);
      const busy = tableBusyError(table);
      if (busy && table.currentOrderId !== event.orderId) return { error: busy };
      if (table) {
        await markTable(table, { status: "occupied", currentOrderId: event.orderId || "" });
      }
      return { ok: true };
    }
    if (a === "releaseTable") {
      const tables = await db.collection("tables").where({ currentOrderId: event.orderId }).limit(1).get();
      if (tables.data.length) {
        await db.collection("tables").doc(tables.data[0]._id).update({
          data: { status: "available", currentOrderId: "" }
        });
      }
      return { ok: true };
    }
    if (a === "createOrder") {
      const data = event.data || {};
      const openid = currentOpenid();
      if (openid && !data.openid) data.openid = openid;
      const member = openid ? await findMemberByOpenid(openid) : null;
      // 会员名称以服务端当前会员记录为准，避免客户端缓存旧名称。
      if (member) {
        data.memberId = member._id;
        data.memberName = member.name || member.nickName || "UNO会员";
        data.isMember = true;
      }
      const pricedData = await applyMemberPricing(data, member);
      const table = data.tableName ? await findTableByName(data.tableName) : null;
      const busy = tableBusyError(table);
      if (busy && table.currentOrderId !== data.clientOrderId && table.currentOrderId !== data._id) return { error: busy };
      const res = await db.collection("orders").add({ data: pricedData });
      if (table) {
        await markTable(table, { status: "occupied", currentOrderId: res._id });
      }
      return { ok: true, id: res._id, _id: res._id };
    }
    if (a === "createReservation") {
      const data = event.data || {};
      const openid = currentOpenid();
      if (openid && !data.openid) data.openid = openid;
      if (!data.name && !data.contactName) return { error: "请填写预约人姓名" };
      const table = data.tableName ? await findTableByName(data.tableName) : null;
      const busy = tableBusyError(table);
      if (busy) return { error: busy };
      const activeReservation = await findActiveReservationByTable(data.tableName);
      if (activeReservation) return { error: `${data.tableName} 已被预约，不能重复预约` };
      const res = await db.collection("reservations").add({ data });
      if (table) {
        await markTable(table, {
          status: "reserved",
          currentReservationId: res._id,
          currentOrderId: "",
          reservedName: data.name || data.contactName || "",
          reservedTime: [data.date, data.time].filter(Boolean).join(" ")
        });
      }
      return { ok: true, id: res._id, _id: res._id };
    }
    if (a === "updateDoc") {
      await db.collection(collection).doc(event.id).update({ data: event.data || {} });
      if (collection === "reservations") {
        const reservation = await db.collection("reservations").doc(event.id).get().catch(() => null);
        const item = reservation && reservation.data;
        const status = (event.data || {}).status;
        if (item && item.tableName && status) {
          const table = await findTableByName(item.tableName);
          if (table && table.currentReservationId === event.id) {
            if (status === "arrived") await markTable(table, { status: "occupied", currentOrderId: event.id });
            if (status === "cancelled") await markTable(table, { status: "available", currentOrderId: "", currentReservationId: "", reservedName: "", reservedTime: "" });
            if (status === "confirmed") await markTable(table, { status: "reserved", currentReservationId: event.id });
          }
        }
      }
      return { ok: true };
    }
    if (a === "deleteDoc") {
      await db.collection(collection).doc(event.id).remove();
      return { ok: true };
    }
    if (a === "consumeWine") {
      const record = await db.collection("wine_storage").doc(event.id).get();
      const item = record && record.data;
      if (!item) return { error: "存酒记录不存在" };
      const amount = Math.max(1, Number(event.quantity) || 1);
      const current = Number(item.left ?? item.quantity ?? 0) || 0;
      if (current < amount) return { error: "取酒数量超过剩余数量" };
      if (current === amount) {
        await db.collection("wine_storage").doc(event.id).remove();
        return { ok: true, removed: true };
      }
      const left = current - amount;
      await db.collection("wine_storage").doc(event.id).update({ data: { left, quantity: left, status: "stored", updateTime: now() } });
      return { ok: true, left };
    }
    if (a === "addDoc") {
      if (collection === "orders") {
        const data = event.data || {};
        const table = data.tableName ? await findTableByName(data.tableName) : null;
        const busy = tableBusyError(table);
        if (busy && data.source === "admin-open-table") return { error: busy };
        const res = await db.collection(collection).add({ data });
        if (table && (data.source === "admin-open-table" || data.source === "admin-add-wine")) {
          await markTable(table, { status: "occupied", currentOrderId: res._id });
        }
        return { ok: true, id: res._id, _id: res._id };
      }
      if (collection === "reservations") {
        const data = event.data || {};
        if (!data.name && !data.contactName) return { error: "请填写预约人姓名" };
        const table = data.tableName ? await findTableByName(data.tableName) : null;
        const busy = tableBusyError(table);
        if (busy) return { error: busy };
        const activeReservation = await findActiveReservationByTable(data.tableName);
        if (activeReservation) return { error: `${data.tableName} 已被预约，不能重复预约` };
        const res = await db.collection(collection).add({ data });
        if (table) {
          await markTable(table, {
            status: "reserved",
            currentReservationId: res._id,
            currentOrderId: "",
            reservedName: data.name || data.contactName || "",
            reservedTime: [data.date, data.time].filter(Boolean).join(" ")
          });
        }
        return { ok: true, id: res._id, _id: res._id };
      }
      const res = await db.collection(collection).add({ data: event.data || {} });
      return { ok: true, id: res._id };
    }
    if (a === "uploadBase64Image") {
      if (!event.cloudPath || !event.base64) return { error: "missing upload data" };
      const buffer = Buffer.from(event.base64, "base64");
      const upload = await cloud.uploadFile({
        cloudPath: event.cloudPath,
        fileContent: buffer
      });
      let url = upload.fileID;
      try {
        const temp = await cloud.getTempFileURL({ fileList: [upload.fileID] });
        url = temp.fileList && temp.fileList[0] && temp.fileList[0].tempFileURL || upload.fileID;
      } catch (e) {}
      return { ok: true, fileID: upload.fileID, url };
    }
    return { error: "unknown action" };
  } catch(e) { return { error: e.message }; }
}

exports.main = async (event, context) => {
  const result = await handle(event, context);
  return isHttpEvent(event) ? httpResponse(result) : result;
};
