// Two lines of the review that claimed more than the review knew.

// How much of the current swing price has to have given back before the headline calls it a pullback.
export const PULLBACK_SHARE = 0.25;

// The share of the swing given back against the bias, or null when it cannot be told.
export function pullbackShare({ direction, frame, price } = {}) {
  const high = Number(frame?.swingHigh);
  const low = Number(frame?.swingLow);
  const current = Number(price);
  if (!(high > low) || !(low > 0) || !(current > 0)) return null;
  if (direction === "bearish") return (current - low) / (high - low);
  if (direction === "bullish") return (high - current) / (high - low);
  return null;
}

// The directional bias headline. It used to read "Bearish after a strong breakdown" for any bearish result,
// even while price was climbing (USDINDEX H1, 27 Nov 2026): nothing about a breakdown had been measured.
// Returns "" for no direction, so the caller keeps its own wording.
export function biasHeadline({ direction, frame, price, shortTermCondition } = {}) {
  if (direction !== "bearish" && direction !== "bullish") return "";
  const word = direction === "bearish" ? "Bearish" : "Bullish";
  const share = pullbackShare({ direction, frame, price });
  if (share !== null && share >= PULLBACK_SHARE) {
    return `${word}, with price pulling back ${direction === "bearish" ? "up" : "down"}`;
  }
  if (shortTermCondition === "consolidation") return `${word} with short-term consolidation`;
  if (share === null && shortTermCondition === "pullback") return `${word} with a short-term pullback`;
  return word;
}

// "Keep marking..." was shown on charts with nothing marked at all.
export function noWeaknessLine({ markedOnChart = false, typedPlan = false, isPreTrade = false } = {}) {
  if (markedOnChart) return "No major weakness found. Keep marking your entry, stop loss and take profit on the chart.";
  if (typedPlan) return "No major weakness found in the plan you typed.";
  return isPreTrade
    ? "No major weakness found. You haven't marked anything yet: mark your entry, stop loss and take profit on the chart, or type them in, to get a check of your own plan."
    : "No major weakness found. Mark your entry, stop loss and take profit on the chart to get feedback on your own trade.";
}
