import test from "node:test";
import assert from "node:assert/strict";
import { findEntryCandle, replayChartDetection, planFromReview, sinceEntry, planOutcome, buildEntryComparison, mergeCandles } from "../entry-comparison.js";
import { assessTradePillars } from "../trade-pillars.js";

const hour = (h) => `2026-12-09 ${String(h).padStart(2, "0")}:00:00`;
const candle = (h, low, high) => ({ datetime: hour(h), open: low + 0.0001, high, low, close: high - 0.0001 });
// Price rallies to 1.1310 at 03:00, falls, and comes back to 1.1310 at 07:00.
const candles = [
  candle(1, 1.1280, 1.1290),
  candle(2, 1.1288, 1.1300),
  candle(3, 1.1298, 1.1312),
  candle(4, 1.1270, 1.1300),
  candle(5, 1.1250, 1.1272),
  candle(6, 1.1260, 1.1290),
  candle(7, 1.1285, 1.1311),
  candle(8, 1.1240, 1.1290),
];
const order = { direction: "sell", entryPrice: 1.131, stopPrice: 1.133, targetPrice: 1.125 };
const plan = { side: "sell", entry: 1.1309, backups: [1.1335], stop: 1.1329, targets: [1.126, 1.122] };

test("without a typed time the entry is the last candle that reached the price", () => {
  const found = findEntryCandle({ candles, entryPrice: 1.131 });
  assert.equal(found.candle.datetime, hour(7));
  assert.equal(found.previous.datetime, hour(6));
  assert.equal(found.basis, "latest");
});

test("a typed time picks the candle there, and a time with no such price says so", () => {
  const typed = findEntryCandle({ candles, entryPrice: 1.131, typedTime: "2026-12-09T03:30" });
  assert.equal(typed.candle.datetime, hour(3));
  assert.equal(typed.basis, "typed");
  const missed = findEntryCandle({ candles, entryPrice: 1.131, typedTime: "2026-12-01T09:00" });
  assert.equal(missed.candle.datetime, hour(7));
  assert.equal(missed.basis, "typed_missed");
});

test("no candle at the price, or none before it, gives no entry candle", () => {
  assert.equal(findEntryCandle({ candles, entryPrice: 1.2 }), null);
  assert.equal(findEntryCandle({ candles: candles.slice(0, 3), entryPrice: 1.1282 }), null);
});

test("the replayed chart ends at the candle before the entry and keeps nothing read from the picture", () => {
  const replay = replayChartDetection({ instrument: "EURUSD", priceAxisTicks: [1], chartClock: "x", hoveredCandleHeaderIgnored: {} }, candles[5]);
  assert.equal(replay.latestVisibleDate, "2026-12-09");
  assert.equal(replay.latestVisibleTime, "06:00");
  assert.equal(replay.latestVisibleClose, candles[5].close);
  assert.equal(replay.latestVisiblePriceConfidence, "high");
  assert.equal(replay.priceAxisTicks.length, 0);
  assert.equal(replay.chartClock, null);
  assert.equal(replay.hoveredCandleHeaderIgnored, null);
  assert.equal(replay.instrument, "EURUSD");
});

test("a watch level or a failed run is not a planned entry", () => {
  assert.equal(planFromReview(null), null);
  assert.equal(planFromReview({ success: false }), null);
  const watch = planFromReview({ success: true, analysisFacts: { direction: "bearish" }, finalFeedback: { chartGeometry: { trade: { kind: "plan", fromWatch: true, side: "sell", entry: 1.13 } } } });
  assert.equal(watch.entry, null);
  assert.equal(watch.side, "sell");
  const real = planFromReview({ success: true, analysisFacts: { direction: "bearish" }, finalFeedback: { chartGeometry: { trade: { kind: "plan", side: "sell", entry: 1.13, stop: 1.132, targets: [1.12], backups: [{ entry: 1.135 }] } } } });
  assert.equal(real.entry, 1.13);
  assert.equal(real.backups.length, 1);
});

test("what price did since leaves out the entry candle itself", () => {
  const since = sinceEntry({ candles, index: 6, side: "sell", entry: 1.131, stop: 1.133, target: 1.125 });
  assert.equal(since.candles, 1);
  assert.ok(Math.abs(since.best - 0.007) < 1e-9);
  assert.equal(since.worst, 0);
  assert.equal(since.targetAt, hour(8));
  assert.equal(since.stopAt, null);
});

test("the coach's trade must fill before its stop or target counts", () => {
  const outcome = planOutcome({ candles, index: 6, plan });
  assert.equal(outcome.filledAt, hour(7));
  assert.equal(outcome.targetAt, hour(8));
  const unfilled = planOutcome({ candles, index: 6, plan: { ...plan, entry: 1.14 } });
  assert.equal(unfilled.filledAt, null);
});

test("the section lines up both trades row by row", () => {
  const found = findEntryCandle({ candles, entryPrice: 1.131, typedTime: "2026-12-09T07:00" });
  const out = buildEntryComparison({ order, plan, found, candles, symbol: "EURUSD", typedTime: "2026-12-09T07:00" });
  assert.equal(out.title, "YOU VS THE COACH AT YOUR ENTRY:");
  const rows = out.lines.filter((line) => / · coach /.test(line));
  assert.equal(rows.length, 5);
  assert.ok(rows[1].startsWith("Entry: you 1.13100 · coach 1.13090, backup 1.13350"));
  assert.ok(rows[2].includes("you 1.13300 (20 pips) · coach 1.13290 (20 pips)"));
  assert.ok(out.lines[0].includes("the time you gave"));
  assert.ok(!out.lines.join(" ").toLowerCase().includes("framework"));
});

test("a typed time far from the candle used is stated as such", () => {
  const typedTime = "2026-12-09T14:00";
  const found = findEntryCandle({ candles, entryPrice: 1.131, typedTime });
  const out = buildEntryComparison({ order, plan, found, candles, symbol: "EURUSD", typedTime });
  assert.ok(out.lines[0].startsWith("You gave 9 Dec, 14:00. The nearest time price was at your entry is 9 Dec, 07:00"));
});

test("candles from two lists are merged once each, in time order", () => {
  assert.equal(mergeCandles(candles.slice(4), candles).length, candles.length);
  assert.equal(mergeCandles(candles.slice(4), candles)[0].datetime, hour(1));
});

const today = { area: { authoritativeCenter: 1.12, direction: "buy" }, hasValidatedArea: true };
const facts = (extra) => ({
  direction: "bullish",
  instrument: "EURUSD",
  currentPrice: 1.126,
  trade: { visible: true },
  executedOrder: order,
  ...extra,
});
const texts = (result) => [...result.strengths, ...result.weaknesses].map((item) => item.text || item).join(" | ");

test("with a comparison the trade is judged by the plan at entry, not by today's trend and area", () => {
  const found = findEntryCandle({ candles, entryPrice: 1.131 });
  const entryComparison = buildEntryComparison({ order, plan, found, candles, symbol: "EURUSD" });
  const said = texts(assessTradePillars({ facts: facts({ entryComparison }), ...today }));
  assert.ok(said.includes("matched the bearish trend at the time"), said);
  assert.ok(said.includes("coach's entry at the time (1.13090)"), said);
  assert.ok(!said.includes("1.12000"), said);
});

test("when the entry could not be placed, today's area is not used to judge it", () => {
  const said = texts(assessTradePillars({ facts: facts({ entryComparison: { unavailable: true } }), ...today }));
  assert.ok(!said.includes("planned level"), said);
});
