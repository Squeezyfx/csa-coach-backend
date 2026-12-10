import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import * as policy from "../csa-entry-policy.js";
import * as markedLines from "../marked-lines.js";
import { chooseLegFrame } from "../leg-frame.js";
import { evaluateFrameworkCandidate, selectFrameworkEntries } from "../shared-analysis-engine.js";
import { auditPeriodInventory, isUnverifiedPeriodCandidate, normalizePeriodDateForCompare } from "../period-accuracy.js";
import { isSyntheticInstrument } from "../oanda-data.js";
import { findWickSweeps, wickThatSpent, hourlyCandles } from "../wick-sweep.js";

const bar = (datetime, open, high, low, close) => ({ datetime, open, high, low, close });
const day = (date, periodLabel, high, low, extra = {}) => ({ date, periodLabel, high, low, ...extra });

// GBPUSD H1, week of 7 Dec 2026: Wednesday's 19:00 candle ran from 1.3050 to a new week low.
const gbpDays = [
  day("2026-12-07", "Monday", 1.30209, 1.29751),
  day("2026-12-08", "Tuesday", 1.30196, 1.29796),
  day("2026-12-09", "Wednesday", 1.30628, 1.2971),
  day("2026-12-10", "Thursday", 1.30509, 1.3034, { partialPeriod: true }),
];
const gbpBefore = [
  bar("2026-12-07 08:00:00", 1.298, 1.299, 1.29764, 1.2988),
  bar("2026-12-07 14:00:00", 1.2988, 1.30209, 1.2986, 1.3012),
  bar("2026-12-08 08:00:00", 1.3, 1.3006, 1.29796, 1.3001),
  bar("2026-12-08 15:00:00", 1.3001, 1.30196, 1.2999, 1.301),
  bar("2026-12-09 02:00:00", 1.301, 1.3026, 1.3008, 1.3025),
  bar("2026-12-09 12:00:00", 1.3025, 1.3036, 1.3022, 1.3034),
  bar("2026-12-09 15:00:00", 1.3034, 1.30628, 1.3032, 1.305),
];
const gbpSpike = bar("2026-12-09 19:00:00", 1.305, 1.3052, 1.2971, 1.3048);
const gbpAfter = [
  bar("2026-12-09 21:00:00", 1.3048, 1.30574, 1.3045, 1.3052),
  bar("2026-12-10 00:00:00", 1.3045, 1.30509, 1.3034, 1.3043),
];
const gbpCandles = [...gbpBefore, gbpSpike, ...gbpAfter];

function selector(env = {}) {
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const context = vm.createContext({
    auditPeriodInventory, isSyntheticInstrument, ...policy, ...markedLines, DRAWN_LINE_SUPERSEDES_FRACTION: 0.0005,
    evaluateFrameworkCandidate, selectFrameworkEntries, isUnverifiedPeriodCandidate, chooseLegFrame,
    normalizePeriodDateForCompare, findWickSweeps, wickThatSpent, process: { env }, zoneFailureClosesSetting: () => 2,
    asPositiveNumber: (value) => (Number(value) > 0 ? Number(value) : null),
    getCleanBreakTolerance: () => 0.0002, getApprovedPriceTolerance: () => 0.0003,
    getSupportedCsaTimeframeProfile: () => ({}),
    formatPrice: (value) => String(value), safeUserText: (value) => String(value || ""),
    compareHighWithTolerance: (value, prior) => ({ cleanBreak: value > prior }),
    compareLowWithTolerance: (value, prior) => ({ cleanBreak: value < prior }),
    CSA_SELECTOR_VERSION: "test", CSA_BUILD_ID: "test", console: { log() {} },
  });
  for (const name of ["buildCsaAreas", "buildPeriodInventoryStructuralCandidates", "rankChartNativeFallbackAreas"]) {
    const start = server.indexOf(`function ${name}(`);
    vm.runInContext(server.slice(start, server.indexOf("\n}\n", start) + 2), context);
  }
  return context.rankChartNativeFallbackAreas;
}

const gbpReview = (rank, { candles = gbpCandles, marketOk = true, chartCandidates = [] } = {}) => rank({
  timeframe: "H1", symbol: "GBPUSD", direction: "bullish", currentPrice: 1.30395,
  marketReference: { ok: marketOk, timeframeCandles: candles },
  visualReview: { chartNativeEntryFallback: {
    usable: true, direction: "bullish", currentWeekHigh: 1.30628, currentWeekLow: 1.2971,
    currentPeriodFrameVerified: true, inventoryAuthority: "provider_framework_candles", periodInventory: gbpDays,
    candidates: chartCandidates,
  } },
});
const entries = (result) => result.areas.map((area) => area.authoritativeCenter);

test("GBPUSD: the live review's Buy 1.30209 is gone after the run to the week's low", () => {
  assert.deepEqual([...entries(gbpReview(selector({ WICK_SWEEP: "off" })))], [1.30209]);
  const result = gbpReview(selector());
  assert.deepEqual([...entries(result)], []);
  assert.deepEqual([...result.referenceAreas.filter((area) => area.authoritativeCenter === 1.30209)], []);
});

test("GBPUSD: without that candle the entry stands", () => {
  assert.deepEqual([...entries(gbpReview(selector(), { candles: [...gbpBefore, ...gbpAfter] }))], [1.30209]);
});

test("the rule needs accepted market data", () => {
  assert.deepEqual([...entries(gbpReview(selector(), { marketOk: false }))], [1.30209]);
});

test("a zone the chart reader names on a spent area does not bring it back", () => {
  const chartCandidates = [{
    price: 1.30209, areaType: "demand", provenanceVerified: true, independentEntryEvidence: true,
    structuralEvidence: "read from the chart",
  }];
  assert.deepEqual([...entries(gbpReview(selector(), { chartCandidates }))], []);
});

const eurDays = [
  day("2026-12-07", "Monday", 1.08784, 1.08135),
  day("2026-12-08", "Tuesday", 1.08772, 1.08355),
  day("2026-12-09", "Wednesday", 1.08978, 1.08138),
];
const eurCandles = [
  bar("2026-12-07 10:00:00", 1.0822, 1.0878, 1.08164, 1.087),
  bar("2026-12-08 10:00:00", 1.087, 1.0877, 1.08355, 1.0862),
  bar("2026-12-09 05:00:00", 1.0865, 1.0867, 1.0861, 1.0862),
  bar("2026-12-09 19:00:00", 1.0872, 1.0875, 1.08138, 1.0885),
];

test("EURUSD: stopping 0.3 pip short of the week's low still counts", () => {
  const sweeps = findWickSweeps({ direction: "bullish", candles: eurCandles, periods: eurDays });
  assert.equal(sweeps.at(-1).datetime, "2026-12-09 19:00:00");
  const spent = (price, formedDate) => Boolean(wickThatSpent({ direction: "bullish", price, formedDate, sweeps }));
  assert.equal(spent(1.08355, "2026-12-08"), true); // Tuesday's low, the earlier Buy 1
  assert.equal(spent(1.08135, "2026-12-07"), false); // the wick stopped above it
  assert.equal(spent(1.08355, "2026-12-09"), false); // an area made that day or later
});

test("an ordinary wick through a level, far from the week's low, cancels nothing", () => {
  const candles = [...eurCandles.slice(0, 3), bar("2026-12-09 19:00:00", 1.0862, 1.0866, 1.0834, 1.086)];
  const sweeps = findWickSweeps({ direction: "bullish", candles, periods: eurDays.slice(0, 2) });
  assert.equal(wickThatSpent({ direction: "bullish", price: 1.08355, formedDate: "2026-12-08", sweeps }), null);
});

test("a small poke under the week's low is not a run, so that level stands", () => {
  const candles = [...eurCandles.slice(0, 2), bar("2026-12-09 05:00:00", 1.0816, 1.0818, 1.0811, 1.0817)];
  const periods = eurDays.slice(0, 2);
  const sweeps = findWickSweeps({ direction: "bullish", candles, periods });
  assert.equal(wickThatSpent({ direction: "bullish", price: 1.08135, formedDate: "2026-12-07", sweeps }), null);
});

test("a candle that closes beyond the level is a break, not a wick", () => {
  const candles = [...eurCandles.slice(0, 3), bar("2026-12-09 19:00:00", 1.0872, 1.0875, 1.08138, 1.0825)];
  const sweeps = findWickSweeps({ direction: "bullish", candles, periods: eurDays });
  assert.equal(wickThatSpent({ direction: "bullish", price: 1.08355, formedDate: "2026-12-08", sweeps }), null);
});

test("a candle that only starts below the level has not come back through it", () => {
  const candles = [...eurCandles.slice(0, 3), bar("2026-12-09 19:00:00", 1.083, 1.0875, 1.08138, 1.087)];
  candles[2] = bar("2026-12-09 05:00:00", 1.0833, 1.0834, 1.0829, 1.083);
  const sweeps = findWickSweeps({ direction: "bullish", candles, periods: eurDays });
  assert.equal(wickThatSpent({ direction: "bullish", price: 1.08355, formedDate: "2026-12-08", sweeps }), null);
});

test("sells are the mirror image: a spike up to the week's high", () => {
  const periods = [day("2026-12-07", "Monday", 110, 100), day("2026-12-08", "Tuesday", 106, 101)];
  const candles = [
    bar("2026-12-07 10:00:00", 108, 110, 100, 101),
    bar("2026-12-08 10:00:00", 104, 106, 101, 102),
    bar("2026-12-09 10:00:00", 102, 109.99, 101.5, 102),
  ];
  const sweeps = findWickSweeps({ direction: "bearish", candles, periods });
  assert.ok(wickThatSpent({ direction: "bearish", price: 106, formedDate: "2026-12-08", sweeps }));
  assert.equal(wickThatSpent({ direction: "bearish", price: 110, formedDate: "2026-12-07", sweeps }), null);
});

test("lower timeframes are judged on hourly candles, so M15 agrees with H1", () => {
  const quarters = [
    bar("2026-12-09 19:00:00", 1.305, 1.3052, 1.3025, 1.3026),
    bar("2026-12-09 19:15:00", 1.3026, 1.3027, 1.2971, 1.299),
    bar("2026-12-09 19:30:00", 1.299, 1.303, 1.2985, 1.3029),
    bar("2026-12-09 19:45:00", 1.3029, 1.305, 1.3028, 1.3048),
  ];
  assert.deepEqual(hourlyCandles(quarters).map(({ date, ...row }) => row), [gbpSpike]);
});

test("no direction or no days means no rule", () => {
  assert.deepEqual(findWickSweeps({ direction: "range", candles: eurCandles, periods: eurDays }), []);
  assert.deepEqual(findWickSweeps({ direction: "bullish", candles: eurCandles, periods: [] }), []);
  assert.equal(wickThatSpent({ direction: "bullish", price: 1.08355, formedDate: "", sweeps: [] }), null);
});
