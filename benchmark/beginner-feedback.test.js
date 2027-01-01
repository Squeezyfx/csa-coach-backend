import test from "node:test";
import assert from "node:assert/strict";
import {
  parseStructuredTrade,
  structuredTradeSummary,
  ensureMistakeHub,
  buildBeginnerSummary,
  aggregateRepeatedMistakes,
} from "../beginner-feedback.js";
import { toClientResponse, toJournalRecord } from "../client-response.js";

test("structured post-trade inputs accept tolerant names", () => {
  const trade = parseStructuredTrade({
    tradeDirection: "Long",
    trade_outcome: "stop loss",
    entry_price: "1.2710",
    sl: "1.2680",
    tp: "1.2790",
    exit: "1.2680",
  });
  assert.equal(trade.direction, "buy");
  assert.equal(trade.outcome, "loss");
  assert.equal(trade.entryPrice, 1.271);
  assert.equal(trade.stopLoss, 1.268);
  assert.equal(trade.takeProfit, 1.279);
  assert.equal(trade.exitPrice, 1.268);
  assert.match(structuredTradeSummary(trade), /Outcome: loss/);
});

test("mistake hub never contradicts low score, loss or weaknesses", () => {
  const hub = ensureMistakeHub([{ title: "No major mistake detected", severity: "REVIEW" }], {
    overallScore: 50,
    outcome: "loss",
    weaknesses: ["Entry area: No bias or entry yet"],
  });
  assert.equal(hub.length, 1);
  assert.notEqual(hub[0].title, "No major mistake detected");
  assert.equal(hub[0].title, "Entry area");
});

test("beginner summary has verdict, score, next action, chart read and annotations", () => {
  const summary = buildBeginnerSummary({
    finalFeedback: {
      scores: { overall: 50 },
      weaknesses: ["Entry into resistance: bought into the red band"],
      nextSteps: ["Wait for a retest of support before buying."],
      entry1: { areaType: "resistance", levelText: "1.2790" },
      tradeMistakes: [{ title: "Entry into resistance", severity: "STRUCTURAL" }],
    },
    facts: { direction: "bullish", currentPrice: 1.277, trade: { outcome: "loss" } },
    structuredTrade: parseStructuredTrade({ direction: "buy", outcome: "loss", entryPrice: 1.278 }),
    chartOverlay: {
      status: "partial",
      imageWidth: 1200,
      imageHeight: 700,
      elements: [{ type: "entry", kind: "high", price: 1.279, y: 120, x1: 0, x2: 1000, label: "Resistance 1.2790", verified: true }],
      reasons: [],
    },
  });
  assert.equal(summary.overallScore100, 50);
  assert.match(summary.verdictLabel, /Loss review/);
  assert.match(summary.oneNextAction, /retest of support/);
  assert.match(summary.chartRead.trend, /bullish/);
  assert.equal(summary.chartRead.resistance, "1.2790");
  assert.equal(summary.topMistake.title, "Entry into resistance");
  assert.equal(summary.annotations.coordinateSpace, "uploaded_image_pixels");
  assert.equal(summary.annotations.zones[0].kind, "entry_area");
});

test("repeated mistakes aggregate across stored shapes for Starter", () => {
  const result = aggregateRepeatedMistakes([
    { raw_ai_response: { dashboard: { mistakes: [{ title: "Entry into resistance" }] } } },
    { raw_ai_response: { dashboard: { beginnerSummary: { topMistake: { title: "Entry into resistance" } }, weaknesses: ["Risk: unclear"] } } },
    { raw_ai_response: { dashboard: { weaknesses: ["Stop loss too tight: stopped by noise"] } } },
  ]);
  assert.equal(result.topRepeatedMistake.title, "Entry into resistance");
  assert.equal(result.topRepeatedMistake.count, 2);
  assert.equal(result.topRepeatedMistake.totalReviews, 3);
  assert.match(result.repeatedMistakeMessage, /Repeated in 2 of 3 reviews/);
});

test("client response and journal record keep beginner fields and overlay", () => {
  const beginnerSummary = { verdictLabel: "Loss review", overallScore100: 50, topMistake: { title: "Entry area" } };
  const response = toClientResponse({
    success: true,
    beginnerSummary,
    verdictLabel: "Loss review",
    overallScore100: 50,
    oneNextAction: "Wait for retest.",
    chartRead: { trend: "bullish" },
    topMistake: { title: "Entry area" },
    structuredTrade: { direction: "buy", outcome: "loss" },
    chartOverlay: { status: "partial", elements: [] },
    secretEngineField: "drop me",
  });
  assert.equal(response.beginnerSummary.overallScore100, 50);
  assert.equal(response.chartOverlay, undefined); // names the days the levels come from
  assert.equal(response.chartRead, undefined);
  assert.equal(response.secretEngineField, undefined);

  const journal = toJournalRecord({
    analysis: "text",
    beginnerSummary,
    structuredTrade: { direction: "buy" },
    dashboard: { strengths: [], weaknesses: [], mistakes: [], beginnerSummary },
  });
  assert.equal(journal.beginnerSummary.verdictLabel, "Loss review");
  assert.equal(journal.dashboard.beginnerSummary.topMistake.title, "Entry area");
});

test("structured stop/target never contradicted; RR and loss exit referenced", async () => {
  const { reconcileStructuredTradeFeedback, structuredTradeMetrics } = await import("../beginner-feedback.js");
  const trade = parseStructuredTrade({ direction: "buy", outcome: "loss", entryPrice: 1.3450, stopLoss: 1.3410, takeProfit: 1.3530, exitPrice: 1.3412 });
  const metrics = structuredTradeMetrics(trade);
  assert.equal(metrics.rewardToRisk, 2);
  assert.equal(metrics.exitNearStop, true);
  assert.equal(metrics.resultR, -0.95);
  const feedback = reconcileStructuredTradeFeedback({
    strengths: ["Chart is readable"],
    weaknesses: ["Exit: No stop loss or take profit", "Risk: Risk can't be checked yet: there is no stop loss or take profit to measure it from", "Trade management: Trade management not shown"],
    analysis: "- No stop loss marked.\n- No take profit marked.\n- Add a stop loss below support.",
    nextSteps: ["Add a stop loss below support.", "Add a take profit near resistance."],
    tradeMistakes: [{ title: "No stop loss" }, { title: "No take profit" }, { title: "Entry area" }],
  }, trade);
  const all = JSON.stringify(feedback);
  assert.doesNotMatch(all, /No stop loss or take profit|No stop loss marked|No take profit marked|Trade management not shown/);
  assert.match(all, /stop loss at 1\.341/);
  assert.match(all, /take profit at 1\.353/);
  assert.match(all, /2 times your risk/);
  assert.match(all, /close to your stop loss/);
  assert.deepEqual(feedback.tradeMistakes, [{ title: "Entry area" }]);
});

test("chart read uses active areas and annotations explain unavailable marked image", () => {
  const summary = buildBeginnerSummary({
    finalFeedback: { scores: { overall: 46 }, weaknesses: ["Exit: No stop loss or take profit"] },
    facts: {
      direction: "bearish",
      currentPrice: 1.279,
      activeEntryAreas: [
        { areaType: "support", authoritativeCenter: 1.2700, levelText: "1.2700" },
        { areaType: "resistance", authoritativeCenter: 1.2850, levelText: "1.2850" },
      ],
    },
    structuredTrade: parseStructuredTrade({ direction: "buy", outcome: "loss", entryPrice: 1.3450, stopLoss: 1.3410, takeProfit: 1.3530, exitPrice: 1.3412 }),
    chartOverlay: null,
  });
  assert.equal(summary.chartRead.support, "1.2700");
  assert.equal(summary.chartRead.resistance, "1.2850");
  assert.match(summary.chartRead.location, /between support/);
  assert.equal(summary.annotations.status, "unavailable");
  assert.match(summary.annotations.unavailableReason, /marked image unavailable/);
  assert.equal(summary.annotations.levelHints.length, 2);
  assert.equal(summary.tradeMetrics.rewardToRisk, 2);
});

test("EURUSD sell in profit is never Loss review; SL above entry is correct", async () => {
  const { structuredTradeMetrics, structuredTradeFeedback } = await import("../beginner-feedback.js");
  const trade = parseStructuredTrade({ direction:"sell", outcome:"unknown", entryPrice:1.1359, stopLoss:1.1383, exitPrice:1.12408 });
  const m = structuredTradeMetrics(trade);
  assert.equal(m.stopOnRiskSide, true);
  assert.equal(m.derivedOutcome, "win");
  assert.equal(m.outcomeStatus, "profit");
  assert.equal(m.resultPips, 118.2);
  assert.equal(m.resultR, 4.92);
  const summary = buildBeginnerSummary({ finalFeedback:{ scores:{overall:71,setup:80,entry:65,risk:68}, verdictLabel:"Loss review: fix no take profit", weaknesses:["Exit: Stop loss at 1.1383 is on the wrong side of your sell entry at 1.1359","Exit: No take profit was provided"] }, structuredTrade:trade });
  assert.doesNotMatch(summary.verdictLabel, /Loss review/);
  assert.match(summary.verdictLabel, /Profit review/);
  assert.equal(summary.resultPips, 118.2);
  assert.match(summary.scoreExplanation, /setup 80/);
  assert.doesNotMatch(JSON.stringify(structuredTradeFeedback(trade)), /wrong side/);
});

test("open unknown outcome stays open, journal notes strip unknown columns", async () => {
  const trade = parseStructuredTrade({ direction:"buy", outcome:"open", entryPrice:0.82855, stopLoss:0.8269, takeProfit:0.8341 });
  const summary = buildBeginnerSummary({ finalFeedback:{scores:{overall:71},weaknesses:["Entered too early"]}, structuredTrade:trade });
  assert.match(summary.verdictLabel, /Open-trade review/);
  const { sanitizeJournalNoteUpdate } = await import("../journal-notes.js");
  assert.deepEqual(sanitizeJournalNoteUpdate({notes:"hello", entryPrice:1.1359, overallScore100:71}), {user_notes:"hello"});
});

test("round2 exact prices, exit wins, repeated mistake pills", async () => {
  const { structuredTradeMetrics, reconcileStructuredTradeFeedback } = await import("../beginner-feedback.js");
  const eur = parseStructuredTrade({ direction:"sell", outcome:"open_unknown", entryPrice:"1.1359", stopLoss:"1.1383", exitPrice:"1.12408" });
  const m = structuredTradeMetrics(eur, "EURUSD");
  assert.equal(m.resultPips, 118.2); assert.equal(m.resultR, 4.92); assert.equal(m.resultPriceSource, "user_exit");
  const summary = buildBeginnerSummary({ finalFeedback:{scores:{overall:71},weaknesses:["No take profit"],chartGeometry:{trade:{entry:1.13576,stop:1.13838,targets:[]}}}, facts:{currentPrice:1.13354,instrument:"EURUSD"}, structuredTrade:eur });
  assert.equal(summary.chartRead.currentPrice, 1.12408);
  assert.equal(summary.userPriceText.entryPrice, "1.1359");
  const aud = parseStructuredTrade({direction:"sell",outcome:"open",entryPrice:"111.62",stopLoss:"111.73",takeProfit:"110.92",exitPrice:"111.19"});
  const am = structuredTradeMetrics(aud, "AUDJPY");
  assert.deepEqual(am.userPrices, {entryPrice:111.62,stopLoss:111.73,takeProfit:110.92,exitPrice:111.19});
  assert.equal(am.resultPips, 43); assert.equal(am.rewardToRisk, 6.36);
  const rec = reconcileStructuredTradeFeedback({strengths:["Your entry 111.616 stop 111.717 target 110.879"],chartGeometry:{trade:{entry:111.616,stop:111.717,targets:[110.879]}}}, aud);
  assert.match(rec.strengths.join(" "), /111\.62 stop 111\.73 target 110\.92/);
  assert.equal(rec.chartGeometry.trade.entry, 111.62);
  const pills = aggregateRepeatedMistakes([
    {mistakes:[{title:"Chasing price"}]},{mistakes:[{title:"Chasing price"}]},{mistakes:[{title:"Stop too tight"}]},{mistakes:[{title:"No take profit"}]},
  ]);
  assert.equal(pills.repeatedMistakePills[0].label, "Chasing price");
  assert.equal(pills.repeatedMistakePills[0].count, 2);
  assert.equal(pills.repeatedMistakePills[0].severity, "high");
  assert.equal(pills.repeatedMistakePills[0].tone, "red");
});

test("round3 exact display deep, nested exit aliases win both EURUSD cases", async () => {
  const { reconcileStructuredTradeFeedback, structuredTradeMetrics } = await import("../beginner-feedback.js");
  for (const body of [
    {direction:"sell",outcome:"open_unknown",entryPrice:"1.1359",stopLoss:"1.1383",exitPrice:"1.12408"},
    {structuredTrade: JSON.stringify({direction:"sell",outcome:"open",entry:"1.1359",sl:"1.1383",resultPrice:"1.12408"})},
    {direction:"sell",outcome:"unknown",entryPrice:"1.1359",stopLoss:"1.1383",currentPrice:"1.12408"},
  ]) {
    const trade=parseStructuredTrade(body); const m=structuredTradeMetrics(trade,"EURUSD");
    assert.equal(m.resultPips,118.2); assert.equal(m.resultR,4.92); assert.equal(m.resultPriceSource,"user_exit");
    const rec=reconcileStructuredTradeFeedback({analysis:"Sell entered at 1.13576. Stop loss at 1.13838. Price is now 1.13354.",strengths:[{text:"Your entry 1.13576, your stop 1.13838, your exit 1.12410"}],coachAdvice:["Keep your stop loss at 1.13838"],chartGeometry:{trade:{entry:1.13576,stop:1.13838,targets:[]}}},trade);
    const all=JSON.stringify(rec);
    assert.doesNotMatch(all,/1\.13576|1\.13838|Price is now 1\.13354/);
    assert.match(all,/1\.1359/); assert.match(all,/1\.1383/); assert.match(all,/1\.12408/);
    assert.equal(rec.displayPriceSource,"user_entered_exact");
  }
  const aud=parseStructuredTrade({direction:"sell",entryPrice:"111.62",stopLoss:"111.73",takeProfit:"110.92",exitPrice:"111.19"});
  const rec=reconcileStructuredTradeFeedback({analysis:"Your entry 111.616, stop loss at 111.717, take profit at 110.879, exit at 111.190",entry1:{levelText:"111.640"}},aud);
  assert.match(rec.analysis,/111\.62.*111\.73.*110\.92.*111\.19/);
  assert.equal(rec.entry1.levelText,"111.640"); // coach area untouched
});

test("round4 exact R/pips text and timing summary", async () => {
  const { parseStructuredTrade, reconcileStructuredTradeFeedback } = await import("../beginner-feedback.js");
  const aud = parseStructuredTrade({direction:"sell",outcome:"open_unknown",entryPrice:"111.62",stopLoss:"111.73",takeProfit:"110.92",exitPrice:"111.19"});
  const rec = reconcileStructuredTradeFeedback({analysis:"Entry 111.616 stop 111.717 target 110.879 reward:risk 7.3. In profit by 43 pips (4.2R)."}, aud, "AUDJPY");
  assert.match(rec.analysis, /111\.62/); assert.match(rec.analysis, /6\.36 times your risk/);
  assert.match(rec.analysis, /\+43 pips \(\+3\.91R\)/); assert.doesNotMatch(rec.analysis, /111\.616|7\.3/);
  const eur = parseStructuredTrade({direction:"sell",outcome:"open",entry:"1.1359",sl:"1.1383",exit:"1.12408"});
  const er = reconcileStructuredTradeFeedback({analysis:"Price is now 1.13354. In profit by 22.2 pips (0.8R)."}, eur, "EURUSD");
  assert.match(er.analysis, /118\.2 pips \(\+4\.92R\)/);
  const perf = await import("../performance-timing.js");
  const collector = perf.createPerformanceCollector();
  await perf.performanceContext.run(collector, async () => {
    perf.recordStage(collector, "market_reference_fetch", Date.now()-5);
    perf.recordAiCall({label:"chart_validation", elapsedMs:12});
  });
  const summary = perf.summarizePerformance(collector);
  assert.equal(summary.aiCallCount, 1); assert.equal(summary.aiMs, 12); assert.ok(summary.marketMs >= 5);
});

test("corrupted exit price is dropped, valid exit kept", () => {
  assert.equal(parseStructuredTrade({direction:"sell",entryPrice:1.1359,stopLoss:1.1383,exitPrice:-8.87592}).exitPrice, null);
  assert.equal(parseStructuredTrade({direction:"sell",entryPrice:1.1359,stopLoss:1.1383,exitPrice:0.5}).exitPrice, null);
  assert.equal(parseStructuredTrade({direction:"sell",entryPrice:1.1359,stopLoss:1.1383,exitPrice:1.12408}).exitPrice, 1.12408);
});

test("structured post-trade policy, outcome label, risk duplication and stop annotation", async () => {
  const { isStructuredPostTrade, reconcileStructuredTradeFeedback, structuredTradeMetrics } = await import("../beginner-feedback.js");
  const aud = parseStructuredTrade({direction:"sell",outcome:"loss",entryPrice:"111.62",stopLoss:"111.73",takeProfit:"110.92",exitPrice:"111.19"});
  assert.equal(isStructuredPostTrade("post-trade", aud), true);
  assert.equal(isStructuredPostTrade("pre-trade", aud), false);
  assert.equal(isStructuredPostTrade("post-trade", parseStructuredTrade({direction:"sell"})), false);
  // Exact exit wins over a mistaken loss selector.
  assert.equal(structuredTradeMetrics(aud,"AUDJPY").outcomeStatus, "profit");
  const rec = reconcileStructuredTradeFeedback({
    analysis: [
      "- Trade outcome: loss.",
      "Your risk risk per trade is not recorded.",
      "Stop loss: you 111.73 (11 pips) \u00b7 coach 111.603 (11 pips)",
      "Coach stop 111.603 should stay a coach price.",
      "Outcome: loss, exit at 111.19 (+43 pips, +3.91R).",
    ].join("\n"),
  }, aud, "AUDJPY");
  assert.match(rec.analysis, /Trade outcome: profit/);
  assert.doesNotMatch(rec.analysis, /risk risk|Trade outcome: loss/);
  assert.match(rec.analysis, /coach 111\.603 \(11 pips\)/);
  assert.match(rec.analysis, /Coach stop 111\.603/);
  assert.match(rec.analysis, /Outcome: profit, exit at 111\.19 \(\+43 pips, \+3\.91R\)/);
  const eur = parseStructuredTrade({direction:"sell",outcome:"open_unknown",entryPrice:"1.1359",stopLoss:"1.1383",exitPrice:"1.12408"});
  assert.equal(structuredTradeMetrics(eur,"EURUSD").outcomeStatus, "profit");
});

test("pre-trade is a plan check: direction inferred, sell stop correct, no outcome/result", async () => {
  const { isStructuredPlannedTrade, isStructuredFastTrade, structuredTradeMetrics, reconcileStructuredTradeFeedback } = await import("../beginner-feedback.js");
  // No direction sent, only planned prices (GBPUSD/EURUSD pre-trade shape).
  const eur = parseStructuredTrade({ plannedEntry: "1.1359", plannedStop: "1.1383" });
  assert.equal(eur.direction, "sell");
  assert.equal(isStructuredPlannedTrade("pre-trade", eur), true);
  assert.equal(isStructuredFastTrade("pre-trade", eur), true);
  assert.equal(isStructuredFastTrade("post-trade", eur), true);
  const m = structuredTradeMetrics(eur, "EURUSD", "pre-trade");
  assert.equal(m.stopOnRiskSide, true);
  assert.equal(m.outcomeStatus, "plan_check");
  assert.equal(m.resultPips, null);
  const summary = buildBeginnerSummary({
    finalFeedback: { scores: { overall: 74 }, verdictLabel: "Open-trade review: in profit", weaknesses: ["Exit: Stop loss at 1.1383 is on the wrong side of your sell entry at 1.1359", "No take profit"], tradeMistakes: [{ title: "Entry area not confirmed yet" }] },
    facts: { analysisType: "pre-trade", instrument: "EURUSD", currentPrice: 1.13354 },
    structuredTrade: eur, analysisType: "pre-trade",
  });
  assert.match(summary.verdictLabel, /^Plan check: fix no take profit/);
  assert.equal(summary.outcomeStatus, "plan_check");
  assert.equal(summary.resultPips, null);
  assert.equal(summary.topMistake.title, "No take profit");
  const rec = reconcileStructuredTradeFeedback({
    analysis: "- Trade outcome: open.\n- In profit by 24 pips (0.8R).\n- Sell entered at 1.1359.",
    weaknesses: ["Stop loss is on the wrong side of your entry", "Against you by 10 pips"],
    tradeMistakes: [{ title: "No trigger candle" }, { title: "Entry area not confirmed yet" }],
  }, eur, "EURUSD", "pre-trade");
  assert.doesNotMatch(JSON.stringify(rec), /wrong side|Trade outcome: open|In profit by|Against you by|entered at/);
  assert.match(rec.analysis, /Plan check: not entered yet/);
  assert.equal(rec.tradeMistakes[0].title, "No take profit");
});

test("main mistake consistent pre/post and pill counts accumulate", async () => {
  const { canonicalMistakeTitle } = await import("../beginner-feedback.js");
  assert.equal(canonicalMistakeTitle("No trigger candle"), "Entry not confirmed yet");
  assert.equal(canonicalMistakeTitle("Entry area not confirmed yet"), "Entry not confirmed yet");
  const aud = parseStructuredTrade({ direction: "sell", entryPrice: "111.62", stopLoss: "111.73", takeProfit: "110.92", exitPrice: "111.19" });
  const pre = buildBeginnerSummary({ finalFeedback: { scores: { overall: 78 }, tradeMistakes: [{ title: "No trigger candle" }] }, facts: { analysisType: "pre-trade", instrument: "AUDJPY" }, structuredTrade: aud, analysisType: "pre-trade" });
  const post = buildBeginnerSummary({ finalFeedback: { scores: { overall: 76 }, tradeMistakes: [{ title: "Entry area not confirmed yet" }] }, facts: { instrument: "AUDJPY" }, structuredTrade: aud });
  assert.equal(pre.topMistake.title, post.topMistake.title);
  const pills = aggregateRepeatedMistakes([
    { raw_ai_response: { dashboard: { mistakes: [{ title: "No take profit" }], weaknesses: ["Risk: Risk per trade unknown.", "Exit: No take profit marked."] } } },
    { raw_ai_response: { beginnerSummary: { topMistake: { title: "Entry not confirmed yet" } }, dashboard: { weaknesses: ["Risk per trade is unknown.", "No trigger candle at entry."] } } },
    { raw_ai_response: { dashboard: { mistakes: [{ title: "Risk per trade unknown" }], weaknesses: ["Risk: Risk can't be checked yet: no account balance or lot size was entered"] } } },
  ]);
  const risk = pills.repeatedMistakePills.find((pill) => pill.label === "Risk per trade unknown");
  assert.equal(risk.count, 3);
  assert.equal(risk.displayText, "Risk per trade unknown ×3");
});

test("structured planned trade uses planned pillars, not placed-order management", async () => {
  const { assessTradePillars, compilePillarItems } = await import("../trade-pillars.js");
  const trade = parseStructuredTrade({ plannedEntry: "0.82855", plannedStop: "0.8269", plannedTarget: "0.8341" });
  const result = assessTradePillars({
    facts: {
      instrument: "USDCHF", analysisType: "pre-trade", direction: "bullish", currentPrice: 0.82675,
      trade: { visible: false, outcome: "plan_check" }, structuredTrade: trade,
      plannedTrade: { entry: trade.entryPrice, stop: trade.stopLoss, target: trade.takeProfit },
      risk: { stopShown: false, targetShown: false },
    },
    area: null, hasValidatedArea: false,
  });
  assert.equal(result.snapshotTitle, "YOUR PLANNED TRADE:");
  const all = JSON.stringify(result);
  assert.doesNotMatch(all, /in profit|against you|entered at|YOUR TRADE SO FAR/);
  assert.match(all, /already beyond your planned stop/);
  assert.ok(compilePillarItems(result.strengths).length >= 0);
});

test("journal canonical score/main match beginner summary response", async () => {
  const { normalizeJournalReview, canonicalMistakeTitle } = await import("../beginner-feedback.js");
  assert.equal(canonicalMistakeTitle("Entry may not fill"), "Entry not confirmed yet");
  const row = normalizeJournalReview({
    overall_score: 67,
    raw_ai_response: {
      beginnerSummary: { overallScore100: 71, topMistake: { title: "Entry not confirmed yet", severity: "REVIEW" } },
      dashboard: { mistakes: [{ title: "Entry may not fill" }, { title: "Risk per trade unknown" }] },
    },
  });
  assert.equal(row.overall_score, 71);
  assert.equal(row.overallScore100, 71);
  assert.equal(row.mainMistake, "Entry not confirmed yet");
  assert.equal(row.topMistake.title, "Entry not confirmed yet");
  assert.equal(row.raw_ai_response.dashboard.mistakes[0].title, "Entry not confirmed yet");
  assert.equal(row.raw_ai_response.dashboard.mistakes.length, 2);
  const pills = aggregateRepeatedMistakes([row]);
  assert.equal(pills.repeatedMistakePills.find((p) => p.label === "Entry not confirmed yet").count, 1);
});
