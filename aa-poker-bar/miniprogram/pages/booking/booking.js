const store = require("../../utils/admin-store");
const cloudApi = require("../../utils/cloud-api");

Page({
  data: {
    date: "2026-08-12",
    time: "21:00",
    peopleOptions: ["4", "5", "6", "7", "8", "9", "10"],
    people: "4",
    tables: [],
    tableIndex: 0,
    tableName: "请选择空闲牌桌",
    tableTypes: ["全部桌型"],
    activeType: "全部桌型",
    name: "",
    phone: ""
  },

  onLoad(options) {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    this.setData({ date: today });
    this.prefilledTableId = options && options.tableId ? String(options.tableId) : "";
    this.prefilledSeatIndex = options && options.seatIndex !== undefined ? Number(options.seatIndex) : 0;
  },

  onShow() {
    this.loadTables();
  },

  loadTables() {
    const render = (source) => {
      const reservations = store.getReservations();
      const all = source.filter((item) => {
      if (item.bookable === false || item.status === "occupied" || item.status === "pending") return false;
      const booked = reservations.filter((row) => String(row.tableId) === String(item.id) && !["已取消", "已拒绝"].includes(row.status))
        .reduce((sum, row) => sum + Math.max(1, Number(row.people) || 1), 0);
      return booked < Number(item.seats || item.maxPeople || 10);
      });
      const types = ["全部桌型", ...new Set(all.map((item) => item.type).filter(Boolean))];
      const available = this.data.activeType === "全部桌型" ? all : all.filter((item) => item.type === this.data.activeType);
      const preferredIndex = this.prefilledTableId ? Math.max(0, available.findIndex((item) => item.id === this.prefilledTableId)) : 0;
      this.setData({ tables: available, tableTypes: types, tableIndex: preferredIndex, tableName: available[preferredIndex] ? available[preferredIndex].name : "暂无空闲牌桌" });
    };
    render(store.getTables());
    if (cloudApi.isReady()) cloudApi.call("tables").then((result) => render(result.tables || [])).catch(() => {});
  },

  selectType(event) {
    this.setData({ activeType: event.currentTarget.dataset.type }, () => this.loadTables());
  },

  setDate(event) { this.setData({ date: event.detail.value }); },
  setTime(event) { this.setData({ time: event.detail.value }); },
  setPeople(event) { this.setData({ people: this.data.peopleOptions[event.detail.value] }); },
  setTable(event) {
    const index = Number(event.detail.value);
    const table = this.data.tables[index];
    this.setData({ tableIndex: index, tableName: table ? table.name : "暂无空闲牌桌" });
  },

  submit(event) {
    const values = event.detail.value;
    const table = this.data.tables[this.data.tableIndex];
    if (!values.name || !table) {
      wx.showToast({ title: !values.name ? "请填写预约人姓名" : "暂无空闲牌桌", icon: "none" });
      return;
    }
    const people = Number(this.data.people);
    const minPeople = Number(table.minPeople || 4);
    const maxPeople = Number(table.maxPeople || 10);
    if (people < minPeople || people > maxPeople) {
      wx.showToast({ title: `人数需为${minPeople}-${maxPeople}人`, icon: "none" });
      return;
    }
    const reservationData = {
      name: values.name,
      phone: values.phone,
      date: this.data.date,
      time: this.data.time,
      people: this.data.people,
      tableId: table.id,
      table: table.name,
      seatIndex: this.prefilledTableId ? this.prefilledSeatIndex : undefined
    };
    wx.showLoading({ title: "同步预约" });
    const sync = cloudApi.isReady() ? cloudApi.call("reserve", { reservation: reservationData }) : Promise.resolve({ localOnly: true, reservation: reservationData });
    sync.then((response) => {
      const reservation = response.reservation || store.createReservation(reservationData);
      if (!reservation) throw new Error("牌桌刚刚被占用，请重新选择");
      wx.hideLoading();
      wx.showModal({
        title: "预约已锁定",
        content: "空位已同步到后台；到店后由老板开台。牌桌与酒水分开购买。",
        showCancel: false,
        success: () => wx.navigateTo({ url: "/pages/orders/orders" })
      });
    }).catch((error) => {
      wx.hideLoading();
      this.loadTables();
      wx.showToast({ title: error && error.message ? error.message : "预约失败，请稍后重试", icon: "none" });
    });
  }
});
