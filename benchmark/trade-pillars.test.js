import test from "node:test";
import assert from "node:assert/strict";
import {
  assessTradePillars,
  compilePillarItems,
  buildPillarNextSteps,
  detectEntryTrigger,
  priceDistance,
  scoreFromSignals,
  estimateRiskUsd,
  accountRisk,
  describeAccountRisk,
  collectStructuralLevels,
  averageCandleRange,
  typicalSpread,
  minimumStopFloor,
  scoreFromPlan,
} from "../trade-pillars.js";

const levels = (prices) => ({ structuralCandidates: prices.map((price) => ({ price })) });

// The real EURUSD H1 sell that exposed the original gaps: entry 1.13640,
// stop loss 1.13890, no take profit, price now 1.13354.
const eurusdSell = () => ({
  instrument: "EURUSD",
  direction: "bearish",
  trade: { visible: true },
  executedOrder: { ticket: "44111581", direction: "sell", entryPrice: 1.1364, stopPrice: 1.1389 },
  currentPrice: 1.13354,
  risk: { stopShown: true, targetShown: false },
  selectorDiagnostics: levels([1.13907, 1.13524, 1.13714, 1.1311]),
  entryTrigger: { found: false, candlesChecked: 48 },
});
const eurusdArea = { direction: "sell", authoritativeCenter: 1.13524 };

const run = (facts, area, hasValidatedArea = true) => {
  const result = assessTradePillars({ facts, area, hasValidatedArea });
  return {
    strengths: compilePillarItems(result.strengths),
    weaknesses: compilePillarItems(result.weaknesses),
    next: result.next,
  };
};

const has = (list, text) => list.some((item) => item.includes(text));

test("a visible sell is reviewed against all five pillars", () => {
  const { strengths, weaknesses, next } = run(eurusdSell(), eurusdArea);

  assert.ok(has(strengths, "Entry area: Your sell matches the bearish trend"));
  assert.ok(has(strengths, "beat the planned level"));
  assert.ok(has(strengths, "Exit: Stop loss at 1.13890 sits above the nearest key high"));
  assert.ok(has(strengths, "Trade management: In profit by 29 pips"));

  assert.ok(has(weaknesses, "Entry trigger: No clear trigger candle"));
  assert.ok(has(weaknesses, "Exit: No take profit marked"));
  assert.ok(has(weaknesses, "Risk: Risking 25 pips"));

  assert.match(next.exit, /next key low \(1\.13110\)/);
  assert.match(next.management, /breakeven/);
});

test("stop loss and take profit give a risk-to-reward verdict", () => {
  const facts = eurusdSell();
  facts.executedOrder.targetPrice = 1.1264;
  facts.risk.targetShown = true;
  const { strengths } = run(facts, eurusdArea);
  assert.ok(has(strengths, "Risk: Risking 25 pips to make 100 pips (4.0 times your risk)"));

  facts.executedOrder.targetPrice = 1.1355;
  const thin = run(facts, eurusdArea);
  assert.ok(has(thin.weaknesses, "Risk: Risking 25 pips to make 9 pips"));
});

test("a stop loss placed before the nearest key level is flagged", () => {
  const facts = eurusdSell();
  facts.executedOrder.stopPrice = 1.1368;
  const { weaknesses, next } = run(facts, eurusdArea);
  assert.ok(has(weaknesses, "Exit: Stop loss at 1.13680 sits before the nearest key high"));
  assert.match(next.exit, /just beyond the key high \(1\.13714\)/);
});

test("trading against the trend is a weakness", () => {
  const facts = eurusdSell();
  facts.direction = "bullish";
  const { weaknesses } = run(facts, eurusdArea);
  assert.ok(has(weaknesses, "Your sell goes against the bullish trend"));
});

test("a losing trade says how far it is from the stop and not to widen it", () => {
  const facts = eurusdSell();
  facts.currentPrice = 1.1377;
  const { weaknesses, next } = run(facts, eurusdArea);
  assert.ok(has(weaknesses, "Trade management: Against you by 13 pips (52% of the way to your stop)"));
  assert.match(next.management, /do not move it further away/);
});

test("a stop moved to the entry price is credited as breakeven management", () => {
  const facts = eurusdSell();
  facts.executedOrder.stopPrice = 1.1364;
  const { strengths } = run(facts, eurusdArea);
  assert.ok(has(strengths, "Stop moved to breakeven"));
});

test("with no stop loss, management advice starts with adding one", () => {
  const facts = eurusdSell();
  delete facts.executedOrder.stopPrice;
  facts.risk.stopShown = false;
  const { weaknesses, next } = run(facts, eurusdArea);
  assert.ok(has(weaknesses, "Exit: No stop loss or take profit marked"));
  assert.match(next.management, /^First add a stop loss/);
});

test("with no placed trade the five pillars become a plan", () => {
  const facts = {
    instrument: "EURUSD",
    direction: "bearish",
    trade: { visible: false },
    executedOrder: null,
    risk: { stopShown: false, targetShown: false },
    selectorDiagnostics: levels([1.139, 1.1352, 1.1311]),
  };
  const { strengths, weaknesses, next } = run(facts, eurusdArea);
  assert.deepEqual(strengths, []);
  // Nothing marked: each missing part is named, with the reason, so the trader
  // learns what the chart needs to show.
  assert.ok(has(weaknesses, "Exit: No stop loss or take profit is marked"));
  assert.ok(has(weaknesses, "Risk: Risk can't be checked yet"));
  assert.ok(has(weaknesses, "Trade management:"));
  assert.match(next.trigger, /bearish engulfing candle/);
  assert.match(next.exit, /Take profit: the next key low at 1\.13110/);
  assert.match(next.risk, /1\.5 times/);
  assert.match(next.management, /partial close/);
});

test("a plan names where the stop loss and take profit would go, and what that risks", () => {
  const facts = {
    instrument: "EURUSD",
    direction: "bearish",
    trade: { visible: false },
    executedOrder: null,
    risk: { stopShown: false, targetShown: false },
    selectorDiagnostics: levels([1.13907, 1.13524, 1.13714, 1.1311]),
  };
  const { next } = run(facts, eurusdArea);
  assert.equal(
    next.exit,
    "Stop loss: just above the key high at 1.13714, with room for the spread. Take profit: the next key low at 1.13110."
  );
  assert.match(next.risk, /risk 20 pips to make 41 pips \(2\.1 times your risk\)\. That meets the 1\.5 to 2 times rule\./);

  const buyFacts = {
    ...facts,
    direction: "bullish",
    selectorDiagnostics: levels([1.1, 1.1052, 1.11, 1.12]),
  };
  const buy = run(buyFacts, { direction: "buy", authoritativeCenter: 1.1052 });
  assert.match(buy.next.exit, /^Stop loss: just below the key low at 1\.10000, with room for the spread\./);
  // 1.11000 is 48 pips away and the stop 53, so the next key high after it is the take profit
  assert.match(buy.next.exit, /Take profit: the next key high at 1\.12000\./);
  assert.doesNotMatch(buy.next.exit, /1\.11000/);
});

test("a stop beyond a key level sits past it by the spread, and the text says whose numbers the risk uses", () => {
  const facts = {
    instrument: "EURUSD",
    direction: "bearish",
    analysisType: "pre-trade",
    trade: { visible: false },
    executedOrder: null,
    risk: { stopShown: false, targetShown: false },
    selectorDiagnostics: levels([1.13907, 1.13524, 1.13714, 1.1311]),
  };
  const result = assessTradePillars({ facts, area: eurusdArea, hasValidatedArea: true });
  // the text names the key level, the stop itself is one pip (the typical EURUSD spread) beyond it
  assert.match(result.next.exit, /^Stop loss: just above the key high at 1\.13714, with room for the spread\./);
  assert.ok(Math.abs(result.geometry.stop - 1.13724) < 1e-9);
  assert.match(result.next.cancel, /^If a candle closes above 1\.13724, this sell idea is wrong\./);
  assert.match(result.next.risk, /^With the suggested stop and targets you risk 20 pips/);

  // the trader's own stop and target: the text says they are the trader's prices
  const own = assessTradePillars({
    facts: { ...facts, plannedTrade: { entry: 1.13524, stop: 1.1385, target: 1.1311 } },
    area: eurusdArea,
    hasValidatedArea: true,
  });
  assert.match(own.next.risk, /^With your planned prices you risk /);
});

test("pillar items are ordered, capped per pillar, labelled and de-duplicated", () => {
  const items = [
    { pillar: "management", text: "M1." },
    { pillar: "entry", text: "E2.", priority: 1 },
    { pillar: "entry", text: "E1.", priority: 0 },
    { pillar: "entry", text: "E3.", priority: 1 },
    { pillar: "entry", text: "E1.", priority: 0 },
    { pillar: "exit", text: "X1.", why: "Because." },
  ];
  assert.deepEqual(compilePillarItems(items), [
    "Entry area: E1.",
    "Entry area: E2.",
    "Exit: X1.",
    "Trade management: M1.",
  ]);
  assert.equal(compilePillarItems(items, { withWhy: true })[2], "Exit: X1. Because.");
});

test("an item that is not about its pillar is listed without the pillar name", () => {
  const items = [
    { pillar: "entry", text: "You marked the area.", short: "Your marked area matches", priority: 0 },
    { pillar: "entry", text: "You set the right pair and timeframe.", short: "Pair and timeframe match", noLabel: true },
  ];
  assert.deepEqual(compilePillarItems(items), [
    "Entry area: You marked the area.",
    "You set the right pair and timeframe.",
  ]);
  assert.deepEqual(compilePillarItems(items, { short: true }), [
    "Entry area: Your marked area matches",
    "Pair and timeframe match",
  ]);
});

test("next steps give one bullet per pillar", () => {
  const steps = buildPillarNextSteps({
    entryPlan: "Plan.",
    next: { trigger: "T.", exit: "X.", risk: "R.", management: "M." },
  });
  assert.deepEqual(steps, [
    "Entry area: Plan.",
    "Entry trigger: T.",
    "Exit: X.",
    "Risk: R.",
    "Trade management: M.",
  ]);
});

test("distances are pips for FX pairs, gold and the dollar index, and points for everything else", () => {
  assert.equal(priceDistance(0.0025, "EURUSD").text, "25 pips");
  assert.equal(priceDistance(0.5, "USDJPY").text, "50 pips");
  assert.equal(priceDistance(10, "XAUUSD").text, "10 pips");
});

const candle = (datetime, open, high, low, close) => ({ datetime, open, high, low, close });
const filler = () =>
  Array.from({ length: 10 }, (_, i) =>
    candle(`2026-09-29 ${String(i).padStart(2, "0")}:00:00`, 1.132, 1.1325, 1.1315, 1.132)
  );

test("a rejection candle at the entry level is detected for a sell", () => {
  const candles = [
    ...filler(),
    // long upper wick into 1.1364, closes back near the low
    candle("2026-09-29 10:00:00", 1.1352, 1.1365, 1.1349, 1.1351),
    candle("2026-09-29 11:00:00", 1.1351, 1.1353, 1.1344, 1.1346),
  ];
  const result = detectEntryTrigger({ candles, price: 1.1364, direction: "sell" });
  assert.equal(result.found, true);
  assert.equal(result.type, "rejection");
});

test("an engulfing candle at the entry level is detected for a buy", () => {
  const candles = [
    ...filler(),
    candle("2026-09-29 10:00:00", 1.1366, 1.1368, 1.1358, 1.1361),
    candle("2026-09-29 11:00:00", 1.136, 1.1372, 1.1359, 1.1371),
  ];
  const result = detectEntryTrigger({ candles, price: 1.1361, direction: "buy" });
  assert.equal(result.found, true);
  assert.equal(result.type, "engulfing");
});

test("no trigger is reported when price never reached the entry level", () => {
  const result = detectEntryTrigger({ candles: filler(), price: 1.1364, direction: "sell" });
  assert.equal(result.found, false);
  assert.equal(result.candlesChecked, 10);
});

test("too few candles gives no verdict either way", () => {
  const result = detectEntryTrigger({ candles: filler().slice(0, 3), price: 1.1364, direction: "sell" });
  assert.equal(result.found, false);
  assert.equal(result.candlesChecked, 3);
});

test("summary boxes get short headlines while coaching keeps the full bullets", () => {
  const facts = eurusdSell();
  facts.entryTrigger = { found: true, type: "engulfing", candlesChecked: 48 };
  const result = assessTradePillars({ facts, area: eurusdArea, hasValidatedArea: true });

  const shortStrengths = compilePillarItems(result.strengths, { short: true });
  assert.deepEqual(shortStrengths, [
    "Entry area: With the trend",
    "Entry area: Better price than planned",
    "Entry trigger: Trigger candle at your entry",
    "Exit: Stop beyond a key level",
    "Trade management: In profit (29 pips)",
  ]);

  const shortWeaknesses = compilePillarItems(result.weaknesses, { short: true });
  assert.deepEqual(shortWeaknesses, [
    "Exit: No take profit",
    "Risk: Reward unknown (no target)",
    "Risk: Risk per trade unknown",
  ]);

  const full = compilePillarItems(result.strengths);
  assert.ok(full.every((line, index) => line !== shortStrengths[index]));
});

test("a placed trade exposes the signals its score is built from", () => {
  const { signals } = assessTradePillars({ facts: eurusdSell(), area: eurusdArea, hasValidatedArea: true });
  assert.deepEqual(signals, {
    trend: "with",
    plan: "better",
    trigger: "missing",
    stop: "beyond",
    target: "none",
    rr: null,
  });

  const plan = assessTradePillars({
    facts: { instrument: "EURUSD", direction: "bearish", trade: { visible: false }, executedOrder: null, risk: {} },
    area: eurusdArea,
    hasValidatedArea: true,
  });
  assert.equal(plan.signals, null);
  assert.equal(scoreFromSignals(plan.signals), null);
});

test("entry and risk scores follow the pillar findings", () => {
  const strong = scoreFromSignals({
    trend: "with",
    plan: "better",
    trigger: "found",
    stop: "beyond",
    target: "none",
    rr: null,
  });
  assert.equal(strong.entry, 90);
  assert.equal(strong.risk, 65);
  assert.equal(strong.entrySummary, "Strong entry: with the trend, at a good price, with a trigger candle.");
  assert.equal(strong.riskSummary, "Partly covered: stop placed beyond a key level, but no take profit.");

  const weak = scoreFromSignals({
    trend: "against",
    plan: "early",
    trigger: "missing",
    stop: "none",
    target: "none",
    rr: null,
  });
  assert.equal(weak.entry, 20);
  assert.equal(weak.risk, 30);
  assert.equal(weak.riskSummary, "Weak risk plan: no stop loss, no take profit.");

  const full = scoreFromSignals({
    trend: "with",
    plan: "close",
    trigger: "found",
    stop: "beyond",
    target: "ok",
    rr: 2.5,
  });
  assert.equal(full.risk, 95);
  assert.ok(full.risk > strong.risk && strong.risk > weak.risk);
});

const withRiskInputs = (facts, balance, lots) => ({ ...facts, riskInputs: { balance, lots } });

test("risk per trade is called out as unknown when balance and lot size are missing", () => {
  const { weaknesses, next } = run(eurusdSell(), eurusdArea);
  assert.ok(has(weaknesses, "Risk: Risk per trade is unknown."));
  assert.match(next.risk, /Add your account balance and lot size/);

  const plan = run(
    {
      instrument: "EURUSD",
      direction: "bearish",
      trade: { visible: false },
      executedOrder: null,
      risk: {},
      selectorDiagnostics: levels([1.13907, 1.13524, 1.13714, 1.1311]),
    },
    eurusdArea
  );
  assert.match(plan.next.risk, /Add your account balance and lot size/);
  assert.ok(has(plan.weaknesses, "Risk: Risk can't be checked yet"));
});

test("account risk is worked out from balance, lot size and stop distance", () => {
  // 25 pip stop, 0.1 lot on EURUSD = $25 risked. On $10,000 that is 0.25%.
  const small = run(withRiskInputs(eurusdSell(), 10000, 0.1), eurusdArea);
  assert.ok(has(small.strengths, "Risk: Risking $25 (0.3% of your account). That is a sensible size."));
  assert.ok(!has(small.weaknesses, "Risk per trade"));
  assert.match(small.next.risk, /^Keep your risk at 2% or less per trade\./);

  // 25 pips x 1 lot = $250 on $5,000 = 5%.
  const high = run(withRiskInputs(eurusdSell(), 5000, 1), eurusdArea);
  assert.ok(has(high.weaknesses, "Risking $250 (5% of your account). That is on the high side."));
  assert.match(high.next.risk, /Cut your lot size to about 0\.20 to stay at or under 1%\./);
});

test("the lot-size advice says where the rounded-down lot actually lands", () => {
  // GBPUSD H1, 4 Nov 2026: $1,000, 0.05 lots, 53.4-pip stop = $26.7 = 2.7%. 0.01 lots would risk only 0.5%.
  const gbp = describeAccountRisk(accountRisk({ facts: { instrument: "GBPUSD", riskInputs: { balance: 1000, lots: 0.05 } }, distance: 0.00534, price: 1.3447 }), { planned: true });
  assert.equal(gbp.level, "high");
  assert.equal(gbp.short, "Risk per trade 2.7% (high)");
  assert.equal(gbp.advice, "Cut your lot size to about 0.01 to stay at or under 1% (that risks about 0.5% at this stop).");
  // When the safe lot lands at about 1% there is nothing to add.
  const close = describeAccountRisk(accountRisk({ facts: { instrument: "EURUSD", riskInputs: { balance: 5000, lots: 1 } }, distance: 0.0025, price: 1.1 }));
  assert.equal(close.advice, "Cut your lot size to about 0.20 to stay at or under 1%.");
  // A stop so wide that even 0.01 lots is too much keeps its own message.
  const wide = describeAccountRisk(accountRisk({ facts: { instrument: "EURUSD", riskInputs: { balance: 100, lots: 1 } }, distance: 0.0025, price: 1.1 }));
  assert.match(wide.advice, /Even the smallest lot risks too much/);
});

test("a risk of 50% of the account triggers a fast-depletion warning", () => {
  // 25 pips x 2 lots = $500 on $1,000 = 50%.
  const result = assessTradePillars({
    facts: withRiskInputs(eurusdSell(), 1000, 2),
    area: eurusdArea,
    hasValidatedArea: true,
  });
  const weaknesses = compilePillarItems(result.weaknesses, { withWhy: true });
  assert.ok(has(weaknesses, "Risking $500 (50% of your account). That is far too high."));
  assert.ok(has(weaknesses, "wiped out fast: one loss could cost half of it or more"));
  assert.equal(result.signals.riskPct, 50);
  assert.deepEqual(compilePillarItems(result.weaknesses, { short: true }).filter((l) => l.startsWith("Risk")), [
    "Risk: Risk far too high (50%)",
    "Risk: Reward unknown (no target)",
  ]);

  // 25 pips x 0.5 lot = $125 on $1,000 = 12.5%: depletion measured in losses.
  const twelve = run(withRiskInputs(eurusdSell(), 1000, 0.5), eurusdArea);
  assert.ok(has(twelve.weaknesses, "far too high"));
  const full = assessTradePillars({ facts: withRiskInputs(eurusdSell(), 1000, 0.5), area: eurusdArea, hasValidatedArea: true });
  assert.ok(has(compilePillarItems(full.weaknesses, { withWhy: true }), "just 6 losses in a row"));
});

test("risk estimates cover USD-quoted, USD-based, gold and cross pairs", () => {
  const usdQuoted = estimateRiskUsd({ symbol: "GBPUSD", lots: 1, distance: 0.005, price: 1.3 });
  assert.equal(Math.round(usdQuoted.amount), 500);
  assert.equal(usdQuoted.approx, false);

  const usdBase = estimateRiskUsd({ symbol: "USDJPY", lots: 1, distance: 0.5, price: 150 });
  assert.equal(Math.round(usdBase.amount), 333);

  const gold = estimateRiskUsd({ symbol: "XAUUSD", lots: 0.1, distance: 10, price: 2000 });
  assert.equal(Math.round(gold.amount), 100);

  const cross = estimateRiskUsd({ symbol: "EURGBP", lots: 1, distance: 0.0020, price: 0.85 });
  assert.equal(cross.approx, true);

  assert.equal(estimateRiskUsd({ symbol: "US30", lots: 1, distance: 50, price: 40000 }), null);
});

test("an unreadable account size means the risk stays unknown", () => {
  const result = run(withRiskInputs(eurusdSell(), 10000, null), eurusdArea);
  assert.ok(has(result.weaknesses, "Risk per trade is unknown"));
});

test("account risk feeds the risk score and its summary", () => {
  const base = { trend: "with", plan: "better", trigger: "found", stop: "beyond", target: "none", rr: null };
  const safe = scoreFromSignals({ ...base, riskPct: 1 });
  const none = scoreFromSignals(base);
  const reckless = scoreFromSignals({ ...base, riskPct: 50 });
  assert.equal(safe.risk, none.risk + 5);
  assert.equal(reckless.risk, none.risk - 35);
  assert.match(reckless.riskSummary, /risking 50% of the account/);
});

test("a planned trade shows what the planned stop would risk", () => {
  const facts = {
    instrument: "EURUSD",
    direction: "bearish",
    trade: { visible: false },
    executedOrder: null,
    risk: {},
    riskInputs: { balance: 1000, lots: 1 },
    selectorDiagnostics: levels([1.13907, 1.13524, 1.13714, 1.1311]),
  };
  const result = assessTradePillars({ facts, area: eurusdArea, hasValidatedArea: true });
  // stop 19 pips away plus a 1-pip spread = 20 pips x 1 lot = $200 on $1,000 = 20%
  assert.match(result.next.risk, /At that stop, 1 lots would risk \$200 \(20% of your account\)\. That is far too high\./);
  assert.match(result.next.risk, /Cut your lot size to about 0\.05/);
  assert.ok(has(compilePillarItems(result.weaknesses), "Risk: At that stop"));
});

const withSwing = (facts, swingLow, swingHigh) => ({
  ...facts,
  selectorDiagnostics: { ...facts.selectorDiagnostics, fibonacci: { swingLow, swingHigh } },
});

const planFacts = (prices, direction = "bearish") => ({
  instrument: "EURUSD",
  direction,
  trade: { visible: false },
  executedOrder: null,
  risk: {},
  selectorDiagnostics: levels(prices),
});

test("a sell plan ends its take profits at the main swing low", () => {
  const facts = withSwing(planFacts([1.13907, 1.13524, 1.13714, 1.1311, 1.1286, 1.124]), 1.1215, 1.145);
  const { next } = run(facts, eurusdArea);
  assert.equal(
    next.exit,
    "Stop loss: just above the key high at 1.13714, with room for the spread. Take profits: TP1 1.13110, TP2 1.12400, final TP 1.12217 (just above the main swing low)."
  );
  assert.match(next.risk, /to make 131 pips at the final target \(6\.5 times your risk\)/);
});

test("a buy plan ends its take profits at the main swing high", () => {
  const facts = withSwing(planFacts([1.1, 1.1052, 1.1012, 1.1085], "bullish"), 1.09, 1.12);
  const { next } = run(facts, { direction: "buy", authoritativeCenter: 1.1052 });
  assert.match(next.exit, /^Stop loss: just below the key low at 1\.10120, with room for the spread\./);
  // 1.10850 is 33 pips away and the stop 41, so it is not offered
  assert.match(next.exit, /Take profit: just below the main swing high, at 1\.11945\./);
  assert.doesNotMatch(next.exit, /1\.10850/);
});

test("with only the swing beyond the entry, the swing is the single take profit", () => {
  const facts = withSwing(planFacts([1.13907, 1.13524, 1.13714]), 1.1215, 1.145);
  const { next } = run(facts, eurusdArea);
  assert.match(next.exit, /Take profit: just above the main swing low, at 1\.12217\./);
});

test("a swing on the wrong side of the entry is ignored", () => {
  // swing low sits above the entry, so it cannot be a sell target
  const facts = withSwing(planFacts([1.13907, 1.13524, 1.13714, 1.1311]), 1.14, 1.145);
  const { next } = run(facts, eurusdArea);
  assert.match(next.exit, /Take profit: the next key low at 1\.13110\./);
});

test("candidates reported as frameworkPrice are used as key levels and invalid ones are not", () => {
  const facts = {
    instrument: "EURUSD",
    direction: "bearish",
    trade: { visible: false },
    executedOrder: null,
    risk: {},
    selectorDiagnostics: {
      structuralCandidates: [
        { frameworkPrice: 1.1311, chartReconciledPrice: 1.13105, structurallyValid: true },
        { frameworkPrice: 1.1286, structurallyValid: false },
        { frameworkPrice: 1.13714, structurallyValid: true },
      ],
    },
  };
  assert.deepEqual(collectStructuralLevels(facts), [1.13105, 1.13714]);
  const { next } = run(facts, eurusdArea);
  assert.match(next.exit, /Take profit: the next key low at 1\.13105\./);
});

test("a take profit at the main swing is not marked down for passing a nearer level", () => {
  const facts = withSwing(eurusdSell(), 1.1215, 1.145);
  facts.executedOrder.targetPrice = 1.1225;
  facts.risk.targetShown = true;
  const result = run(facts, eurusdArea);
  assert.ok(has(result.strengths, "Take profit at 1.12250 sits at or before the main swing low (1.12150)."));
  assert.ok(!has(result.weaknesses, "Take profit at"));

  facts.executedOrder.targetPrice = 1.119;
  const beyond = run(facts, eurusdArea);
  assert.ok(has(beyond.weaknesses, "Take profit at 1.11900 is beyond the main swing low (1.12150)."));
});

test("a missing take profit is suggested as a ladder ending at the main swing", () => {
  const facts = withSwing(eurusdSell(), 1.1215, 1.145);
  facts.selectorDiagnostics = { ...facts.selectorDiagnostics, ...levels([1.13907, 1.13524, 1.13714, 1.1311, 1.1286]), fibonacci: { swingLow: 1.1215 } };
  const { next } = run(facts, eurusdArea);
  assert.match(next.exit, /Add take profits: TP1 1\.13110, TP2 1\.12860, final TP 1\.12217 \(just above the main swing low\)\./);
});

test("average candle range uses the latest candles and needs enough of them", () => {
  const candle = (n, range) => ({ datetime: `2026-09-${String(n).padStart(2, "0")} 00:00:00`, high: 1 + range, low: 1 });
  const rows = [
    ...Array.from({ length: 4 }, (_, i) => candle(i + 1, 0.1)),
    ...Array.from({ length: 14 }, (_, i) => candle(i + 10, 0.002)),
  ];
  assert.ok(Math.abs(averageCandleRange(rows) - 0.002) < 1e-9);
  assert.equal(averageCandleRange(rows.slice(0, 3)), null);
  assert.equal(averageCandleRange([]), null);
});

const sellAreaFacts = (extra = {}) => ({
  instrument: "EURUSD",
  direction: "bearish",
  trade: { visible: false },
  executedOrder: null,
  risk: {},
  volatility: { avgRange: 0.001 },
  activeEntryAreas: [
    { direction: "sell", authoritativeCenter: 1.13097 },
    { direction: "sell", authoritativeCenter: 1.13227 },
  ],
  selectorDiagnostics: levels([1.13097, 1.13227, 1.1337, 1.12861]),
  ...extra,
});
const sellArea = { direction: "sell", authoritativeCenter: 1.13097, zoneLow: 1.13067, zoneHigh: 1.13127 };

test("the planned stop is not placed on the Backup entry and clears normal candle noise", () => {
  const { next } = run(sellAreaFacts(), sellArea);
  // 1.13227 is Entry 2, 1.1337 is beyond it: neither is a stop for Entry 1.
  assert.match(next.exit, /^Entry 1 stop loss: about 1\.13207, past the entry zone, normal candle moves and the spread\. Entry 2 stop loss: just above the key high at 1\.13370, with room for the spread\./);
  assert.match(next.risk, /risk 11 pips to make/);
});

test("a key level that is far enough away is used for the stop", () => {
  const facts = sellAreaFacts({
    activeEntryAreas: [{ direction: "sell", authoritativeCenter: 1.13097 }],
    selectorDiagnostics: levels([1.13097, 1.13227, 1.1337, 1.12861]),
  });
  const { next } = run(facts, sellArea);
  // 1.13227 is now an ordinary key high 13 pips away (one candle is 10).
  assert.match(next.exit, /^Stop loss: just above the key high at 1\.13227, with room for the spread\./);
});

test("a stop is never tighter than one average candle, even on a daily chart", () => {
  const buyArea = { direction: "buy", authoritativeCenter: 0.80515, zoneLow: 0.80485, zoneHigh: 0.80545 };
  const facts = {
    instrument: "USDCHF",
    direction: "bullish",
    trade: { visible: false },
    executedOrder: null,
    risk: {},
    volatility: { avgRange: 0.006 },
    activeEntryAreas: [
      { direction: "buy", authoritativeCenter: 0.80515 },
      { direction: "buy", authoritativeCenter: 0.80419 },
    ],
    selectorDiagnostics: levels([0.80515, 0.80441, 0.80419, 0.80402, 0.796, 0.78, 0.814]),
  };
  const withLevel = run(facts, buyArea);
  assert.match(withLevel.next.exit, /^Entry 1 stop loss: just below the key low at 0\.79600, with room for the spread\./);

  facts.selectorDiagnostics = levels([0.80515, 0.80441, 0.80419, 0.80402, 0.78, 0.814]);
  const synthetic = run(facts, buyArea);
  assert.match(synthetic.next.exit, /^Entry 1 stop loss: about 0\.79905, past the entry zone/);
  assert.match(synthetic.next.risk, /risk 61 pips/);
});

test("a tiny five-minute range still gets a realistic stop with the spread added", () => {
  // AUDJPY M5: one candle is only 2.6 pips, but entry may be on a break or
  // close and the cross spread is about 2 pips, so the stop floor applies.
  const facts = {
    instrument: "AUDJPY",
    direction: "bearish",
    trade: { visible: false },
    executedOrder: null,
    risk: {},
    volatility: { avgRange: 0.026 },
    activeEntryAreas: [{ direction: "sell", authoritativeCenter: 109.886 }],
    selectorDiagnostics: {
      ...levels([109.886, 109.669, 108.88]),
      fibonacci: { swingLow: 108.694 },
    },
  };
  const { next } = run(facts, { direction: "sell", authoritativeCenter: 109.886 });
  assert.match(next.exit, /^Stop loss: about 109\.966, past the entry zone, normal candle moves and the spread\./);
  assert.match(next.risk, /risk 8 pips to make 117 pips at the final target/);
  assert.match(next.risk, /A ratio this high usually means a distant target/);
});

test("spread and stop floor are set per instrument", () => {
  assert.ok(Math.abs(typicalSpread("EURUSD") - 0.0001) < 1e-12);
  assert.ok(Math.abs(typicalSpread("EURGBP") - 0.0002) < 1e-12);
  assert.ok(Math.abs(typicalSpread("USDJPY") - 0.01) < 1e-12);
  assert.ok(Math.abs(typicalSpread("XAUUSD") - 0.3) < 1e-12);
  assert.equal(typicalSpread("US30"), 0);
  assert.ok(Math.abs(minimumStopFloor("EURUSD") - 0.0006) < 1e-12);
  assert.ok(Math.abs(minimumStopFloor("AUDJPY") - 0.06) < 1e-12);
  assert.equal(minimumStopFloor("XAUUSD"), 0);
});

test("the chart's last-price line is not treated as a key level", () => {
  // EURCHF W1: a reference "resistance" at exactly the close (0.93173).
  const facts = {
    instrument: "EURCHF",
    direction: "bullish",
    currentPrice: 0.93173,
    trade: { visible: false },
    executedOrder: null,
    risk: {},
    structuralReferenceAreas: [{ areaType: "resistance", authoritativeCenter: 0.93173 }],
    selectorDiagnostics: levels([0.9266, 0.93491, 0.9096]),
  };
  assert.deepEqual(collectStructuralLevels(facts), [0.9096, 0.9266, 0.93491]);

  const buy = run({ ...facts, selectorDiagnostics: { ...levels([0.9266, 0.93491, 0.9096]), fibonacci: { swingHigh: 0.9485 } } }, {
    direction: "buy",
    authoritativeCenter: 0.9266,
  });
  // 0.93491 is 83 pips away and the stop 170, so only the final target is left
  assert.match(buy.next.exit, /Take profit: just below the main swing high, at 0\.94804/);
  assert.ok(!buy.next.exit.includes("0.93173"));
});

test("a placed trade gets a one-place summary of entry, stop, target and where price is now", () => {
  const facts = eurusdSell();
  facts.executedOrder = { ticket: "1", direction: "sell", entryPrice: 1.13705, stopPrice: 1.13905 };
  facts.currentPrice = 1.124;
  const { snapshot } = assessTradePillars({ facts, area: eurusdArea, hasValidatedArea: true });
  assert.deepEqual(snapshot, [
    "Sell entered at 1.13705.",
    "Stop loss at 1.13905, 20 pips from your entry.",
    "No take profit marked.",
    "Price is now 1.12400: 130 pips in profit (6.5 times your risk).",
    "Your stop loss is 150 pips from the current price.",
  ]);
});

test("the trade summary covers a losing trade, a moved stop and a take profit", () => {
  const losing = eurusdSell();
  losing.currentPrice = 1.1377;
  losing.executedOrder.targetPrice = 1.1264;
  const a = assessTradePillars({ facts: losing, area: eurusdArea, hasValidatedArea: true }).snapshot;
  assert.ok(a.includes("Price is now 1.13770: 13 pips against you (52% of the way to your stop)."));
  assert.ok(a.includes("Take profit at 1.12640, 100 pips from your entry (4.0 times your risk)."));
  assert.ok(a.includes("Your take profit is 113 pips from the current price."));

  const breakeven = eurusdSell();
  breakeven.executedOrder.stopPrice = 1.1364;
  const b = assessTradePillars({ facts: breakeven, area: eurusdArea, hasValidatedArea: true }).snapshot;
  assert.ok(b.includes("Stop loss is at your entry price (breakeven), so this trade can't lose."));

  const noStop = eurusdSell();
  delete noStop.executedOrder.stopPrice;
  noStop.risk.stopShown = false;
  const c = assessTradePillars({ facts: noStop, area: eurusdArea, hasValidatedArea: true }).snapshot;
  assert.ok(c.includes("No stop loss marked."));
});

test("a plan with no placed trade has no trade summary", () => {
  const { snapshot } = assessTradePillars({
    facts: { instrument: "EURUSD", direction: "bearish", trade: { visible: false }, executedOrder: null, risk: {} },
    area: eurusdArea,
    hasValidatedArea: true,
  });
  assert.deepEqual(snapshot, []);
});

test("a placed trade's mistakes are listed worst first in the hub's own words", () => {
  const facts = eurusdSell();
  facts.entryTrigger = { found: false, candlesChecked: 48 };
  const { mistakes } = assessTradePillars({ facts, area: eurusdArea, hasValidatedArea: true });
  assert.deepEqual(
    mistakes.map((m) => m.title),
    ["Failed to wait for confirmation", "No take profit"]
  );

  const bad = eurusdSell();
  bad.direction = "bullish";
  delete bad.executedOrder.stopPrice;
  bad.risk.stopShown = false;
  const worst = assessTradePillars({ facts: bad, area: eurusdArea, hasValidatedArea: true }).mistakes;
  assert.deepEqual(
    worst.map((m) => `${m.title}|${m.severity}`),
    [
      "No stop loss|HIGH RISK",
      "Traded against the trend|HIGH RISK",
      "Failed to wait for confirmation|DISCIPLINE",
      "No take profit|WARNING",
    ]
  );

  const clean = eurusdSell();
  clean.entryTrigger = { found: true, type: "engulfing", candlesChecked: 48 };
  clean.executedOrder.targetPrice = 1.1264;
  clean.risk.targetShown = true;
  assert.deepEqual(assessTradePillars({ facts: clean, area: eurusdArea, hasValidatedArea: true }).mistakes, []);

  const plan = assessTradePillars({
    facts: { instrument: "EURUSD", direction: "bearish", trade: { visible: false }, executedOrder: null, risk: {} },
    area: eurusdArea,
    hasValidatedArea: true,
  });
  assert.deepEqual(plan.mistakes, []);
});

// ---------------------------------------------------------------- planned trade
// Pre-trade mode: the trader types the entry, stop loss and take profit they are
// thinking of; each is judged on its own, and the plan says when to walk away.

const planned = (entry, stop, target, extra = {}) =>
  withSwing(
    sellAreaFacts({ analysisType: "pre-trade", currentPrice: 1.1285, plannedTrade: { entry, stop, target }, ...extra }),
    1.1215,
    1.145
  );

const assess = (facts) => assessTradePillars({ facts, area: sellArea, hasValidatedArea: true });

test("a planned sell with a sound entry, stop and target is praised and summarised", () => {
  const result = assess(planned(1.131, 1.134, 1.124));
  const strengths = compilePillarItems(result.strengths);
  assert.ok(has(strengths, "Planned entry at 1.13100 is right at the Entry 1 area (1.13097)."));
  assert.ok(has(strengths, "Planned stop at 1.13400 limits your loss to 30 pips."));
  assert.ok(has(strengths, "Planned take profit at 1.12400 sits at or before the main swing low (1.12150)."));
  assert.ok(has(strengths, "Planned risk 30 pips to make 70 pips (2.3 times your risk)."));
  assert.equal(result.next.exit, "Keep your planned stop in place. Keep your planned take profit.");
  assert.equal(result.snapshotTitle, "YOUR PLANNED TRADE:");
  assert.deepEqual(result.snapshot, [
    "Planned sell at 1.13100.",
    "Stop loss at 1.13400, 30 pips from your entry.",
    "Take profit at 1.12400, 70 pips from your entry (2.3 times your risk).",
    "Price is now 1.12850, 25 pips below your planned entry.",
  ]);
  assert.deepEqual(result.mistakes, []);
});

test("a stop that is too tight for the candles and the spread is called out", () => {
  const result = assess(planned(1.131, 1.1315, 1.124));
  const weaknesses = compilePillarItems(result.weaknesses);
  assert.ok(has(weaknesses, "Planned stop is only 5 pips from your entry, inside normal candle movement and the spread."));
  assert.match(result.next.exit, /^Widen your stop to about 1\.13210 or further\./);
});

test("a stop before the nearest key level and a thin reward are flagged", () => {
  // no Backup entry: the key high 12.7 pips away is the level the stop should clear
  const own = { activeEntryAreas: [{ direction: "sell", authoritativeCenter: 1.13097 }] };
  const result = assess(planned(1.131, 1.1322, 1.1295, own));
  const weaknesses = compilePillarItems(result.weaknesses);
  assert.ok(has(weaknesses, "Planned stop at 1.13220 sits before the nearest key high (1.13227)."));
  assert.ok(has(weaknesses, "Planned reward is only 1.2 times your risk (12 pips risked, 15 pips to gain)."));
  assert.match(result.next.exit, /Move your stop just beyond the key high \(1\.13227\)\./);
});

test("a key level far away or past the Backup entry is not a level the stop must clear", () => {
  // 1.13370 is 26 pips away and beyond Entry 2 (1.13227): a 15-pip stop is not "inside" it
  const result = assess(planned(1.131, 1.1325, 1.124));
  const weaknesses = compilePillarItems(result.weaknesses);
  assert.ok(!has(weaknesses, "sits before the nearest key high"));
  assert.ok(has(compilePillarItems(result.strengths), "Planned stop at 1.13250 limits your loss to 15 pips."));
});

test("a reward ratio built on a stop that is too tight is not praised or trusted", () => {
  const result = assess(planned(1.131, 1.1315, 1.124));
  assert.ok(!has(compilePillarItems(result.strengths), "Planned risk"));
  assert.match(result.next.risk, /A stop this tight is likely to be hit first, so this ratio can't be trusted\./);
  assert.ok(!/meets the 1\.5 to 2 times rule/.test(result.next.risk));
});

test("an entry next to another key level says so", () => {
  // 1.1280 is 3 pips from the key low 1.12861 only if we place the entry there
  const result = assess(planned(1.12875, 1.1312, 1.1215));
  const weaknesses = compilePillarItems(result.weaknesses);
  assert.ok(has(weaknesses, "comes before price reaches the Entry 1 area (1.13097). It does sit next to the key level at 1.12861."));
});

test("right at an area is half a normal candle on a small timeframe", () => {
  // 1.1312 is 2.3 pips from the area: close on a 10-pip candle, not on a 3-pip one
  const calm = assess(planned(1.1312, 1.1345, 1.124, { volatility: { avgRange: 0.0003 } }));
  assert.ok(has(compilePillarItems(calm.weaknesses), "Planned entry at 1.13120"));
  const normal = assess(planned(1.1312, 1.1345, 1.124));
  assert.ok(has(compilePillarItems(normal.strengths), "Planned entry at 1.13120 is right at the Entry 1 area"));
});

test("a stop or target on the wrong side of the entry is flagged, not graded", () => {
  // both below the entry: contradictory, so the chart's sell direction decides
  const result = assess(planned(1.131, 1.128, 1.124));
  const weaknesses = compilePillarItems(result.weaknesses);
  assert.ok(has(weaknesses, "Planned stop at 1.12800 is not above your entry (1.13100), so it would not protect a sell."));
  assert.match(result.next.exit, /^Put your stop above your entry\. Stop loss: /);
  assert.match(result.next.exit, /\d\.\d{5}/);
  assert.ok(has(compilePillarItems(result.weaknesses, { withWhy: true }), "A stop on the wrong side leaves your loss unprotected."));
  assert.ok(!has(compilePillarItems(result.weaknesses, { withWhy: true }), "It limits your loss if you are wrong."));
  assert.ok(has(compilePillarItems(result.strengths), "Planned take profit at 1.12400"));
});

test("an entry before the area, or beyond it, is explained", () => {
  const before = assess(planned(1.1295, 1.134, 1.124));
  assert.ok(has(compilePillarItems(before.weaknesses), "Planned entry at 1.12950 comes before price reaches the Entry 1 area (1.13097)."));
  const beyond = assess(planned(1.1316, 1.1355, 1.124));
  assert.ok(has(compilePillarItems(beyond.weaknesses), "Planned entry at 1.13160 is beyond the Entry 1 area (1.13097), so price may turn before it fills."));
});

test("a planned buy against the bearish trend is flagged", () => {
  const result = assess(planned(1.131, 1.128, 1.1215 + 0.03));
  const weaknesses = compilePillarItems(result.weaknesses);
  assert.ok(has(weaknesses, "Your planned buy goes against the bearish trend."));
});

test("only the entry typed: the stop and take profits are suggested from that entry", () => {
  const result = assess(planned(1.131, null, null));
  assert.match(result.next.exit, /^Stop loss: about 1\.13210, past the entry zone/);
  assert.match(result.next.exit, /Take profits: .*final TP 1\.12185 \(just above the main swing low\)\./);
  assert.deepEqual(result.snapshot.slice(0, 3), [
    "Planned sell at 1.13100.",
    "No stop loss entered yet.",
    "No take profit entered yet.",
  ]);
});

test("prices that do not look like this chart are set aside and the trader told", () => {
  const result = assess(planned(113.1, 113.4, 112.4));
  const weaknesses = compilePillarItems(result.weaknesses);
  assert.ok(has(weaknesses, "The prices you entered don't look like this chart (price is about 1.12850)."));
  assert.deepEqual(result.snapshot, []);
  assert.match(result.next.exit, /^Entry 1 stop loss: about 1\.13207/);
});

test("the risk of a planned stop uses the balance and lot size typed in", () => {
  const facts = planned(1.131, 1.134, 1.124, { riskInputs: { balance: 1000, lots: 0.1 } });
  const result = assess(facts);
  assert.ok(has(compilePillarItems(result.weaknesses), "At that stop, 0.1 lots would risk $30 (3% of your account). That is on the high side."));
  assert.match(result.next.risk, /At that stop, 0\.1 lots would risk \$30 \(3% of your account\)/);
});

test("a pre-trade plan says when it is cancelled and that it is not a signal", () => {
  // price (1.1300) is between the entry (1.1310) and the first target (1.12185; the level at 1.12861 is
  // nearer than the 30-pip stop, so it is not a target)
  const result = assess(planned(1.131, 1.134, 1.124, { currentPrice: 1.13 }));
  assert.match(result.next.cancel, /^If a candle closes above 1\.13210, this sell idea is wrong\./);
  assert.match(result.next.cancel, /Skip it too if price reaches 1\.12185 \(your first take profit\) before your entry fills\./);
  assert.match(result.next.cancel, /stand aside and wait for a fresh setup\.$/);
  assert.match(result.next.note, /not a signal to trade/);
  const steps = buildPillarNextSteps({ entryPlan: "Wait.", next: result.next });
  assert.match(steps[steps.length - 2], /^Cancel the idea: If a candle closes above/);
  assert.match(steps[steps.length - 1], /^Remember: This is a plan to prepare with, not a signal/);

  // the unmarked chart in Pre-trade mode gets the same two lines
  const bare = assess(sellAreaFacts({ analysisType: "pre-trade" }));
  assert.match(bare.next.cancel, /^If a candle closes above/);

  // a post-trade review of a chart with no trade keeps its old output
  const post = assess(sellAreaFacts({ analysisType: "post-trade" }));
  assert.equal(post.next.cancel, "");
  assert.equal(post.next.note, "");
});

test("a placed trade ignores any typed plan", () => {
  const facts = { ...eurusdSell(), analysisType: "pre-trade", plannedTrade: { entry: 1.2, stop: 1.3, target: 1.1 } };
  const result = assessTradePillars({ facts, area: eurusdArea, hasValidatedArea: true });
  assert.equal(result.snapshotTitle, "YOUR TRADE SO FAR:");
  assert.equal(result.next.cancel, "");
});

test("an entry a few pips from another key level still says so", () => {
  // 1.12900 is 3.9 pips from the key low 1.12861, within half a 10-pip candle
  const result = assess(planned(1.129, 1.1312, 1.1215));
  assert.ok(has(compilePillarItems(result.weaknesses), "It does sit next to the key level at 1.12861."));
});

test("a typed plan is scored from the same findings as its bullets", () => {
  const sound = assess(planned(1.131, 1.134, 1.124));
  assert.deepEqual(
    { ...sound.planSignals, rr: Math.round(sound.planSignals.rr * 10) / 10 },
    { entryTyped: true, trend: "with", area: "close", stop: "ok", target: "ok", rr: 2.3, riskPct: null }
  );
  assert.deepEqual(scoreFromPlan(sound.planSignals), { entry: 85, risk: 95 });

  // a stop that is too tight earns little and its ratio earns nothing
  const tight = assess(planned(1.131, 1.1315, 1.124));
  assert.equal(tight.planSignals.stop, "tight");
  assert.equal(tight.planSignals.rr, null);
  assert.deepEqual(scoreFromPlan(tight.planSignals), { entry: 85, risk: 65 });

  // a stop on the wrong side and an entry against the trend score badly
  const wrong = assess(planned(1.131, 1.128, 1.124));
  assert.equal(wrong.planSignals.stop, "wrong");
  assert.ok(scoreFromPlan(wrong.planSignals).risk < 45);

  const against = assess(planned(1.131, 1.128, 1.1515));
  assert.equal(against.planSignals.trend, "against");
  assert.ok(scoreFromPlan(against.planSignals).entry < 50);
});

test("an oversized position drags the planned risk score down", () => {
  const sensible = assess(planned(1.131, 1.134, 1.124, { riskInputs: { balance: 100000, lots: 0.5 } }));
  const reckless = assess(planned(1.131, 1.134, 1.124, { riskInputs: { balance: 1000, lots: 1 } }));
  assert.ok(scoreFromPlan(reckless.planSignals).risk < scoreFromPlan(sensible.planSignals).risk);
  assert.equal(sensible.planSignals.riskPct < 2, true);
});

test("unfilled boxes are never penalised and a plan without numbers has no plan score", () => {
  assert.equal(scoreFromPlan(null), null);
  // entry only: Entry Readiness is scored, Risk Plan keeps the chart-only score
  const entryOnly = scoreFromPlan(assess(planned(1.131, null, null)).planSignals);
  assert.ok(entryOnly.entry > 50);
  assert.equal(entryOnly.risk, null);
  // a target only: Risk Plan is scored, Entry Readiness keeps the chart-only score
  const targetOnly = scoreFromPlan(assess(planned(null, null, 1.124)).planSignals);
  assert.equal(targetOnly.entry, null);
  assert.ok(targetOnly.risk > 45);
  // nothing typed
  assert.equal(assess(sellAreaFacts({ analysisType: "pre-trade" })).planSignals, null);
});

test("the first-target skip rule is left out once price is already past that target", () => {
  // 2026-10-09 run: a sell with price already below the first target (here 1.12185)
  const past = assess(planned(1.131, 1.134, 1.124, { currentPrice: 1.121 }));
  assert.match(past.next.cancel, /^If a candle closes above 1\.13210, this sell idea is wrong\./);
  assert.ok(!/first take profit/.test(past.next.cancel));
  assert.match(past.next.cancel, /Then stand aside and wait for a fresh setup\.$/);
  // no price known: keep the rule
  const unknown = assess(planned(1.131, 1.134, 1.124, { currentPrice: null }));
  assert.match(unknown.next.cancel, /your first take profit/);
});

const bareChart = (analysisType) => ({
  instrument: "USDCAD",
  timeframe: "M15",
  direction: "bullish",
  analysisType,
  trade: { visible: false },
  currentPrice: 1.4187,
  risk: { stopShown: false, targetShown: false },
});

test("a chart with nothing marked still says what is missing for stop, target, risk and management", () => {
  const { weaknesses } = run(bareChart("post-trade"), { direction: "buy", authoritativeCenter: 1.41771 });
  assert.ok(has(weaknesses, "Exit: No stop loss or take profit is marked, because no trade is shown"));
  assert.ok(has(weaknesses, "Risk: Risk can't be checked yet: there is no stop loss or take profit to measure it from, and no account balance or lot size was entered."));
  assert.ok(has(weaknesses, "Trade management: No trade is shown, so trade management"));
});

test("a Pre-trade plan with nothing entered is not blamed for a missing stop, take profit, risk or management", () => {
  const { weaknesses, next } = run(bareChart("pre-trade"), { direction: "buy", authoritativeCenter: 1.41771 });
  assert.ok(!has(weaknesses, "Exit:"));
  assert.ok(!has(weaknesses, "Risk:"));
  assert.ok(!has(weaknesses, "Trade management:"));
  // what to do is still said, under Next action
  assert.match(next.management, /Plan ahead/);
});

test("risk names only what is actually missing when the stop and target are known", () => {
  const facts = { ...bareChart("post-trade"), risk: { stopShown: true, targetShown: true }, riskInputs: { balance: 5000, lots: null } };
  const { weaknesses } = run(facts, { direction: "buy", authoritativeCenter: 1.41771 });
  assert.ok(has(weaknesses, "Risk: Risk can't be checked yet: no lot size was entered."));
  assert.ok(!has(weaknesses, "Exit: No stop loss or take profit"));
});

test("with no entry, a level to watch anchors a suggested stop and take profits (Pre-trade)", () => {
  const facts = {
    ...withSwing(planFacts([1.12037, 1.1195, 1.1258, 1.1285, 1.1301], "bullish"), 1.11807, 1.12601),
    analysisType: "pre-trade",
    currentPrice: 1.12256,
  };
  const result = assessTradePillars({ facts, area: null, hasValidatedArea: false, watchLevel: 1.12037 });
  assert.match(result.next.exit, /^If price holds the watch level at 1\.12037 and you decide to buy from it: Stop loss: /);
  assert.match(result.next.exit, /Take profit/);
  assert.equal(result.geometry.kind, "plan");
  assert.equal(result.geometry.fromWatch, true);
  assert.equal(result.geometry.entry, 1.12037);
  assert.ok(result.geometry.stop < 1.12037);
  assert.ok(result.geometry.targets.every((price) => price > 1.12037));
});

test("a level to watch changes nothing in Post-trade, or when there is no level", () => {
  const facts = { ...planFacts([1.12037, 1.1195], "bullish"), analysisType: "post-trade" };
  const post = assessTradePillars({ facts, area: null, hasValidatedArea: false, watchLevel: 1.12037 });
  assert.equal(post.geometry, null);
  assert.doesNotMatch(post.next.exit, /watch level/);
  const pre = assessTradePillars({ facts: { ...facts, analysisType: "pre-trade" }, area: null, hasValidatedArea: false, watchLevel: null });
  assert.equal(pre.geometry, null);
});

test("a typed entry is never replaced by the level to watch", () => {
  const facts = {
    ...withSwing(planFacts([1.12037, 1.1195, 1.1258], "bullish"), 1.11807, 1.12601),
    analysisType: "pre-trade",
    currentPrice: 1.12256,
    plannedTrade: { entry: 1.1215 },
  };
  const result = assessTradePillars({ facts, area: null, hasValidatedArea: false, watchLevel: 1.12037 });
  assert.notEqual(result.geometry && result.geometry.fromWatch, true);
});

test("a Post-trade review with no trade on the chart still draws the suggested stop and take profits the text names", () => {
  const facts = {
    instrument: "EURUSD",
    direction: "bearish",
    analysisType: "post-trade",
    trade: { visible: false },
    executedOrder: null,
    risk: { stopShown: false, targetShown: false },
    selectorDiagnostics: levels([1.13907, 1.13524, 1.13714, 1.1311]),
  };
  const result = assessTradePillars({ facts, area: eurusdArea, hasValidatedArea: true });
  assert.match(result.next.exit, /^Stop loss: just above the key high at 1\.13714/);
  assert.equal(result.geometry.kind, "plan");
  assert.ok(Math.abs(result.geometry.stop - 1.13724) < 1e-9);
  assert.ok(result.geometry.targets.length > 0);
});

const gbpusdLivePlan = (liveLow) => ({
  instrument: "GBPUSD",
  direction: "bearish",
  analysisType: "pre-trade",
  trade: { visible: false },
  executedOrder: null,
  risk: {},
  currentPrice: 1.32735,
  plannedTrade: { entry: 1.3338, stop: 1.3355, target: 1.33 },
  selectorDiagnostics: {
    ...levels([1.33413, 1.34585]),
    inProgressPeriodInventory: [{ periodLabel: "Wednesday", high: 1.33548, low: liveLow }],
  },
});
const gbpusdArea = { direction: "sell", authoritativeCenter: 1.33413 };

test("today's unfinished low can be the next key low for a take profit", () => {
  const { weaknesses, next } = run(gbpusdLivePlan(1.3322), gbpusdArea);
  assert.ok(has(weaknesses, "Planned take profit at 1.33000 is beyond the next key low (1.33220)."));
  assert.match(next.exit, /Consider taking some profit at the next key low \(1\.33220\)\./);
});

test("today's unfinished high is used for the suggested stop but never for the entry area", () => {
  const facts = { ...gbpusdLivePlan(1.3322), plannedTrade: {} };
  assert.deepEqual(collectStructuralLevels(facts), [1.33413, 1.34585]);
  assert.deepEqual(collectStructuralLevels(facts, { includeInProgress: true }), [1.3322, 1.33413, 1.33548, 1.34585]);
  const { next } = run(facts, gbpusdArea);
  assert.match(next.exit, /^Stop loss: just above the key high at 1\.33548/);
});

test("a suggested stop clears the entry area as well as the typed entry", () => {
  const facts = {
    instrument: "GBPUSD",
    direction: "bearish",
    analysisType: "pre-trade",
    trade: { visible: false },
    executedOrder: null,
    risk: {},
    volatility: { avgRange: 0.0012 },
    plannedTrade: { entry: 1.3338 },
    selectorDiagnostics: {
      ...levels([1.33586, 1.3443, 1.34585]),
      inProgressPeriodInventory: [{ periodLabel: "Wednesday", high: 1.33548, low: 1.32692 }],
    },
  };
  const area = { direction: "sell", authoritativeCenter: 1.33586, zoneLow: 1.33586, zoneHigh: 1.33586 };
  const { next } = run(facts, area);
  // today's high (1.33548) is below the area, so it cannot protect a sell that only fills above the area
  assert.match(next.exit, /Stop loss: about 1\.3360\d, past the entry zone/);
  assert.doesNotMatch(next.exit, /1\.33548/);
});

test("a price far from unmatched market data is not quoted as the distance from the entry", () => {
  const planned = { entry: 1.3338, stop: 1.3355, target: 1.33 };
  const facts = {
    instrument: "GBPUSD",
    direction: "bearish",
    analysisType: "pre-trade",
    trade: { visible: false },
    executedOrder: null,
    risk: {},
    currentPrice: 1.3077,
    plannedTrade: planned,
    selectorDiagnostics: levels([1.33413, 1.34585]),
  };
  const area = { direction: "sell", authoritativeCenter: 1.33413 };
  const trusted = assessTradePillars({ facts, area, hasValidatedArea: true });
  assert.ok(trusted.snapshot.some((line) => line.startsWith("Price is now 1.30770")));
  const distrusted = assessTradePillars({ facts: { ...facts, priceUnreliable: true }, area, hasValidatedArea: true });
  assert.ok(!distrusted.snapshot.some((line) => line.startsWith("Price is now")));
});

// ETCUSD H4, 2026-11-23: a six-letter coin code was read as a currency pair, so a 0.13 stop was "1316 pips" and 0.3 lots
// "would risk $3,949 (26% of your account)". Coins are priced in dollars per coin, not in pips of a currency pair.
test("six-letter coin codes are not forex pairs: no pips and no made-up dollar risk", () => {
  for (const code of ["ETCUSD", "DOTUSD", "SOLUSD", "ADAUSD", "BCHUSD", "BNBUSD", "TRXUSD", "UNIUSD", "APTUSD", "SUIUSD", "FILUSD", "XLMUSD", "POLUSD"]) {
    assert.match(priceDistance(0.1316, code).text, /^\$[\d.,]+ per coin$/, `${code} is dollars per coin`);
    assert.equal(estimateRiskUsd({ symbol: code, lots: 0.3, distance: 0.13, price: 6.3 }), null, `${code} has no FX risk figure`);
    assert.equal(typicalSpread(code), 0);
    assert.equal(minimumStopFloor(code), 0);
  }
  assert.equal(priceDistance(0.017, "DOTUSD").text, "$0.017 per coin", "a small coin keeps its small digits");
  assert.equal(priceDistance(0.0028, "XLMUSD").text, "$0.0028 per coin");
  assert.equal(priceDistance(1234.56, "BTCUSD").text, "$1,234.6 per coin");
  assert.equal(priceDistance(0.1316, "ETCUSD").text, "$0.13 per coin");
  // real currency pairs are unchanged
  assert.equal(priceDistance(0.0013, "EURUSD").text, "13 pips");
  assert.ok(estimateRiskUsd({ symbol: "EURUSD", lots: 0.3, distance: 0.0013, price: 1.1 }).amount > 0);
  assert.equal(priceDistance(0.0013, "UNKNOWN").text !== "", true);
});

// XLMUSD H4, 2026-11-23: "(0.0028 pts)" on a coin worth 13 cents read like a pip count, and the risk line asked for an account
// balance and lot size that the trader had already entered. Coins show dollars per coin and say why no dollar risk is given.
test("coin risk wording: dollars per coin, and no request for a balance and lot size that cannot help", () => {
  const facts = {
    instrument: "XLMUSD",
    direction: "bearish",
    analysisType: "pre-trade",
    trade: { visible: false },
    executedOrder: null,
    risk: {},
    riskInputs: { balance: 15000, lots: 0.3 },
    volatility: { avgRange: 0.0028 },
    activeEntryAreas: [{ direction: "sell", authoritativeCenter: 0.1428, rank: 1 }],
    selectorDiagnostics: {
      structuralCandidates: [{ price: 0.1428 }, { price: 0.1526 }, { price: 0.1198 }],
      fibonacci: { swingHigh: 0.1752, swingLow: 0.1198 },
    },
  };
  const { next } = assessTradePillars({ facts, area: { direction: "sell", authoritativeCenter: 0.1428 }, hasValidatedArea: true });
  assert.match(next.risk, /you risk \$[\d.]+ per coin to make \$[\d.]+ per coin/);
  assert.match(next.risk, /Dollar risk is not worked out for coins/);
  assert.doesNotMatch(next.risk, /Add your account balance and lot size/);
  assert.doesNotMatch(next.risk, /pips|points/);
  // a currency pair keeps its request
  const fx = assessTradePillars({
    facts: { ...facts, instrument: "EURUSD", riskInputs: {}, volatility: { avgRange: 0.001 }, activeEntryAreas: [{ direction: "sell", authoritativeCenter: 1.13097, rank: 1 }], selectorDiagnostics: levels([1.13097, 1.1337, 1.12861]) },
    area: { direction: "sell", authoritativeCenter: 1.13097 },
    hasValidatedArea: true,
  });
  assert.match(fx.next.risk, /Add your account balance and lot size/);
});

test("order lines that could not be measured are given as about, with no reward-to-risk figure", () => {
  const facts = eurusdSell();
  facts.executedOrder.targetPrice = 1.1264;
  facts.executedOrder.approximate = true;
  facts.risk.targetShown = true;
  const result = assessTradePillars({ facts, area: eurusdArea, hasValidatedArea: true });
  const text = JSON.stringify(result);

  assert.doesNotMatch(text, /times your risk\)/);
  assert.doesNotMatch(text, /pips from your entry/);
  assert.match(text, /Sell entered at about 1\.13640\./);
  assert.match(text, /Stop loss at about 1\.13890\./);
  assert.match(text, /Take profit at about 1\.12640\./);
  assert.match(text, /estimated from lines with no printed price/);
  assert.match(text, /Your take profit is further from your entry than your stop loss\./);
});

test("structured typed stop/target fill chart order gaps and loss exit is managed", () => {
  const facts = {
    instrument: "GBPUSD",
    direction: "bearish",
    analysisType: "post-trade",
    trade: { visible: true, outcome: "loss", direction: "buy" },
    executedOrder: { direction: "buy", entryPrice: 1.3450 },
    structuredTrade: { hasAny: true, direction: "buy", outcome: "loss", entryPrice: 1.3450, stopLoss: 1.3410, takeProfit: 1.3530, exitPrice: 1.3412 },
    plannedTrade: { entry: 1.3450, stop: 1.3410, target: 1.3530 },
    currentPrice: 1.279,
    risk: { stopShown: false, targetShown: false },
    selectorDiagnostics: levels([1.2700, 1.2850, 1.3530]),
    entryTrigger: { found: false, candlesChecked: 48 },
  };
  const result = assessTradePillars({ facts, area: { direction: "buy", authoritativeCenter: 1.2700 }, hasValidatedArea: true });
  const strengths = compilePillarItems(result.strengths);
  const weaknesses = compilePillarItems(result.weaknesses);
  const all = [...strengths, ...weaknesses, ...result.snapshot].join("\n");
  assert.doesNotMatch(all, /No stop loss or take profit|No stop loss marked|No take profit marked|Trade management not shown/);
  assert.match(all, /Stop loss at 1\.34100/);
  assert.match(all, /Take profit at 1\.35300/);
  assert.match(all, /2\.0 times your risk/);
  assert.match(all, /close to your stop loss/);
  assert.match(result.snapshot.join("\n"), /Outcome: loss, exit at 1\.34120/);
});

test("round2 pillars exit wins current price and exact AUDJPY prices", () => {
  const facts={instrument:"AUDJPY",direction:"bearish",analysisType:"post-trade",trade:{visible:true,direction:"sell"},executedOrder:{direction:"sell",entryPrice:111.616,stopPrice:111.717,targetPrice:110.879,approximate:true},structuredTrade:{hasAny:true,direction:"sell",outcome:"open",entryPrice:111.62,stopLoss:111.73,takeProfit:110.92,exitPrice:111.19,userPriceText:{entryPrice:"111.62",stopLoss:"111.73",takeProfit:"110.92",exitPrice:"111.19"}},currentPrice:111.5,risk:{stopShown:true,targetShown:true},selectorDiagnostics:levels([110.9,111.8]),entryTrigger:{found:false,candlesChecked:48}};
  const result=assessTradePillars({facts,area:{direction:"sell",authoritativeCenter:111.62},hasValidatedArea:true});
  const all=[...compilePillarItems(result.strengths),...compilePillarItems(result.weaknesses),...result.snapshot].join("\n");
  assert.match(all,/111\.62/); assert.match(all,/111\.73/); assert.match(all,/110\.92/);
  assert.doesNotMatch(all,/111\.616|111\.717|110\.879|Price is now 111\.500/);
  assert.match(all,/\+43 pips/);
  assert.equal(result.geometry.entry,111.62); assert.equal(result.geometry.stop,111.73); assert.deepEqual(result.geometry.targets,[110.92]);
});
test("round2 pillars EURUSD exit 118.2 pips 4.92R not current", () => {
  const facts={instrument:"EURUSD",direction:"bearish",analysisType:"post-trade",trade:{visible:true,direction:"sell"},executedOrder:{direction:"sell",entryPrice:1.13576,stopPrice:1.13838},structuredTrade:{hasAny:true,direction:"sell",outcome:"open",entryPrice:1.1359,stopLoss:1.1383,exitPrice:1.12408,userPriceText:{entryPrice:"1.1359",stopLoss:"1.1383",exitPrice:"1.12408"}},currentPrice:1.13354,risk:{stopShown:true,targetShown:false},selectorDiagnostics:levels([1.121,1.139]),entryTrigger:{found:false,candlesChecked:48}};
  const result=assessTradePillars({facts,area:{direction:"sell",authoritativeCenter:1.1359},hasValidatedArea:true});
  const all=[...compilePillarItems(result.strengths),...compilePillarItems(result.weaknesses),...result.snapshot].join("\n");
  assert.match(all,/\+118\.2 pips \(\+4\.92R\)/);
  assert.doesNotMatch(all,/1\.13576|1\.13838|Price is now 1\.13354/);
});
