Component({
  properties: {
    active: {
      type: String,
      value: ""
    }
  },

  methods: {
    go(event) {
      const key = event.currentTarget.dataset.key;
      const map = {
        menu: "/pages/menu/menu",
        orders: "/pages/orders/orders",
        home: "/pages/home/home",
        ranking: "/pages/ranking/ranking",
        profile: "/pages/profile/profile"
      };
      if (key === this.data.active) return;
      if (key === "profile" || key === "home") {
        wx.reLaunch({ url: map[key] });
      } else {
        wx.navigateTo({ url: map[key] });
      }
    }
  }
});
