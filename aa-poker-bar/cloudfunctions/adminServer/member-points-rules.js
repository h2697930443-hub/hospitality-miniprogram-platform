function getMemberPointsBalance(rows = []) {
  return rows.filter((item) => item.status === "已确认").reduce((sum, item) => {
    const points = Math.abs(Number(item.points || 0));
    return sum + (["draw", "withdraw"].includes(item.type) ? -points : points);
  }, 0);
}

module.exports = { getMemberPointsBalance };
