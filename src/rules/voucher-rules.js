function validateVoucherSelection(items) {
  if (!Array.isArray(items) || !items.length || items.length > 20) throw new Error("请选择可兑换的商品");
  const normalized = items.map((item) => ({ productId: String(item.productId || ""), quantity: Number(item.quantity) }));
  if (normalized.some((item) => !item.productId || !Number.isInteger(item.quantity) || item.quantity < 1)) throw new Error("兑换商品数量无效");
  return normalized;
}

function voucherUnitCost(product) {
  const units = product.voucherCostUnits == null ? (Number(product.price) < 39 ? 1 : 2) : product.voucherCostUnits;
  if (!Number.isSafeInteger(units) || units < 1 || units > 2000) throw new Error("商品酒券用量设置无效");
  return units;
}
// 这三个分类下的商品不可用酒券兑换（按分类 ID 或后台改名后的分类名匹配，保留分类与商品本身）
const VOUCHER_EXCLUDED_CATEGORIES = ["自助3小时畅饮", "呕吐清洁费", "水烟"];
const VOUCHER_EXCLUDED_CATEGORY_PATTERN = /自助\s*[3三]\s*小时|呕吐清洁|SHISHA|水烟/i;
function isVoucherExcludedCategory(categoryId, categoryName = "") {
  const id = String(categoryId || ""), name = String(categoryName || "");
  return VOUCHER_EXCLUDED_CATEGORIES.includes(id) || VOUCHER_EXCLUDED_CATEGORIES.includes(name) || VOUCHER_EXCLUDED_CATEGORY_PATTERN.test(id) || VOUCHER_EXCLUDED_CATEGORY_PATTERN.test(name);
}
function isVoucherProduct(product, categories = []) {
  const categoryName = categories.find(item => item.id === product.category)?.name;
  if (isVoucherExcludedCategory(product.category, categoryName)) return false;
  if (VOUCHER_EXCLUDED_CATEGORY_PATTERN.test(String(product.name || ""))) return false;
  return product.enabled !== false && !product.deleted && !product.archivedAt && product.productType !== "voucher" && product.id !== "wine-voucher-78" && !/酒券/.test(product.name || "") && Number.isFinite(Number(product.price)) && Number(product.price) >= 0;
}
function calculateVoucherCost(products) {
  if (products.some((item) => !Number.isFinite(item.price) || item.price < 0)) throw new Error("商品价格无效");
  const costUnits = products.reduce((sum, item) => sum + voucherUnitCost(item) * Number(item.quantity), 0);
  if (!Number.isSafeInteger(costUnits)) throw new Error("兑换商品数量无效");
  if (costUnits < 2) throw new Error("每次兑换至少使用1张酒券");
  return costUnits;
}

function allocateVoucherUnits(vouchers, costUnits, preferredVoucherId = "") {
  const ordered = [...vouchers].filter((item) => Number(item.totalUnits || 2) > Number(item.usedUnits || 0)).sort((a, b) => Number(b.id === preferredVoucherId) - Number(a.id === preferredVoucherId) || Number(a.createdAt || 0) - Number(b.createdAt || 0));
  let remaining = costUnits;
  const deductions = [];
  for (const voucher of ordered) {
    if (!remaining) break;
    const deductedUnits = Math.min(remaining, Number(voucher.totalUnits || 2) - Number(voucher.usedUnits || 0));
    deductions.push({ voucher, deductedUnits });
    remaining -= deductedUnits;
  }
  if (remaining) throw new Error("可用酒券不足");
  return deductions;
}

module.exports = { validateVoucherSelection, calculateVoucherCost, allocateVoucherUnits, isVoucherProduct, voucherUnitCost, isVoucherExcludedCategory };
