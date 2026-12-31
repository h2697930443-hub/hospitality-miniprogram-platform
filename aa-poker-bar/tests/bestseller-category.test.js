const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const { isVoucherProduct } = require(path.join(root, 'cloudfunctions/bookingApi/voucher-rules'));

function adminHarness(authorized = true) {
  const rows = new Map();
  const db = {
    collection(name) {
      let filter = {}, size = Infinity;
      const query = {
        limit(value) { size = value; return query; },
        where(value) { filter = value; return query; },
        async get() {
          return {
            data: name === 'admins' && authorized
              ? [{ enabled: true }]
              : [...rows.entries()]
                .filter(([key, row]) => key.startsWith(`${name}/`) && Object.entries(filter).every(([field, value]) => row[field] === value))
                .slice(0, size)
                .map(([key, row]) => ({ _id: key.split('/')[1], ...row }))
          };
        }
      };
      return {
        ...query,
        async add({ data }) { const id = data.id || `${name}_${rows.size + 1}`; rows.set(`${name}/${id}`, data); return { _id: id }; },
        doc(id) {
          return {
            async get() { if (!rows.has(`${name}/${id}`)) throw new Error('document does not exist'); return { data: { _id: id, ...rows.get(`${name}/${id}`) } }; },
            async set({ data }) { rows.set(`${name}/${id}`, { _id: id, ...data }); },
            async update({ data }) { rows.set(`${name}/${id}`, { _id: id, ...rows.get(`${name}/${id}`), ...data }); },
          };
        }
      };
    },
    async runTransaction(work) {
      const transaction = {
        ...db,
        collection(name) {
          const collection = db.collection(name);
          return { ...collection, where() { throw new Error('transactions do not support where'); } };
        }
      };
      return work(transaction);
    },
  };
  const context = {
    exports: {},
    require: name => name === 'wx-server-sdk'
      ? { init() {}, database: () => db, getWXContext: () => ({ OPENID: 'admin' }) }
      : name.startsWith('.') ? require(path.join(root, 'cloudfunctions/adminServer', name)) : require(name)
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'cloudfunctions/adminServer/index.js'), 'utf8'), context);
  return { main: context.exports.main, rows };
}

test('一键初始化「畅销」分类：置顶插入畅销、自动继承原商品图价创建10款热卖，且幂等不重复', async () => {
  const h = adminHarness();
  h.rows.set('product_categories/default', {
    id: 'default',
    version: 3,
    categories: [
      { id: '自助3小时畅饮', name: '自助3小时畅饮' },
      { id: '机打啤酒', name: '机打啤酒' },
      { id: '机打鸡尾酒', name: '机打鸡尾酒' },
      { id: '深夜解酒泡面', name: '深夜解酒泡面' },
      { id: '小吃', name: '小吃' }
    ]
  });
  h.rows.set('goods/mt-002', { id: 'mt-002', name: '自助三小时畅饮', category: '自助3小时畅饮', price: 129, unit: '份', image: 'cloud://live/mt002.jpg', enabled: true });
  h.rows.set('goods/mt-031', { id: 'mt-031', name: '2号 百香果小麦', category: '机打啤酒', price: 39, unit: '杯', image: '', enabled: true });

  const first = await h.main({ action: 'initBestsellerCategory' });
  assert.equal(first.ok, true);
  assert.equal(first.categoryAdded, true);
  assert.equal(first.createdCount, 10);
  assert.equal(first.skippedCount, 0);

  const savedCat = h.rows.get('product_categories/default');
  assert.equal(savedCat.categories[0].id, '畅销');
  assert.equal(savedCat.categories[0].name, '畅销');
  assert.equal(savedCat.version, 4);

  const bestDrink = h.rows.get('goods/best-mt-002');
  assert.equal(bestDrink.category, '畅销');
  assert.equal(bestDrink.price, 129);
  assert.equal(bestDrink.image, 'cloud://live/mt002.jpg');
  assert.equal(bestDrink.sourceProductId, 'mt-002');

  const second = await h.main({ action: 'initBestsellerCategory' });
  assert.equal(second.ok, true);
  assert.equal(second.categoryAdded, false);
  assert.equal(second.createdCount, 0);
  assert.equal(second.skippedCount, 10);
});

test('老板可对「畅销」分类及其中商品进行增、删、改、排序，改价不丢失原图关联', async () => {
  const h = adminHarness();
  h.rows.set('product_categories/default', { id: 'default', version: 0, categories: [{ id: '小吃', name: '小吃' }] });
  await h.main({ action: 'initBestsellerCategory' });

  // 增：老板新增一款畅销商品
  const addRes = await h.main({ action: 'saveProduct', product: { id: 'best-custom-1', name: '老板特调', category: '畅销', price: 58, unit: '杯', enabled: true } });
  assert.equal(addRes.ok, true);

  // 改：模拟网页后台表单修改畅销里啤酒价格（不传 sourceProductId），仍自动保留原图关联
  const beer = h.rows.get('goods/best-mt-031');
  const { sourceProductId: _omit, ...formFields } = beer;
  const editRes = await h.main({ action: 'saveProduct', product: { ...formFields, price: 42 } });
  assert.equal(editRes.ok, true);
  assert.equal(h.rows.get('goods/best-mt-031').price, 42);
  assert.equal(h.rows.get('goods/best-mt-031').sourceProductId, 'mt-031');

  // 删：删除一款畅销商品（归档），不影响原分类
  const delRes = await h.main({ action: 'deleteProduct', id: 'best-custom-1' });
  assert.equal(delRes.ok, true);
  assert.equal(h.rows.get('goods/best-custom-1').enabled, false);
  assert.ok(h.rows.get('goods/best-custom-1').archivedAt);

  // 分类改名：把「畅销」改名为「本店畅销」
  const catDoc = h.rows.get('product_categories/default');
  const renamed = catDoc.categories.map(c => c.id === '畅销' ? { ...c, name: '本店畅销' } : c);
  const renameRes = await h.main({ action: 'saveProductCategories', categories: renamed, version: catDoc.version });
  assert.equal(renameRes.ok, true);
  assert.equal(h.rows.get('product_categories/default').categories[0].name, '本店畅销');
});

test('酒券禁兑漏洞防护：放在「畅销」分类里的129自助三小时畅饮前后端双拦截，其余9款可正常兑券', async () => {
  const categories = [{ id: '畅销', name: '畅销' }, { id: '机打啤酒', name: '机打啤酒' }];
  const drink129 = { id: 'best-mt-002', sourceProductId: 'mt-002', name: '自助三小时畅饮', category: '畅销', price: 129, enabled: true };
  const beer = { id: 'best-mt-031', sourceProductId: 'mt-031', name: '2号 百香果小麦', category: '畅销', price: 39, enabled: true };
  const origBeer = { id: 'mt-031', name: '2号 百香果小麦', category: '机打啤酒', price: 39, enabled: true };

  // 后端规则：129畅饮即使在畅销分类里也严禁酒券兑换
  assert.equal(isVoucherProduct(drink129, categories), false);
  assert.equal(isVoucherProduct(beer, categories), true);

  // 前端酒券模式 + 普通模式图片兜底与搜索去重
  let page;
  const storage = {};
  const products = [drink129, beer, origBeer];
  const store = { getProducts: () => products, replaceProducts() {} };
  const cloudApi = { isReady: () => true, async call() { return { products, categories }; } };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'pages/menu/menu.js'), 'utf8'), {
    Page: value => { page = value; },
    require: name => name.includes('menu-data') ? { categories }
      : name.includes('menu-images') ? { 'mt-031': 'https://img.test/beer31.jpg' }
      : name.includes('admin-store') ? store
      : name.includes('cloud-api') ? cloudApi : {},
    wx: { getStorageSync: key => storage[key], setStorageSync: (key, value) => { storage[key] = value; }, showToast() {} },
  });
  page.setData = (patch, done) => { Object.assign(page.data, patch); if (done) done(); };

  // 普通模式：畅销商品通过 sourceProductId 自动显示原图，搜索同名商品自动去重
  page.loadProducts();
  await new Promise(resolve => setImmediate(resolve));
  const bestBeerCard = page.data.products.find(p => p.id === 'best-mt-031');
  assert.equal(bestBeerCard.image, 'https://img.test/beer31.jpg');
  page.searchProducts({ detail: { value: '百香果' } });
  assert.equal(page.data.filteredProducts.length, 1);

  // 酒券模式：129畅饮被隐藏，百香果小麦正常显示
  page.data.voucherMode = true;
  page.loadProducts();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.data.products.some(p => p.id === 'best-mt-002'), false);
  assert.equal(page.data.products.some(p => p.id === 'best-mt-031'), true);
});
