const store = require("../../utils/store");

const STATUS_TEXT = {
  stored: "已存",
  consumed: "已取完",
  frozen: "冻结"
};

Page({
  data: {
    member: null,
    items: [],
    loading: false
  },

  onShow() {
    this.load();
  },

  async load() {
    this.setData({ loading: true });
    try {
      const res = await store.getCurrentMember();
      const member = res && res.member;
      if (!member) {
        this.setData({ member: null, items: [], loading: false });
        return;
      }
      const items = await store.getMyWineStorage();
      this.setData({
        member,
        items: (items || []).map(item => ({
          ...item,
          displayStatus: STATUS_TEXT[item.status] || item.status || "已存"
        })),
        loading: false
      });
    } catch (e) {
      this.setData({ loading: false });
      wx.showToast({ title: "存酒加载失败", icon: "none" });
    }
  },

  goProfile() {
    wx.reLaunch({ url: "/pages/profile/profile" });
  }
});
