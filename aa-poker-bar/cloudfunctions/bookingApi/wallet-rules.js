function splitApPayment(totalCents, apCents, balanceCents) {
  const total = Math.max(0, Math.floor(Number(totalCents) || 0));
  const ap = Math.min(total, Math.max(0, Math.floor(Number(apCents) || 0)));
  const balance = Math.min(total - ap, Math.max(0, Math.floor(Number(balanceCents) || 0)));
  return { apCents: ap, balanceCents: balance, wechatCents: total - ap - balance };
}

module.exports = { splitApPayment };
