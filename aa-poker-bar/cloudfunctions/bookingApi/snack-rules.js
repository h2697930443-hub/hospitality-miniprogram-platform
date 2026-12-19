function validateSnackGiftRedemption(gift, product) {
  if (!gift || gift.kind !== "snack_gift") throw new Error("这不是小吃券");
  if (gift.status !== "available" || !Number.isInteger(Number(gift.quantity)) || Number(gift.quantity) < 1) throw new Error("小吃券已用完或不可用");
  if (!product || product.enabled === false || product.category !== "小吃" || product.productType === "voucher") throw new Error("小吃券只能兑换当前上架的小吃");
  if (/水烟|hookah|shisha/i.test(`${product.name || ""} ${product.category || ""}`)) throw new Error("该商品不可使用小吃券兑换");
  return { quantity: Number(gift.quantity) - 1, status: Number(gift.quantity) === 1 ? "used" : "available" };
}

module.exports = { validateSnackGiftRedemption };
