const cloudApi = require("../../utils/cloud-api");

Page({
  data: { records: [], loading: true },
  onShow() { this.loadRecords(); },
  loadRecords() {
    if (!cloudApi.isReady()) {
      this.setData({ loading: false });
      return wx.showToast({ title: "云服务未连接", icon: "none" });
    }
    this.setData({ loading: true });
    cloudApi.call("myWineStorage").then((result) => {
      this.setData({ records: result.records || [], loading: false });
    }).catch((error) => {
      this.setData({ loading: false });
      wx.showToast({ title: error.message || "存酒加载失败", icon: "none" });
    });
  }
});
