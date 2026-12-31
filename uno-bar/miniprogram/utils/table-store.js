/**
 * UNO 桌位状态管理
 * 
 * 当前使用本地 Storage 模拟实时状态。
 * 未来接入微信云开发后，改为 cloud-db 实时监听。
 */
const { tables: defaultTables, tableGroups } = require("../mock/tables");

const STORAGE_KEY = "uno_table_status";

// ============================================================
// 核心操作
// ============================================================

/** 获取全部桌位（优先缓存，首次用默认数据） */
function getAll() {
  const cached = wx.getStorageSync(STORAGE_KEY);
  if (cached && cached.length) return cached;
  wx.setStorageSync(STORAGE_KEY, defaultTables);
  return defaultTables;
}

function save(tables) {
  wx.setStorageSync(STORAGE_KEY, tables);
}

function replace(tables) {
  if (!Array.isArray(tables) || !tables.length) return getAll();
  save(tables);
  return tables;
}

/** 按类型分组，返回 { type, typeName, seats: [...] } */
function getGrouped() {
  const all = getAll();
  return tableGroups.map(group => {
    const seats = all.filter(t => t.type === group.type);
    const available = seats.filter(t => t.status === "available").length;
    return {
      ...group,
      seats,
      total: seats.length,
      available
    };
  });
}

/** 获取可选的桌位列表 */
function getAvailable(type) {
  return getAll().filter(t => t.type === type && t.status === "available");
}

/** 占用桌位 */
function occupy(tableId, orderId) {
  const all = getAll().map(t => {
    if (t.id !== tableId) return t;
    return { ...t, status: "occupied", currentOrderId: orderId };
  });
  save(all);
  return all.find(t => t.id === tableId);
}

/** 释放桌位 */
function release(tableId) {
  const all = getAll().map(t => {
    if (t.id !== tableId) return t;
    return { ...t, status: "available", currentOrderId: null };
  });
  save(all);
}

/** 标记清洁中 */
function markCleaning(tableId) {
  const all = getAll().map(t => {
    if (t.id !== tableId) return t;
    return { ...t, status: "cleaning", currentOrderId: null };
  });
  save(all);
}

/** 根据订单 ID 释放桌位 */
function releaseByOrderId(orderId) {
  const all = getAll().map(t => {
    if (t.currentOrderId !== orderId) return t;
    return { ...t, status: "available", currentOrderId: null };
  });
  save(all);
}

/** 按订单 ID 查找桌位 */
function findByOrderId(orderId) {
  return getAll().find(t => t.currentOrderId === orderId) || null;
}

/** 重置为默认状态（调试用） */
function reset() {
  wx.setStorageSync(STORAGE_KEY, defaultTables);
  return defaultTables;
}

module.exports = {
  getAll,
  replace,
  getGrouped,
  getAvailable,
  occupy,
  release,
  markCleaning,
  releaseByOrderId,
  findByOrderId,
  reset,
  tableGroups
};
