const DEFAULT_RECHARGE_CONFIG = {
  id: "default",
  tiers: [
    { id: "tier-200", amount: 200, bonusBalance: 10, bonusPoints: 20000 },
    { id: "tier-500", amount: 500, bonusBalance: 50, bonusPoints: 60000 },
    { id: "tier-1000", amount: 1000, bonusBalance: 150, bonusPoints: 160000 },
    { id: "tier-3000", amount: 3000, bonusBalance: 600, bonusPoints: 600000 }
  ]
};

function normalizeRechargeConfig(config = {}) {
  const tiers = Array.isArray(config.tiers) ? config.tiers : [];
  return {
    id: "default",
    tiers: DEFAULT_RECHARGE_CONFIG.tiers.map((base) => {
      const input = tiers.find((item) => item.id === base.id) || {};
      const bonusBalance = Number(input.bonusBalance ?? base.bonusBalance);
      const bonusPoints = Number(input.bonusPoints ?? base.bonusPoints);
      if (!Number.isFinite(bonusBalance) || bonusBalance < 0 || bonusBalance > 1000000) throw new Error("充值赠送金额需在 0 到 1000000 元之间");
      if (!Number.isFinite(bonusPoints) || bonusPoints < 0 || bonusPoints > 1000000000) throw new Error("赠送积分需在 0 到 1000000000 分之间");
      return { ...base, bonusBalance: Math.round(bonusBalance * 100) / 100, bonusPoints: Math.floor(bonusPoints) };
    })
  };
}

function findRechargeTier(config, tierId) {
  return normalizeRechargeConfig(config).tiers.find((tier) => tier.id === String(tierId || "")) || null;
}

// 仅用户第一笔充值成功时赠送余额和酒量值；之后的充值只到账本金。
// 已支付（微信）或已确认（商家线下确认）的充值都算“已充值过”。
const RECHARGE_SUCCESS_STATUSES = ["已支付", "已确认"];
async function hasPriorSuccessfulRecharge(db, openid, excludeId = "") {
  for (const status of RECHARGE_SUCCESS_STATUSES) {
    const result = await db.collection("recharge_requests").where({ openid, status }).limit(20).get();
    if ((result.data || []).some((row) => row.id !== excludeId)) return true;
  }
  return false;
}

module.exports = { DEFAULT_RECHARGE_CONFIG, RECHARGE_SUCCESS_STATUSES, normalizeRechargeConfig, findRechargeTier, hasPriorSuccessfulRecharge };
