const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
function adminHarness(authorized = true) {
  const rows = new Map();
  const db = {
    collection(name) {
      let filter = {}, size = Infinity;
      const query = { limit(value) { size = value; return query; }, where(value) { filter = value; return query; }, async get() { return { data: name === 'admins' && authorized ? [{ enabled: true }] : [...rows.entries()].filter(([key, row]) => key.startsWith(`${name}/`) && Object.entries(filter).every(([field, value]) => row[field] === value)).slice(0, size).map(([key, row]) => ({ _id: key.split('/')[1], ...row })) }; } };
      return { ...query, async add({ data }) { const id = data.id || `${name}_${rows.size + 1}`; rows.set(`${name}/${id}`, data); return { _id: id }; }, doc(id) { return {
        async get() { if (!rows.has(`${name}/${id}`)) throw new Error('document does not exist'); return { data: rows.get(`${name}/${id}`) }; },
        async set({ data }) { rows.set(`${name}/${id}`, data); },
        async update({ data }) { rows.set(`${name}/${id}`, { ...rows.get(`${name}/${id}`), ...data }); },
      }; } };
    },
    async runTransaction(work) {
      const transaction = { ...db, collection(name) {
        const collection = db.collection(name);
        return { ...collection, where() { throw new Error('transactions do not support where'); } };
      } };
      return work(transaction);
    },
  };
  const context = { exports: {}, require: name => name === 'wx-server-sdk' ? { init() {}, database: () => db, getWXContext: () => ({ OPENID: 'admin' }) } : name.startsWith('.') ? require(path.join(root, 'cloudfunctions/adminServer', name)) : require(name) };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'cloudfunctions/adminServer/index.js'), 'utf8') + '\ngetCategories = categoryList;', context);
  return { main: context.exports.main, categories: context.getCategories, rows };
}
test('管理员新增、改名、排序分类；稳定编号不改变小吃业务归类', async () => {
  const harness = adminHarness();
  let categories = harness.categories(null, [{ category: '历史分类' }]);
  categories.push({ id: 'category-new', name: '新分类' });
  assert.equal((await harness.main({ action: 'saveProductCategories', categories, version: 0 })).ok, true);
  categories = categories.map(item => item.id === '小吃' ? { ...item, name: '美食区' } : item);
  categories.unshift(categories.pop());
  assert.equal((await harness.main({ action: 'saveProductCategories', categories, version: 1 })).ok, true);
  const saved = harness.rows.get('product_categories/default');
  assert.equal(saved.categories[0].id, 'category-new');
  assert.equal(saved.categories.find(item => item.id === '小吃').name, '美食区');
  assert.equal(saved.version, 2);
});
test('拒绝无权限、重名、空名称、删除及并发旧版本，失败不修改已保存分类', async () => {
  const denied = adminHarness(false);
  assert.match((await denied.main({ action: 'saveProductCategories', categories: [] })).error, /权限/);
  const harness = adminHarness();
  const categories = harness.categories(null);
  await harness.main({ action: 'saveProductCategories', categories, version: 0 });
  for (const [list, version, expected] of [
    [[...categories, { id: 'new', name: categories[0].name }], 1, /重复/],
    [[...categories, { id: 'new', name: ' ' }], 1, /不能为空/],
    [categories.slice(1), 1, /删除/],
    [categories, 0, /刷新/],
  ]) assert.match((await harness.main({ action: 'saveProductCategories', categories: list, version })).error, expected);
  assert.equal(harness.rows.get('product_categories/default').version, 1);
});
test('小程序使用后台顺序与名称，新增分类可筛选，改名仍匹配原商品且支持按新名称搜索', async () => {
  let page; const storage = {};
  const products = [{ id: 'snack', name: '薯条', category: '小吃', enabled: true }, { id: 'new', name: '果汁', category: 'category-new', enabled: true }];
  const categories = [{ id: 'category-new', name: '新分类' }, { id: '小吃', name: '美食区' }];
  const store = { getProducts: () => products, replaceProducts() {} };
  const cloudApi = { isReady: () => true, async call() { return { products, categories }; } };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'pages/menu/menu.js'), 'utf8'), {
    Page: value => { page = value; },
    require: name => name.includes('menu-data') ? { categories: [{ id: '小吃', name: '小吃' }] } : name.includes('admin-store') ? store : name.includes('cloud-api') ? cloudApi : {},
    wx: { getStorageSync: key => storage[key], setStorageSync: (key, value) => { storage[key] = value; }, showToast() {} },
  });
  page.setData = (patch, done) => { Object.assign(page.data, patch); if (done) done(); };
  page.loadProducts();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.data.categories[0].id, 'category-new');
  page.selectCategory({ currentTarget: { dataset: { id: '小吃' } } });
  assert.equal(page.data.activeCategoryName, '美食区');
  assert.equal(page.data.filteredProducts[0].id, 'snack');
  page.selectCategory({ currentTarget: { dataset: { id: 'category-new' } } });
  assert.equal(page.data.filteredProducts[0].id, 'new');
  page.searchProducts({ detail: { value: '美食区' } });
  assert.equal(page.data.filteredProducts[0].id, 'snack');
  assert.equal(storage.dogge_categories_v1[0].id, 'category-new');
});
test('后台有分类管理入口，商品下拉框和列表显示改名后的名称，并转义用户输入', () => {
  const adminPath = '/workspace/狗哥小程序-本地资料备份-20260920/DOGGE_ADMIN/admin.js';
  const source = fs.readFileSync(adminPath, 'utf8');
  assert.match(source, /<h2>分类管理<\/h2>/);
  assert.match(source, /data-add-category/);
  assert.match(source, /data-rename-category/);
  assert.match(source, /data-move-category/);
  assert.match(source, /data-delete-category/);
  const start = source.indexOf('const DEFAULT_CATEGORIES=');
  const end = source.indexOf('function categoryRows');
  const context = { data: { categories: [{ id: '小吃', name: '<美食区>' }], products: [] }, esc: value => String(value).replace(/</g, '&lt;').replace(/>/g, '&gt;') };
  vm.runInNewContext(source.slice(start, end), context);
  assert.equal(context.categoryName('小吃'), '<美食区>');
  assert.match(context.categoryOptions('小吃'), /value="小吃" selected>&lt;美食区&gt;/);
});
test('删除空分类持久生效，不恢复默认分类；禁止绕过删除入口和一次删除多类', async () => {
  const harness = adminHarness();
  const categories = harness.categories(null);
  const withoutHot = categories.filter(item => item.id !== '热销');
  assert.equal((await harness.main({ action: 'saveProductCategories', categories: withoutHot, deleteId: '热销', version: 0 })).ok, true);
  const saved = harness.rows.get('product_categories/default');
  assert.equal(harness.categories(saved).some(item => item.id === '热销'), false);
  assert.match((await harness.main({ action: 'saveProductCategories', categories: withoutHot.filter(item => item.id !== '小吃' && item.id !== '酒券'), deleteId: '小吃', version: 1 })).error, /删除/);
  assert.equal(harness.rows.get('product_categories/default').version, 1);
});
test('已归档商品不会把已删除的空分类重新补回后台分类列表', async () => {
  const harness = adminHarness();
  const categories = harness.categories(null);
  const withoutHot = categories.filter(item => item.id !== '热销');
  assert.equal((await harness.main({ action: 'saveProductCategories', categories: withoutHot, deleteId: '热销', version: 0 })).ok, true);
  const saved = harness.rows.get('product_categories/default');
  const rebuilt = harness.categories(saved, [{ id: 'old', category: '热销', archivedAt: Date.now() }]);
  assert.equal(rebuilt.some(item => item.id === '热销'), false);
});
test('含下架商品的分类也不能删除；旧商品编辑框不能使用已删除分类', async () => {
  const harness = adminHarness();
  const categories = harness.categories(null);
  await harness.main({ action: 'saveProductCategories', categories, version: 0 });
  harness.rows.set('goods/offline', { id: 'offline', name: '下架商品', category: '热销', enabled: false, price: 39 });
  const event = { action: 'saveProductCategories', categories: categories.filter(item => item.id !== '热销'), deleteId: '热销', version: 1 };
  assert.match((await harness.main(event)).error, /含下架商品/);
  harness.rows.delete('goods/offline');
  assert.equal((await harness.main(event)).ok, true);
  const result = await harness.main({ action: 'saveProduct', product: { id: 'new', name: '新商品', category: '热销', price: 39 } });
  assert.match(result.error, /分类已删除/);
  assert.equal(harness.rows.has('goods/new'), false);
});
test('商品保存更新分类版本，旧版本删除请求不能在商品新增后误删分类', async () => {
  const harness = adminHarness();
  const categories = harness.categories(null);
  await harness.main({ action: 'saveProductCategories', categories, version: 0 });
  assert.equal((await harness.main({ action: 'saveProduct', product: { id: 'new', name: '新商品', category: '热销', price: 39 } })).ok, true);
  assert.equal(harness.rows.get('product_categories/default').version, 2);
  assert.match((await harness.main({ action: 'saveProductCategories', categories: categories.filter(item => item.id !== '小吃'), deleteId: '小吃', version: 1 })).error, /刷新/);
  assert.ok(harness.rows.get('product_categories/default').categories.some(item => item.id === '小吃'));
});

test('单商品删除保留历史数据、归档后不可复活，归档商品不再阻塞分类删除', async () => {
  const harness = adminHarness();
  const categories = harness.categories(null);
  await harness.main({ action: 'saveProductCategories', categories, version: 0 });
  await harness.main({ action: 'saveProduct', product: { id: 'old', name: '历史商品', category: '热销', price: 39 } });
  assert.equal((await harness.main({ action: 'deleteProduct', id: 'old' })).ok, true);
  const archived = harness.rows.get('goods/old');
  assert.equal(archived.enabled, false);
  assert.ok(archived.archivedAt);
  assert.match((await harness.main({ action: 'saveProduct', product: { id: 'old', name: '试图复活', category: '热销', price: 1 } })).error, /归档/);
  const withoutHot = categories.filter(item => item.id !== '热销');
  assert.equal((await harness.main({ action: 'saveProductCategories', categories: withoutHot, deleteId: '热销', version: 3 })).ok, true);
  assert.equal(harness.rows.has('goods/old'), true);
});

test('进度抽奖配置固定6个奖品、区间和类型，后台只可改展示和总份数', async () => {
  const harness = adminHarness();
  const badVersion = await harness.main({ action: 'saveBenefitConfig', config: { prizes: [] } });
  assert.match(badVersion.error, /版本/);
  const prizes = [
    { id: 'wine-1', name: '酒券一张', type: 'wine_voucher', amount: 1, minDraws: 17, maxDraws: 20, stock: 10, enabled: true },
    { id: 'snack-1', name: '小吃券一张', type: 'snack_gift', amount: 1, minDraws: 25, maxDraws: 30, stock: null, enabled: true },
    { id: 'drink-50000', name: '50000酒量值', type: 'drink_points', amount: 50000, minDraws: 20, maxDraws: 30, stock: null, enabled: true },
    { id: 'card-press', name: '桌游压牌器', type: 'physical', amount: 1, minDraws: 55, maxDraws: 60, stock: 0, enabled: false },
    { id: 'snack-pack', name: '零食大礼包', type: 'physical', amount: 1, minDraws: 70, maxDraws: 80, stock: 3, enabled: true },
    { id: 'mvp-3', name: '3 MVP值', type: 'mvp', amount: 3, minDraws: 92, maxDraws: 100, stock: null, enabled: true },
  ];
  const good = await harness.main({ action: 'saveBenefitConfig', config: { mode: 'progress', schemaVersion: 2, enabled: true, prizes } });
  assert.equal(good.ok, true);
  assert.equal(good.config.enabled, true);
  assert.equal(good.config.prizes[5].amount, 3);
  assert.equal(good.config.prizes[3].minDraws, 55);
  assert.equal(good.config.prizes[4].stock, 3);
  const unlimited = await harness.main({ action: 'saveBenefitConfig', config: { mode: 'progress', schemaVersion: 2, enabled: true, prizes: prizes.map((item, index) => index === 3 ? { ...item, stock: null } : item) } });
  assert.equal(unlimited.config.prizes[3].stock, null);
  const physicalDefault = await harness.main({ action: 'saveBenefitConfig', config: { mode: 'progress', schemaVersion: 2, enabled: true, prizes: prizes.map((item, index) => index === 3 ? (() => { const { stock, ...rest } = item; return rest; })() : item) } });
  assert.equal(physicalDefault.config.prizes[3].stock, 0);
  const duplicate = await harness.main({ action: 'saveBenefitConfig', config: { mode: 'progress', schemaVersion: 2, enabled: true, prizes: prizes.map((item, index) => index === 5 ? { ...item, id: 'wine-1' } : item) } });
  assert.match(duplicate.error, /无效或重复/);
  const badStock = await harness.main({ action: 'saveBenefitConfig', config: { mode: 'progress', schemaVersion: 2, enabled: true, prizes: prizes.map((item, index) => index === 0 ? { ...item, stock: 1.5 } : item) } });
  assert.match(badStock.error, /整数/);
});

test('商品保存和删除都在事务内重新读取商品，防止旧编辑复活已归档商品', () => {
  const source = fs.readFileSync(path.join(root, 'cloudfunctions/adminServer/index.js'), 'utf8');
  const saveStart = source.indexOf('async function saveProduct(event');
  const deleteStart = source.indexOf('async function deleteProduct');
  const saveBody = source.slice(saveStart, deleteStart);
  const deleteBody = source.slice(deleteStart, source.indexOf('async function searchCustomers'));
  assert.match(saveBody, /runTransaction\(async transaction => \{[\s\S]*transaction\.collection\("goods"\)\.doc\(/);
  assert.match(saveBody, /current\?\.archivedAt/);
  assert.match(deleteBody, /runTransaction\(async transaction => \{[\s\S]*transaction\.collection\("goods"\)\.doc\(/);
  assert.match(deleteBody, /product_categories/);
  assert.doesNotMatch(saveBody, /transaction\.collection\("goods"\)[\s\S]*\.where\(/);
  assert.doesNotMatch(deleteBody, /transaction\.collection\("goods"\)[\s\S]*\.where\(/);
});

test('后台抽奖记录把未中奖状态显示为中文', () => {
  const source = fs.readFileSync('/workspace/狗哥小程序-本地资料备份-20260920/DOGGE_ADMIN/admin.js', 'utf8');
  assert.match(source, /missed:\"未中奖\"/);
  assert.match(source, /最近抽奖记录/);
});

test('后台抽奖积分调整使用共享发奖锁并在事务中写入流水', async () => {
  const harness = adminHarness();
  const result = await harness.main({ action: 'adjustMemberPoints', openid: 'customer', change: 5, reason: '测试赠送' });
  assert.equal(result.ok, true);
  const rows = [...harness.rows.entries()].filter(([key]) => key.startsWith('member_points_ledger/'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0][1].points, 5);
  assert.equal(harness.rows.get('member_benefit_config/issuance_lock').id, 'issuance_lock');
});
