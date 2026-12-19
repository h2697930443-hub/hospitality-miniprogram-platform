// The confirmed draw ranges are fixed for this activity. Changes to display
// names/stock do not change a customer's saved cycle or secret winning draw.
const DEFAULT_PROGRESS_PRIZES = [
  { id: 'wine-1', name: '酒券一张', type: 'wine_voucher', amount: 1, minDraws: 17, maxDraws: 20 },
  { id: 'snack-1', name: '小吃券一张', type: 'snack_gift', amount: 1, minDraws: 25, maxDraws: 30 },
  { id: 'drink-50000', name: '50000酒量值', type: 'drink_points', amount: 50000, minDraws: 20, maxDraws: 30 },
  { id: 'card-press', name: '桌游压牌器', type: 'physical', amount: 1, minDraws: 55, maxDraws: 60, stock: 0 },
  { id: 'snack-pack', name: '零食大礼包', type: 'physical', amount: 1, minDraws: 70, maxDraws: 80, stock: 0 },
  { id: 'mvp-3', name: '3 MVP值', type: 'mvp', amount: 3, minDraws: 92, maxDraws: 100 },
].map(item => ({ enabled: true, image: '', stock: null, ...item }));
function progressConfig(saved) {
  const current = saved?.mode === 'progress' && saved?.schemaVersion === 2;
  return { mode: 'progress', schemaVersion: 2, enabled: current ? saved.enabled !== false : true,
    prizes: DEFAULT_PROGRESS_PRIZES.map(base => {
      const item = current ? saved.prizes?.find(row => row.id === base.id) : null;
      return { ...base, ...(item ? { name: item.name || base.name, image: item.image || '', enabled: item.enabled !== false, stock: item.stock === undefined ? base.stock : item.stock } : {}) };
    }) };
}
module.exports = { DEFAULT_PROGRESS_PRIZES, progressConfig };
