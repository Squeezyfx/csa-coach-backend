import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { biasHeadline, pullbackShare, noWeaknessLine } from "../review-wording.js";
import { buildTargetLadder, assessTradePillars } from "../trade-pillars.js";

const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");

// USDINDEX H1, 27 Nov 2026: bearish while price had climbed 45% of the way back up.
const usdindex = { direction: "bearish", frame: { swingHigh: 104.5048, swingLow: 103.6191 }, price: 104.0175 };

test("the headline says price is pulling back instead of claiming a breakdown", () => {
  assert.equal(biasHeadline(usdindex), "Bearish, with price pulling back up");
  assert.equal(
    biasHeadline({ direction: "bullish", frame: { swingHigh: 1.1005, swingLow: 1.0884 }, price: 1.0944 }),
    "Bullish, with price pulling back down",
  );
});

test("near the extreme it is just the direction", () => {
  assert.equal(biasHeadline({ ...usdindex, price: 103.70 }), "Bearish");
  assert.equal(biasHeadline({ ...usdindex, price: 103.70, shortTermCondition: "consolidation" }), "Bearish with short-term consolidation");
  assert.ok(Math.abs(pullbackShare(usdindex) - 0.45) < 0.001);
});

test("without a swing nothing is claimed about a pullback unless the chart reading says so", () => {
  assert.equal(biasHeadline({ direction: "bullish" }), "Bullish");
  assert.equal(biasHeadline({ direction: "bullish", shortTermCondition: "pullback" }), "Bullish with a short-term pullback");
  assert.equal(biasHeadline({ direction: "range" }), "");
});

test("the server uses the new headline for a current chart", () => {
  const start = server.indexOf("function directionDisplay(facts) {");
  const body = server.slice(start, server.indexOf("\n}", start));
  assert.ok(body.includes("return biasHeadline({"));
  // only the reviews of an earlier date, measured from that date's own swings, keep the old phrases
  assert.equal(body.split("Bearish after a strong breakdown").length - 1, 1);
});

test("a clean chart is asked for its marks, not told to keep marking", () => {
  assert.match(noWeaknessLine({ isPreTrade: true }), /You haven't marked anything yet/);
  assert.match(noWeaknessLine({ isPreTrade: false }), /Mark your entry/);
  assert.doesNotMatch(noWeaknessLine({ isPreTrade: true }), /Keep marking/);
  assert.match(noWeaknessLine({ markedOnChart: true }), /Keep marking/);
  assert.equal(noWeaknessLine({ typedPlan: true, isPreTrade: true }), "No major weakness found in the plan you typed.");
  assert.ok(server.includes("noWeaknessLine({"));
  assert.ok(!server.includes("Keep marking your entry, stop loss and take profit on the chart."));
});

// USDCAD H1, 28 Nov 2026: sell 1.42625, stop about 14 pips, first key level 11.7 pips down.
const levels = [1.42625, 1.42934, 1.43108, 1.42508, 1.4209, 1.41891];
const ladder = (extra) => buildTargetLadder({ levels, origin: 1.42625, isSell: true, finalTarget: 1.41934, ...extra }).map((t) => t.price);

test("a take profit nearer than the stop is not offered", () => {
  assert.deepEqual(ladder({}), [1.42508, 1.4209, 1.41934]);
  assert.deepEqual(ladder({ minDistance: 0.00143 }), [1.4209, 1.41934]);
});

test("a level exactly as far as the stop still counts, and the final target is always kept", () => {
  assert.deepEqual(ladder({ minDistance: 1.42625 - 1.42508 }), [1.42508, 1.4209, 1.41934]);
  assert.deepEqual(ladder({ minDistance: 1 }), [1.41934]);
});

test("a buy is the mirror image", () => {
  const out = buildTargetLadder({ levels: [1.1015, 1.1040], origin: 1.1000, isSell: false, finalTarget: 1.1060, minDistance: 0.002 });
  assert.deepEqual(out.map((t) => t.price), [1.1040, 1.1060]);
});

test("with no main swing the first level worth the stop is used, else the nearest", () => {
  const only = (minDistance) => buildTargetLadder({ levels: [1.1015, 1.1040], origin: 1.1000, isSell: false, minDistance }).map((t) => t.price);
  assert.deepEqual(only(0.002), [1.1040]);
  assert.deepEqual(only(0.01), [1.1015]);
});

test("the review's plan applies it: no TP1 inside the stop distance", () => {
  const facts = {
    instrument: "USDCAD",
    direction: "bearish",
    analysisType: "pre-trade",
    trade: { visible: false },
    executedOrder: null,
    risk: { stopShown: false, targetShown: false },
    volatility: { avgRange: 0.0013 },
    currentPrice: 1.4247,
    plannedTrade: { entry: null, stop: null, target: null },
    selectorDiagnostics: { structuralCandidates: levels.map((price) => ({ price })), fibonacci: { swingHigh: 1.43839, swingLow: 1.41891 } },
  };
  const area = { direction: "sell", authoritativeCenter: 1.42625, zoneLow: 1.42625, zoneHigh: 1.42625 };
  const { geometry } = assessTradePillars({ facts, area, hasValidatedArea: true });
  assert.equal(geometry.side, "sell");
  const risk = Math.abs(geometry.stop - geometry.entry);
  for (const target of geometry.targets) assert.ok(Math.abs(target - geometry.entry) >= risk, `${target} is inside the stop`);
  assert.ok(geometry.targets.length >= 1);
});
