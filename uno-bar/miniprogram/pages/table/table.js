const tableStore = require("../../utils/table-store");
const cloudDb = require("../../utils/cloud-db");

Page({
  data: {
    groups: [],
    expandedType: null,
    statusMap: { available: "空闲", occupied: "使用中", cleaning: "清理中" }
  },

  onLoad(options = {}) {
    const scene = options.scene ? decodeURIComponent(options.scene) : "";
    let tableId = options.tableId || options.table || options.id || "";
    let tableName = options.tableName || options.name || "";
    if (!tableId && scene) {
      const match = scene.match(/(?:tableName|name)=([^&]+)/i) || scene.match(/(?:tableId|table|id|t)=([^&]+)/i);
      if (match && /(?:tableName|name)=/i.test(match[0])) tableName = decodeURIComponent(match[1]);
      else tableId = match ? match[1] : scene;
    }
    if (tableId || tableName) {
      const normalize = value => String(value || "").replace(/\s/g, "");
      const table = tableStore.getAll().find(item => item.id === tableId || normalize(item.name) === normalize(tableName));
      const resolvedName = tableName || (table && table.name) || tableId;
      wx.setStorageSync("uno_table_selection", {
        tableId: tableId || resolvedName,
        tableName: resolvedName,
        tableType: table && table.type
      });
      getApp().globalData.tableSelection = {
        tableId: tableId || resolvedName,
        tableName: resolvedName,
        tableType: table && table.type
      };
      wx.redirectTo({ url: "/pages/menu/menu" });
    }
  },

  onShow() {
    this.loadTables();
  },

  async loadTables() {
    try {
      const remote = await cloudDb.getTables();
      if (Array.isArray(remote) && remote.length) {
        const normalized = remote.map(item => ({
          ...item,
          id: item.id || item._id,
          name: item.name || item.tableName || item.tableNo,
          type: item.type || item.tableType || "bar",
          typeName: item.typeName || item.tableTypeName || item.type || "吧台",
          status: item.status || "available"
        }));
        tableStore.replace(normalized);
      }
    } catch (e) {
      console.warn("[UNO] table status fallback to local data:", e.message);
    }
    this.setData({ groups: tableStore.getGrouped() });
  },

  toggleGroup(e) {
    const type = e.currentTarget.dataset.type;
    this.setData({
      expandedType: this.data.expandedType === type ? null : type
    });
  },

  selectSeat(e) {
    const { id, name, type } = e.currentTarget.dataset;
    wx.showModal({
      title: "确认桌位",
      content: "选择 " + name + "？",
      success: (res) => {
        if (!res.confirm) return;
        wx.setStorageSync("uno_table_selection", { tableId: id, tableName: name, tableType: type });
        getApp().globalData.tableSelection = { tableId: id, tableName: name, tableType: type };
        wx.navigateTo({ url: "/pages/menu/menu" });
      }
    });
  }
});
