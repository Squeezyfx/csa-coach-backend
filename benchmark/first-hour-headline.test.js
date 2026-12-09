import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { biasHeadline } from "../review-wording.js";
import { newWeekWithoutCompletedDay } from "../framework-calendar.js";

const server = readFileSync(new URL("../server.js", import.meta.url), "utf8").replace(/\r/g, "");
const source = (name) => {
  const start = server.indexOf(`function ${name}(`);
  // the closing brace on its own line; "\n}) {" ends a parameter list, not the function
  return server.slice(start, server.indexOf("\n}\n", start) + 2);
};
const directionDisplay = new Function("biasHeadline", `return (${source("directionDisplay")});`)(biasHeadline);
const getHistoricalCutoffState = new Function(
  "normalizeDateOnlyValue",
  `${source("isSelectedDateBeforeVisibleEnd")}\nreturn (${source("getHistoricalCutoffState")});`,
)((value) => (/^\d{4}-\d{2}-\d{2}/.test(String(value || "")) ? String(value).slice(0, 10) : null));

// EURUSD H1, 9 Dec 2026 00:52 UTC: cut back to 8 Dec, bias bullish, phase check "bearish_breakdown".
const eurusd = (extra = {}) => ({
  direction: "bullish",
  historicalCutoff: { active: true },
  historicalPhase: { phase: "bearish_breakdown" },
  selectorDiagnostics: { fibonacci: { swingHigh: 1.08784, swingLow: 1.08135 } },
  currentPrice: 1.08604,
  ...extra,
});

test("the headline never contradicts the direction the entries follow", () => {
  assert.match(directionDisplay(eurusd()), /^Bullish/);
  assert.match(directionDisplay(eurusd({ historicalPhase: { phase: "bullish_recovery_after_bearish_breakdown" } })), /^Bullish/);
  assert.match(directionDisplay(eurusd({ direction: "bearish", historicalPhase: { phase: "bullish_breakout" } })), /^Bearish/);
  assert.match(directionDisplay(eurusd({ direction: "bearish", historicalPhase: { phase: "bearish_pullback_after_bullish_breakout" } })), /^Bearish/);
  assert.equal(directionDisplay(eurusd({ direction: "range" })), "Range-bound");
});

test("a phrase that agrees with the direction is kept for an earlier date", () => {
  assert.equal(directionDisplay(eurusd({ direction: "bearish" })), "Bearish after a strong breakdown");
  assert.equal(directionDisplay(eurusd({ historicalPhase: { phase: "bullish_breakout" } })), "Bullish after a strong breakout");
});

test("a first-hour cut-back is not a review of an earlier date", () => {
  const args = { selectedDate: "2026-12-08", chartDetection: { latestVisibleDate: "2026-12-09" } };
  assert.equal(getHistoricalCutoffState(args).active, true);
  assert.equal(getHistoricalCutoffState({ ...args, firstHourRolledBack: true }).active, false);
});

test("the week notes stay off: on a Tuesday cut back to Monday, Monday has finished", () => {
  // Without the flag in the weekPosition condition this review would be called a new week and lose its entries.
  assert.ok(newWeekWithoutCompletedDay({ timeframe: "H1", resolvedDate: "2026-12-07" }));
  assert.match(server, /finalVisibleMode && !historicalCutoff\?\.active && !firstHourRolledBack\n/);
});

test("server wiring: Final visible mode only, with an off switch", () => {
  assert.match(server, /chartCutoff\.mode === "final_visible" && Boolean\(chartCutoff\.firstHourRolledBackFrom\) &&\s+String\(process\.env\.FIRST_HOUR_IS_LIVE \|\| "on"\)\.toLowerCase\(\) !== "off"/);
});
