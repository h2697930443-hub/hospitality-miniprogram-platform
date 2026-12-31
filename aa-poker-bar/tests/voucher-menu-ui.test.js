const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function loadPage() {
  let page;
  const storage = new Map();
  const calls = [];
  let serverProducts = [];
  let redeemFailures = 1;
  let redeemError = "";
  let ready = true;
  const wx = {
    getStorageSync: key => storage.get(key) || "",
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    getEnterOptionsSync: () => ({}),
    showModal: options => options.success({ confirm: true }),
    showToast: options => calls.push({ type: "toast", ...options }),
    navigateBack: () => calls.push({ type: "back" }),
    showActionSheet: () => {},
    showLoading: () => {}, hideLoading: () => {}, pageScrollTo: () => {}
  };
  const cloudApi = {
    isReady: () => ready,
    call: (action, payload) => {
      calls.push({ action, payload });
      if (action === "products") return Promise.resolve({ products: serverProducts, categories: [{ id: "小吃", name: "小吃" }, { id: "酒券", name: "酒券" }] });
      if (action === "myVouchers") return Promise.resolve({ vouchers: [{ id: "v1", status: "available", remainingUnits: 1 }, { id: "v2", status: "available", remainingUnits: 1 }] });
      if (action === "redeemVoucher" && redeemError) return Promise.reject(new Error(redeemError));
      if (action === "redeemVoucher" && redeemFailures) { redeemFailures -= 1; return Promise.reject(new Error("网络失败")); }
      if (action === "redeemVoucher") return Promise.resolve({ redemption: { usedVoucherCount: 1 } });
      return Promise.resolve({});
    }
  };
  let storeProducts = [];
  const store = { getProducts: () => storeProducts, getCart: () => [], addToCart: () => {}, changeCart: () => {}, getCurrentUser: () => ({}) };
  const menuData = { categories: [{ id: "小吃", name: "小吃" }] };
  const context = {
    wx,
    getApp: () => ({ globalData: {} }),
    Page: definition => { page = definition; },
    require: request => ({
      "../../utils/menu-data": menuData,
      "../../utils/menu-images": {},
      "../../utils/admin-store": store,
      "../../utils/cloud-api": cloudApi,
      "../../utils/wxpay": { createPayment: () => Promise.resolve({}) },
      "../../utils/realtime": { watchCollection: () => null, closeWatchers: () => {} },
      "../../utils/table-config": { parseTableOptions: () => null }
    }[request])
  };
  vm.runInNewContext(fs.readFileSync("pages/menu/menu.js", "utf8"), context, { filename: "pages/menu/menu.js" });
  page.data = JSON.parse(JSON.stringify(page.data));
  page.setData = (values, callback) => { Object.assign(page.data, values); if (callback) callback(); };
  return { page, calls, storage, setProducts: products => { serverProducts = products; storeProducts = products; }, setReady: value => { ready = value; }, setRedeemError: value => { redeemError = value; } };
}

async function run() {
  const { page, calls, storage, setProducts, setReady, setRedeemError } = loadPage();
  page.onLoad({ mode: "voucher", voucherId: "v1" });
  assert.equal(page.data.voucherMode, true);
  const voucherContext = await page.loadVoucherContext();
  assert.equal(voucherContext.voucherUnits, 2);
  assert.equal(voucherContext.voucherId, "v1");
  setProducts([
    { id: "cheap-server", name: "39元饮品", price: 39, category: "小吃", enabled: true },
    { id: "wine-server", name: "酒券商品", price: 78, category: "酒券", enabled: true },
    { id: "archived", name: "已归档", price: 39, category: "小吃", enabled: true, archivedAt: Date.now() }
  ]);
  setReady(false);
  page.loadProducts();
  assert.deepEqual(page.data.products.map(item => item.id), ["cheap-server"]);
  assert.equal(Array.from(page.data.categories, item => item.id).join(","), "小吃");
  setReady(true);
  page.data.products = [
    { id: "cheap", name: "39元饮品", price: 39, category: "小吃" },
    { id: "wine", name: "酒券商品", price: 78, category: "酒券" },
    { id: "normal", name: "普通商品", price: 78, category: "小吃" }
  ];
  page.changeVoucherItem("cheap", 1);
  assert.equal(page.data.voucherCostUnits, 1);
  page.changeVoucherItem("normal", 1);
  assert.equal(page.data.voucherCostUnits, 3);
  assert.equal(page.data.voucherCartCount, 2);
  page.changeVoucherItem("normal", -1);
  page.data.voucherCart = [{ ...page.data.products[0], count: 1 }];
  page.data.voucherCartCount = 1;
  page.data.voucherCostUnits = 1;
  page.submitVoucherExchange();
  assert.equal(calls.at(-1).type, "toast");
  page.data.voucherCart = [{ ...page.data.products[0], count: 1 }, { ...page.data.products[2], count: 1 }];
  page.data.voucherCartCount = 2;
  page.data.voucherCostUnits = 3;
  page.submitVoucherExchange();
  await new Promise(resolve => setImmediate(resolve));
  const firstRequest = calls.find(item => item.action === "redeemVoucher");
  assert.ok(firstRequest);
  assert.equal(firstRequest.payload.items.some(item => item.productId === "wine"), false);
  assert.match(firstRequest.payload.requestId, /^voucher-/);
  assert.equal(storage.get("pending_voucher_redeem_v1").requestId, firstRequest.payload.requestId);
  page.setData({ voucherCart: [], voucherCartCount: 0, voucherCostUnits: 0, pendingVoucherRequestId: "" });
  page.restoreVoucherPending("v1");
  assert.equal(page.data.voucherCartCount, 2);
  assert.equal(page.data.pendingVoucherRequestId, firstRequest.payload.requestId);
  const pendingCount = page.data.voucherCartCount;
  page.changeVoucherItem("cheap", 1);
  assert.equal(page.data.voucherCartCount, pendingCount);
  page.submitVoucherExchange();
  await new Promise(resolve => setImmediate(resolve));
  const requests = calls.filter(item => item.action === "redeemVoucher");
  assert.equal(requests.length, 2);
  assert.equal(requests[1].payload.requestId, firstRequest.payload.requestId);
  assert.equal(storage.has("pending_voucher_redeem_v1"), false);
  page.data.voucherCart = [{ ...page.data.products[0], count: 1 }, { ...page.data.products[2], count: 1 }];
  page.data.voucherCartCount = 2;
  page.data.voucherCostUnits = 3;
  setRedeemError("可用酒券不足");
  page.submitVoucherExchange();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.data.pendingVoucherRequestId, "");
  assert.equal(storage.has("pending_voucher_redeem_v1"), false);
  page.changeVoucherItem("cheap", 1);
  assert.equal(page.data.voucherCart.find(item => item.id === "cheap").count, 2);
  console.log("voucher-menu-ui: ok");
}

run().catch(error => { console.error(error); process.exitCode = 1; });
