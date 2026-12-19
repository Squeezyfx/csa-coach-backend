import test from "node:test";
import assert from "node:assert/strict";
import { findEntryCandle, findApproachStart, reachedPlan, rejectedBeyondZone, isBeyondZone, replayChartDetection, planFromReview, sinceEntry, planOutcome, buildEntryComparison, mergeCandles } from "../entry-comparison.js";
import { assessTradePillars, scoreFromSignals } from "../trade-pillars.js";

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

// A rally from the day's low: through the coach's 1.1352, on through 1.1371 (turned back), then the sell at 1.1358.
const bar = (h, low, high, close) => ({ datetime: hour(h), open: low + 0.0001, high, low, close });
const rally = [
  bar(0, 1.1335, 1.1342, 1.1340),
  bar(1, 1.1330, 1.1341, 1.1333),
  bar(2, 1.1328, 1.1336, 1.1331),
  bar(3, 1.1330, 1.1346, 1.1344),
  bar(4, 1.1343, 1.1356, 1.1349),
  bar(5, 1.1345, 1.1360, 1.1357),
  bar(6, 1.1348, 1.1380, 1.1363),
  bar(7, 1.1353, 1.1367, 1.1355),
  bar(8, 1.1342, 1.1359, 1.1344),
  bar(9, 1.1320, 1.1345, 1.1322),
];
const late = { direction: "sell", entryPrice: 1.1358, stopPrice: 1.1382, targetPrice: null };
const earlier = { side: "sell", entry: 1.1352, backups: [], stop: 1.1372, targets: [1.1328, 1.1315] };
const nothingAhead = { side: "sell", entry: null, backups: [], stop: null, targets: [] };
const audit = { frame: { bandLow: 1.1337, bandHigh: 1.1354 }, candidates: [{ price: 1.1352 }, { price: 1.1371 }, { price: 1.1391 }] };

test("the move into the entry starts at the day's furthest price on the other side", () => {
  assert.equal(findApproachStart({ candles: rally, index: 8, side: "sell" }), 2);
  assert.equal(findApproachStart({ candles: rally, index: 8, side: "buy" }), 6);
});

test("an area price had gone through on the way is compared, and followed from where it was made", () => {
  const reached = reachedPlan({ candles: rally, from: 2, to: 8, plan: earlier, side: "sell", entry: 1.1358 });
  assert.equal(reached.plan.entry, 1.1352);
  assert.equal(reached.reachedAt, hour(4));
  assert.equal(reachedPlan({ candles: rally, from: 2, to: 8, plan: earlier, side: "buy", entry: 1.1358 }), null);
  assert.equal(reachedPlan({ candles: rally, from: 2, to: 8, plan: { ...earlier, entry: 1.14 }, side: "sell", entry: 1.1358 }), null);
  const found = findEntryCandle({ candles: rally, entryPrice: 1.1358 });
  const out = buildEntryComparison({ order: late, plan: nothingAhead, found, candles: rally, reached, symbol: "EURUSD" });
  const said = out.lines.join("\n");
  assert.ok(said.includes("Entry: you 1.13580 · coach 1.13520"), said);
  assert.ok(said.includes("price had already reached the coach's sell area at 1.13520 (9 Dec, 04:00)"), said);
  assert.ok(said.includes("The coach's plan from there: entered 9 Dec, 04:00, stopped out 9 Dec, 06:00."), said);
  assert.equal(out.planEntry, 1.1352);
});

test("a level beyond the zone that turned price back is named, without saying where the zone comes from", () => {
  const args = { candles: rally, from: 2, to: 8, side: "sell", entry: 1.1358, audit };
  assert.equal(rejectedBeyondZone(args), 1.1371);
  assert.equal(rejectedBeyondZone({ ...args, audit: null }), null);
  assert.equal(rejectedBeyondZone({ ...args, side: "buy" }), null);
  const found = findEntryCandle({ candles: rally, entryPrice: 1.1358 });
  const said = buildEntryComparison({ order: late, plan: nothingAhead, found, candles: rally, rejected: 1.1371, symbol: "EURUSD" }).lines.join("\n");
  assert.ok(said.includes("came after price was turned back from 1.13710"), said);
  assert.ok(said.includes("sits above the zone the coach takes sells from"), said);
  assert.ok(!/framework|monday|tuesday|61\.8|fib/i.test(said), said);
});

test("without a typed time, the move since entry and the entry candle are not judged", () => {
  const found = findEntryCandle({ candles: rally, entryPrice: 1.1358 });
  const out = buildEntryComparison({ order: late, plan: earlier, found, candles: rally, symbol: "EURUSD" });
  const said = out.lines.join("\n");
  assert.ok(!said.includes("Your trade since then"), said);
  assert.ok(said.includes("Add the time you entered"), said);
  assert.equal(out.trigger, null);
  const typed = findEntryCandle({ candles: rally, entryPrice: 1.1358, typedTime: "2026-12-09T08:00" });
  const known = buildEntryComparison({ order: late, plan: earlier, found: typed, candles: rally, symbol: "EURUSD", typedTime: "2026-12-09T08:00" });
  assert.ok(known.lines.join("\n").includes("Your trade since then"));
  assert.notEqual(known.trigger, null);
});

test("an entry past the far edge of the zone is outside it, with the few-pips allowance", () => {
  // AUDUSD H1, 29 Oct 2026: the zone to buy from was 0.70313 to 0.70452.
  const audit = { frame: { bandLow: 0.70313, bandHigh: 0.70452, swingHigh: 0.70675, swingLow: 0.7009 } };
  const buy = { side: "buy", audit, planned: [0.70392], symbol: "AUDUSD" };
  assert.equal(isBeyondZone({ ...buy, entry: 0.70245 }), true);
  assert.equal(isBeyondZone({ ...buy, entry: 0.7029 }), false, "a few pips under the edge still counts");
  assert.equal(isBeyondZone({ ...buy, entry: 0.704 }), false);
  assert.equal(isBeyondZone({ ...buy, entry: 0.70245, planned: [0.70248] }), false, "at the coach's own price");
  assert.equal(isBeyondZone({ ...buy, entry: 0.70245, audit: null }), false);
  // EURUSD H1, 30 Sep 2026: a sell at 1.13576 is inside 1.13414 to 1.13603.
  const sellAudit = { frame: { bandLow: 1.13414, bandHigh: 1.13603, swingHigh: 1.13907, swingLow: 1.1311 } };
  assert.equal(isBeyondZone({ side: "sell", entry: 1.13576, audit: sellAudit, symbol: "EURUSD" }), false);
  assert.equal(isBeyondZone({ side: "sell", entry: 1.1371, audit: sellAudit, symbol: "EURUSD" }), true);
});

test("a price past the zone is not praised for beating the coach's entry", () => {
  const entryComparison = { lines: ["x"], planSide: "sell", planEntry: 1.1302, beyondZone: true, trigger: null };
  const run = assessTradePillars({ facts: facts({ entryComparison }), ...today });
  const said = texts(run);
  assert.ok(!said.includes("beat the"), said);
  assert.ok(said.includes("is above the zone the coach takes sells from, so the coach did not plan a trade there"), said);
  assert.equal(run.signals.plan, "beyond");
  // With the trend and nothing for the price: C, where the price bonus made it a B.
  const score = scoreFromSignals(run.signals);
  assert.equal(score.entry, 65);
  assert.match(score.entrySummary, /outside the planned zone/);
  const inside = assessTradePillars({ facts: facts({ entryComparison: { ...entryComparison, beyondZone: false } }), ...today });
  assert.equal(inside.signals.plan, "better");
});
