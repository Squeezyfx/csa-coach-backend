import test from "node:test";
import assert from "node:assert/strict";
import { entrySelectionDirection, alignedMarketState } from "../review-direction.js";

test("the entries' direction is the calendar bias, a deep retracement over it", () => {
  const sharedFramework = { bias: { direction: "bearish" } };
  assert.equal(entrySelectionDirection({ sharedFramework, direction: "bullish" }), "bearish");
  assert.equal(entrySelectionDirection({ sharedFramework, retracement: { direction: "bullish" }, direction: "bearish" }), "bullish");
  assert.equal(entrySelectionDirection({ sharedFramework: { bias: null }, direction: "bullish" }), "range");
  assert.equal(entrySelectionDirection({ direction: "bullish" }), "bullish");
});

test("EURUSD H1 17 Dec 2026: a bullish headline over sell areas becomes bearish with price pulling back up", () => {
  const state = alignedMarketState({ previous: "bullish", direction: "bearish" });
  assert.equal(state.direction, "bearish");
  assert.equal(state.phase, "bullish_recovery_after_bearish_structure");
  assert.equal(state.bearishBreakdown, true);
  assert.equal(state.bullishBreakout, false);
  assert.equal(state.bullishRecoveryAfterBreakdown, true);
  assert.equal(state.bearishPullbackAfterBreakout, false);
});

test("the mirror case, and a range that the entries resolve", () => {
  assert.equal(alignedMarketState({ previous: "bearish", direction: "bullish" }).phase, "bearish_pullback_after_bullish_structure");
  const fromRange = alignedMarketState({ previous: "range", direction: "bullish" });
  assert.equal(fromRange.phase, "bullish_structure");
  assert.equal(fromRange.bearishPullbackAfterBreakout, false);
});

test("nothing changes when they agree or the entries have no direction", () => {
  assert.equal(alignedMarketState({ previous: "bearish", direction: "bearish" }), null);
  assert.equal(alignedMarketState({ previous: "bullish", direction: "range" }), null);
});
