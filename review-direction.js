/**
 * One direction per review.
 *
 * The entries are picked with the shared calendar bias (framework-calendar.js), plus the deep-retracement override.
 * The headline, the Buy/Sell labels, the stop and the targets came from a separate, older read of the cutoff day.
 * When the two disagreed, sell areas were printed as buys (EURUSD H1, 17 Dec 2026: a week that was down, "Buy 1"
 * at a supply area above the price).
 *
 * ONE_DIRECTION=off restores the old behaviour.
 */

/** The direction the entry selector works with (the same rule as rankRawEntryAreas in server.js). */
export function entrySelectionDirection({ sharedFramework = null, retracement = null, direction = "range" } = {}) {
  if (retracement?.direction) return retracement.direction;
  if (sharedFramework) return sharedFramework.bias?.direction || "range";
  return direction;
}

/**
 * The market state to use when the entries follow another direction than the one worked out so far.
 * Null when there is nothing to change.
 */
export function alignedMarketState({ previous = "range", direction = "range" } = {}) {
  if (!["bullish", "bearish"].includes(direction) || direction === previous) return null;
  const bullish = direction === "bullish";
  // The earlier read saw the opposite side: that is the move against the bias, a recovery or a pullback.
  const against = previous === (bullish ? "bearish" : "bullish");
  const phase = !against
    ? `${direction}_structure`
    : bullish
    ? "bearish_pullback_after_bullish_structure"
    : "bullish_recovery_after_bearish_structure";
  return {
    direction,
    phase,
    state: phase,
    bullishBreakout: bullish,
    bearishBreakdown: !bullish,
    extended: false,
    bullishRecoveryAfterBreakdown: against && !bullish,
    bearishPullbackAfterBreakout: against && bullish,
    brokenLevel: null,
    source: "entry_direction_authority",
  };
}
