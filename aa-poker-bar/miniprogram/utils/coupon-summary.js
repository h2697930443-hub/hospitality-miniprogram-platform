function available(item, now) {
  return item && item.status === "available" && (!item.expiresAt || Number(item.expiresAt) > now);
}

function quantity(item) {
  return Math.max(0, Number(item.quantity == null ? 1 : item.quantity) || 0);
}

function buildCouponSummary({ vouchers = [], snackGifts = [] } = {}, now = Date.now()) {
  // Legacy vouchers without unit fields are a full unused voucher (2 units).
  // Keep partial vouchers visible as 0.5 so their existing balance is never
  // rounded up or lost in the UI.
  const wineVouchers = vouchers.filter((item) => available(item, now)).map((item) => {
    const totalUnits = Number(item.totalUnits == null ? 2 : item.totalUnits) || 2;
    const usedUnits = Number(item.usedUnits || 0);
    const remainingUnits = Math.max(0, Number(item.remainingUnits == null ? totalUnits - usedUnits : item.remainingUnits) || 0);
    return { ...item, totalUnits, usedUnits, remainingUnits, remainingVoucherCount: remainingUnits / 2 };
  }).filter((item) => item.remainingUnits > 0);
  const snacks = snackGifts.filter((item) => available(item, now) && quantity(item) > 0);
  const wineCount = wineVouchers.reduce((sum, item) => sum + item.remainingVoucherCount, 0);
  const snackCount = snacks.reduce((sum, item) => sum + quantity(item), 0);
  return {
    wineVouchers,
    snackGifts: snacks,
    counts: { wine: Number(wineCount.toFixed(2)), snack: snackCount },
    tabs: [
      { id: "wine", name: "酒券", count: Number(wineCount.toFixed(2)) },
      { id: "snack", name: "小吃券", count: snackCount }
    ]
  };
}

module.exports = { buildCouponSummary };
