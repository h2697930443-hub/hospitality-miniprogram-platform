const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
function cloudHarness() {
  let rows = new Map(), tail = Promise.resolve(), sequence = 0;
  const state = { openid: 'customer', failWrite: '', printFailure: false, prints: [] };
  const matches = (row, filter) => Object.entries(filter).every(([key, expected]) => { const value = key.split('.').reduce((item, part) => item?.[part], row); return expected?.$in ? expected.$in.includes(value) : value === expected; });
  function database(getRows, transaction = false) {
    return { collection(name) {
      let filter = {}, max = Infinity, sort = null, offset = 0;
      const selected = () => [...getRows().entries()].filter(([key, data]) => key.startsWith(name + '/') && matches({ _id: key.split('/')[1], ...data }, filter));
      const query = {
        where(value) { filter = value; return query; }, skip(value) { offset = value; return query; }, limit(value) { max = value; return query; }, orderBy(field, direction) { sort = [field, direction]; return query; },
async get() { let data = selected().map(([key, data]) => ({ _id: key.split('/')[1], ...structuredClone(data) })); if (sort) data.sort((a, b) => (Number(a[sort[0]]) - Number(b[sort[0]])) * (sort[1] === 'desc' ? -1 : 1)); return { data: data.slice(offset, offset + max) }; },
        async update({ data }) { const list = selected(); for (const [key, row] of list) getRows().set(key, { ...row, ...structuredClone(data) }); return { stats: { updated: list.length } }; },
      };
      return { ...(transaction ? {} : query),
        async add({ data }) { const id = 'generated-' + ++sequence; getRows().set(name + '/' + id, structuredClone(data)); return { _id: id }; },
        doc(id) { const key = name + '/' + id; return {
          async get() { if (!getRows().has(key)) throw new Error('document does not exist'); return { data: { _id: id, ...structuredClone(getRows().get(key)) } }; },
          async set({ data }) { if (state.failWrite === name) throw new Error('模拟写入失败'); getRows().set(key, structuredClone(data)); },
          async update({ data }) { if (state.failWrite === name) throw new Error('模拟写入失败'); if (!getRows().has(key)) throw new Error('document does not exist'); getRows().set(key, { ...getRows().get(key), ...structuredClone(data) }); },
        }; },
      };
    } };
  }
  const db = database(() => rows);
  db.command = { in: values => ({ $in: values }) };
  db.runTransaction = work => {
    const result = tail.then(async () => { const copy = new Map([...rows].map(([key, row]) => [key, structuredClone(row)])); const result = await work(database(() => copy, true)); rows = copy; return result; });
    tail = result.catch(() => {}); return result;
  };
  const cloud = { init() {}, database: () => db, getWXContext: () => ({ OPENID: state.openid }), async callFunction(options) { state.prints.push(options); return { result: state.printFailure ? { ok: false, error: '打印机离线' } : { ok: true } }; } };
  function api(dir, lotteryEnabled = false) {
    let source = fs.readFileSync(path.join(root, 'cloudfunctions', dir, 'index.js'), 'utf8');
    // Test only: exercise the closed lottery branch without changing its production switch.
    if (lotteryEnabled) source = source.replace('const MEMBER_BENEFIT_DISABLED = true;', 'const MEMBER_BENEFIT_DISABLED = false;');
    const context = { exports: {}, console, setTimeout, require: name => name === 'wx-server-sdk' ? cloud : name.startsWith('.') ? require(path.join(root, 'cloudfunctions', dir, name)) : require(name) };
    vm.runInNewContext(source, context);
    return context.exports.main;
  }
  function page(relative, main, dependencies = {}) {
    let page;
    const storage = new Map(), notifications = [];
    const wx = { getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value), removeStorageSync: key => storage.delete(key), showToast: value => notifications.push(value), showModal: value => notifications.push(value), stopPullDownRefresh() {}, navigateBack() {} };
    const cloudApi = { isReady: () => true, async call(action, data) { const result = await main({ action, ...data }); if (result.ok === false) throw new Error(result.error); return result; } };
    vm.runInNewContext(fs.readFileSync(path.join(root, relative), 'utf8'), { Page: value => page = value, wx, console, setTimeout, clearTimeout, getApp: () => ({ globalData: {} }), require: name => dependencies[name] || (name.includes('cloud-api') ? cloudApi : require(path.resolve(root, path.dirname(relative), name))) });
    page.setData = (values, callback) => { Object.assign(page.data, values); if (callback) callback(); };
    return { page, wx, storage, notifications };
  }
  const seed = (collection, id, data) => rows.set(collection + '/' + id, structuredClone(data));
  seed('users', 'customer', { openid: 'customer', name: '顾客', phone: '13100001234' });
  seed('admins', 'customer', { openid: 'customer', enabled: true });
  return { db, state, seed, rows: () => rows, api, page, records: collection => [...rows.entries()].filter(([key]) => key.startsWith(collection + '/')).map(([, row]) => row) };
}
module.exports = { cloudHarness };
