const DRINK_MINIMUM_SPEND = 78;
const DRINK_POINTS_PER_YUAN = 260;

const qualifiesDrinkMinimum = (spend) => Number(spend || 0) >= DRINK_MINIMUM_SPEND;
const calculateDrinkPoints = (amount) => Math.floor(Math.max(0, Number(amount || 0)) * DRINK_POINTS_PER_YUAN);

module.exports = { DRINK_MINIMUM_SPEND, qualifiesDrinkMinimum, calculateDrinkPoints };
