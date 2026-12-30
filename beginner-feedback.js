/**
 * Beginner-friendly review summary helpers.
 *
 * Pure functions only: structured post-trade inputs, a plain-English summary
 * (verdict / score / one next action / chart read), a mistake hub that never
 * contradicts a low score or a loss, repeated-mistake aggregation across
 * journal reviews, and a beginner annotation payload derived from the
 * existing chart overlay. Nothing here fabricates levels: every price shown
 * comes from analysis data the engine already produced.
 */

const cleanText = (value) => String(value ?? "").trim();
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export function parseTradePrice(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(String(value).replace(/,/g, "").trim());
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function normalizeTradeDirection(value) {
  const text = cleanText(value).toLowerCase();
  if (["buy", "long", "bullish", "bought"].includes(text)) return "buy";
  if (["sell", "short", "bearish", "sold"].includes(text)) return "sell";
  return null;
}

export function normalizeTradeOutcome(value) {
  const text = cleanText(value).toLowerCase().replace(/[\s-]+/g, "_");
  if (["win", "won", "winner", "profit", "take_profit", "tp"].includes(text)) return "win";
  if (["loss", "lost", "loser", "stop_loss", "stopped_out", "sl"].includes(text)) return "loss";
  if (["breakeven", "break_even", "be", "scratch"].includes(text)) return "breakeven";
  if (["open", "unknown", "open_unknown", "still_open", "running"].includes(text)) return "open";
  return null;
}

const firstPresent = (body, keys) => {
  for (const key of keys) {
    if (body && body[key] !== undefined && body[key] !== null && cleanText(body[key]) !== "") return body[key];
  }
  return "";
};

/**
 * Accept structured post-trade inputs under tolerant field names so the
 * frontend can send direction/outcome/entry/stop/target/exit without
 * breaking older clients that only send plannedEntry/plannedStop/plannedTarget.
 */
export function parseStructuredTrade(body = {}) {
  let source = isObject(body) ? body : {};
  // Frontend variants have sent the same fields nested / JSON-encoded.
  for (const key of ["structuredTrade", "structured_trade", "tradeDetails", "trade_details"]) {
    let nested = source[key];
    if (typeof nested === "string") { try { nested = JSON.parse(nested); } catch { nested = null; } }
    if (isObject(nested)) source = { ...nested, ...source };
  }
  const trade = {
    direction: normalizeTradeDirection(firstPresent(source, ["direction", "tradeDirection", "trade_direction", "side", "plannedDirection", "planned_direction", "preTradeDirection", "bias"])),
    outcome: normalizeTradeOutcome(firstPresent(source, ["outcome", "tradeOutcome", "trade_outcome", "result"])),
    entryPrice: parseTradePrice(firstPresent(source, ["entryPrice", "entry_price", "entry", "plannedEntry", "planned_entry"])),
    stopLoss: parseTradePrice(firstPresent(source, ["stopLoss", "stop_loss", "stop", "plannedStop", "planned_stop", "sl"])),
    takeProfit: parseTradePrice(firstPresent(source, ["takeProfit", "take_profit", "target", "plannedTarget", "planned_target", "tp"])),
    exitPrice: parseTradePrice(firstPresent(source, ["exitPrice", "exit_price", "exit", "closePrice", "close_price", "resultPrice", "result_price", "currentExitPrice", "exitCurrentPrice", "priceNow", "currentPrice"])),
  };
  // Pre-trade clients may send only planned entry/stop/target with no
  // direction. Infer it from stop/target side; assuming "buy" made a correct
  // sell stop (above entry) read as "wrong side".
  if (!trade.direction && trade.entryPrice) {
    const stopSide = trade.stopLoss && trade.stopLoss !== trade.entryPrice ? (trade.stopLoss > trade.entryPrice ? "sell" : "buy") : null;
    const targetSide = trade.takeProfit && trade.takeProfit !== trade.entryPrice ? (trade.takeProfit < trade.entryPrice ? "sell" : "buy") : null;
    if (stopSide && targetSide && stopSide !== targetSide) trade.direction = null;
    else trade.direction = stopSide || targetSide || null;
    if (trade.direction) trade.directionInferred = true;
  }
  // Exit sanity: corrupted fields (negative, or >25% from entry) are dropped, never used for pips/R.
  if (trade.exitPrice && trade.entryPrice && Math.abs(trade.exitPrice-trade.entryPrice)/trade.entryPrice > 0.25) { trade.invalidExitPrice = trade.exitPrice; trade.exitPrice = null; }
  trade.userPriceText = {
    entryPrice: trade.entryPrice ? cleanText(firstPresent(source, ["entryPrice", "entry_price", "entry", "plannedEntry", "planned_entry"])).replace(/,/g, "") : null,
    stopLoss: trade.stopLoss ? cleanText(firstPresent(source, ["stopLoss", "stop_loss", "stop", "plannedStop", "planned_stop", "sl"])).replace(/,/g, "") : null,
    takeProfit: trade.takeProfit ? cleanText(firstPresent(source, ["takeProfit", "take_profit", "target", "plannedTarget", "planned_target", "tp"])).replace(/,/g, "") : null,
    exitPrice: trade.exitPrice ? cleanText(firstPresent(source, ["exitPrice", "exit_price", "exit", "closePrice", "close_price", "resultPrice", "result_price", "currentExitPrice", "exitCurrentPrice", "priceNow", "currentPrice"])).replace(/,/g, "") : null,
  };
  if (trade.invalidExitPrice) trade.userPriceText.exitPrice = null;
  trade.hasAny = Object.values(trade).some((value) => value !== null && value !== false && typeof value !== "object");
  return trade;
}

export function structuredTradeSummary(trade, analysisType = "") {
  if (!trade?.hasAny) return "";
  const parts = [];
  const planned = cleanText(analysisType).toLowerCase() === "pre-trade";
  if (trade.direction) parts.push(`Direction: ${trade.direction}`);
  if (planned) parts.push("Plan check only: this trade has not been entered yet");
  else if (trade.outcome) parts.push(`Outcome: ${trade.outcome}`);
  if (trade.entryPrice) parts.push(`Entry: ${trade.userPriceText?.entryPrice || trade.entryPrice}`);
  if (trade.stopLoss) parts.push(`Stop loss: ${trade.userPriceText?.stopLoss || trade.stopLoss}`);
  if (trade.takeProfit) parts.push(`Take profit: ${trade.userPriceText?.takeProfit || trade.takeProfit}`);
  if (!planned && trade.exitPrice) parts.push(`Exit: ${trade.userPriceText?.exitPrice || trade.exitPrice}`);
  return parts.length ? `Trader-provided ${planned ? "planned trade" : "trade"} details — ${parts.join("; ")}.` : "";
}


export function isStructuredPostTrade(analysisType, trade) {
  return cleanText(analysisType).toLowerCase() === "post-trade" &&
    Boolean(trade?.direction && trade?.entryPrice && (trade?.stopLoss || trade?.takeProfit || trade?.exitPrice));
}

export function isStructuredPlannedTrade(analysisType, trade) {
  return cleanText(analysisType).toLowerCase() === "pre-trade" &&
    Boolean(trade?.entryPrice && (trade?.stopLoss || trade?.takeProfit));
}

// Trader-typed prices are authoritative in both modes, so extra vision
// readers add latency without changing the plan/trade being judged.
export function isStructuredFastTrade(analysisType, trade) {
  return isStructuredPostTrade(analysisType, trade) || isStructuredPlannedTrade(analysisType, trade);
}

export const isPreTradeMode = (analysisType) => cleanText(analysisType).toLowerCase() === "pre-trade";

export function structuredTradeMetrics(trade, symbol = "", analysisType = "") {
  if (!trade?.hasAny) return null;
  const planned = isPreTradeMode(analysisType);
  const { direction, outcome, entryPrice: entry, stopLoss: stop, takeProfit: target } = trade;
  // A plan has no exit/result yet, even if a stale/current price was sent.
  const exit = planned ? null : trade.exitPrice;
  const isSell = direction === "sell";
  const stopOnRiskSide = entry && stop ? (isSell ? stop > entry : stop < entry) : null;
  const targetOnProfitSide = entry && target ? (isSell ? target < entry : target > entry) : null;
  const riskDistance = stopOnRiskSide ? Math.abs(entry - stop) : null;
  const rewardDistance = targetOnProfitSide ? Math.abs(target - entry) : null;
  const rewardToRisk = riskDistance && rewardDistance ? Math.round((rewardDistance / riskDistance) * 100) / 100 : null;
  const near = (level) => exit && level ? Math.abs(exit - level) <= Math.max(entry * 0.0002, riskDistance ? riskDistance * 0.15 : 0) : false;
  const exitNearStop = near(stop);
  const exitNearTarget = near(target);
  const exitNearEntry = near(entry);
  const resultDistance = direction && entry && exit ? (isSell ? entry - exit : exit - entry) : null;
  const code = cleanText(symbol || trade?.symbol || trade?.instrument).toUpperCase().replace(/[^A-Z0-9]/g, "");
  const pipSize = code.includes("JPY") || (!code && entry && entry > 20 && entry < 1000) ? 0.01 : 0.0001;
  const resultPips = resultDistance !== null ? Math.round((resultDistance / pipSize) * 10) / 10 : null;
  const resultR = resultDistance !== null && riskDistance
    ? Math.round((resultDistance / riskDistance) * 100) / 100
    : null;
  // Exact entry/exit prices are the source of truth: a stale or mistaken
  // outcome selector (or the words "stop loss" in notes) must never turn a
  // profitable exit into a loss, or vice versa.
  const derivedOutcome = planned ? "planned" : resultDistance !== null
    ? Math.abs(resultDistance) <= Math.max(entry * 0.0002, riskDistance ? riskDistance * 0.05 : 0) ? "breakeven"
      : resultDistance > 0 ? "win" : "loss"
    : outcome && outcome !== "open" ? outcome : "open";
  const outcomeStatus = planned ? "plan_check" : derivedOutcome === "win" ? "profit" : derivedOutcome;
  return {
    direction, outcome: planned ? null : outcome, planned, analysisType: planned ? "pre-trade" : cleanText(analysisType) || null,
    entryPrice: entry, stopLoss: stop, takeProfit: target, exitPrice: exit,
    stopOnRiskSide, targetOnProfitSide, riskDistance, rewardDistance, rewardToRisk,
    exitNearStop, exitNearTarget, exitNearEntry, resultR, resultPips, resultDistance, derivedOutcome, outcomeStatus,
    userPrices: { entryPrice: entry, stopLoss: stop, takeProfit: target, exitPrice: exit },
    userPriceText: trade.userPriceText ? { ...trade.userPriceText, exitPrice: planned ? null : trade.userPriceText.exitPrice } : { entryPrice: entry ? String(entry) : null, stopLoss: stop ? String(stop) : null, takeProfit: target ? String(target) : null, exitPrice: exit ? String(exit) : null },
    resultPrice: exit,
    resultPriceSource: exit ? "user_exit" : null,
  };
}

export function structuredTradeFeedback(trade, symbol = "", analysisType = "") {
  const m = structuredTradeMetrics(trade, symbol, analysisType);
  if (!m) return { strengths: [], weaknesses: [], nextSteps: [], metrics: null };
  const strengths = [];
  const weaknesses = [];
  const nextSteps = [];
  const rrText = m.rewardToRisk !== null ? `${Number(m.rewardToRisk.toFixed(2))} times your risk` : null;
  const px = (key, value) => m.userPriceText?.[key] || value;
  if (m.stopLoss && m.takeProfit) {
    const line = `Exit: You provided a stop loss at ${px("stopLoss", m.stopLoss)} and take profit at ${px("takeProfit", m.takeProfit)}${rrText ? `, so planned reward was ${rrText}` : ""}.`;
    if (m.rewardToRisk !== null && m.rewardToRisk < 1.5) {
      weaknesses.push(`${line} Aim for at least 1.5 times your risk before entering.`);
      nextSteps.push("Next trade, only enter if the target offers at least 1.5 times the stop distance.");
    } else {
      strengths.push(line);
    }
  } else if (m.stopLoss) {
    strengths.push(`Exit: You provided a stop loss at ${px("stopLoss", m.stopLoss)}, so downside was defined.`);
    weaknesses.push("Exit: No take profit was provided, so planned reward could not be judged.");
    nextSteps.push("Next trade, set the take profit before entry so reward-to-risk is clear.");
  } else if (m.takeProfit) {
    strengths.push(`Exit: You provided a take profit at ${px("takeProfit", m.takeProfit)}, so the target was defined.`);
    weaknesses.push("Exit: No stop loss was provided, so risk was not defined.");
    nextSteps.push("Next trade, set the stop loss before entry and do not widen it.");
  }
  if (m.stopLoss && m.stopOnRiskSide === false) weaknesses.push(`Exit: Stop loss at ${px("stopLoss", m.stopLoss)} is on the wrong side of your ${m.direction || "trade"} entry at ${px("entryPrice", m.entryPrice)}; check the numbers.`);
  if (m.takeProfit && m.targetOnProfitSide === false) weaknesses.push(`Exit: Take profit at ${px("takeProfit", m.takeProfit)} is on the wrong side of your ${m.direction || "trade"} entry at ${px("entryPrice", m.entryPrice)}; check the numbers.`);

  if (m.resultPips !== null) {
    const sign = m.resultPips > 0 ? "+" : "";
    const line = `Result so far: ${sign}${m.resultPips} pips${m.resultR !== null ? ` (${sign}${m.resultR}R)` : ""} from your entry ${px("entryPrice", m.entryPrice)} to your exit ${px("exitPrice", m.exitPrice)}.`;
    (m.derivedOutcome === "loss" ? weaknesses : strengths).push(line);
  }
  if (m.derivedOutcome === "loss" && m.exitNearStop) {
    strengths.push(`Trade management: You exited at ${px("exitPrice", m.exitPrice)}, close to your stop loss at ${px("stopLoss", m.stopLoss)}, so the loss stayed close to plan${m.resultR !== null ? ` (${m.resultR}R)` : ""}.`);
    nextSteps.push("Keep honouring the stop; fix entry location/confirmation next trade rather than widening risk.");
  } else if (m.derivedOutcome === "win" && m.exitNearTarget) {
    strengths.push(`Trade management: You exited at ${px("exitPrice", m.exitPrice)}, close to your take profit at ${px("takeProfit", m.takeProfit)}, so the plan was followed through${m.resultR !== null ? ` (${m.resultR}R)` : ""}.`);
  } else if (m.outcome && m.outcome !== "open") {
    const line = `Trade management: This ${m.direction || "trade"} closed as a ${m.derivedOutcome}${m.exitPrice ? ` at ${px("exitPrice", m.exitPrice)}` : ""}${m.resultR !== null ? ` (${m.resultR}R)` : ""}; compare the exit with your stop ${px("stopLoss", m.stopLoss) ?? "not provided"} and target ${px("takeProfit", m.takeProfit) ?? "not provided"}.`;
    (m.derivedOutcome === "loss" ? weaknesses : strengths).push(line);
  } else if (m.exitPrice) {
    strengths.push(`Trade management: Exit recorded at ${px("exitPrice", m.exitPrice)}, so management can be reviewed against your stop and target.`);
  }
  if (m.planned) {
    const planify = (line) => line
      .replace(/^Exit: You provided a stop loss/, "Plan: Your planned stop loss")
      .replace(/^Exit: You provided a take profit/, "Plan: Your planned take profit")
      .replace(/^Exit: No take profit was provided/, "Plan: No take profit was planned")
      .replace(/^Exit: No stop loss was provided/, "Plan: No stop loss was planned")
      .replace(/^Exit: Stop loss/, "Plan: Planned stop loss")
      .replace(/^Exit: Take profit/, "Plan: Planned take profit")
      .replace(/so downside was defined/, "so planned downside is defined")
      .replace(/so the target was defined/, "so the planned target is defined")
      .replace(/so planned reward was/, "so planned reward is");
    return { strengths: strengths.map(planify), weaknesses: weaknesses.map(planify), nextSteps, metrics: m };
  }
  return { strengths, weaknesses, nextSteps, metrics: m };
}

const contradictsStructured = (text, trade, analysisType = "") => {
  const t = cleanText(text).toLowerCase();
  if (!t) return false;
  const m = structuredTradeMetrics(trade, "", analysisType);
  if (m?.stopOnRiskSide && /stop loss.*wrong side|stop.*wrong side/.test(t)) return true;
  if (m?.targetOnProfitSide && /take profit.*wrong side|target.*wrong side/.test(t)) return true;
  if (m && m.derivedOutcome !== "loss" && /loss review|losing trade|this loss|closed as a loss/.test(t)) return true;
  if (trade?.stopLoss && trade?.takeProfit && /no stop loss or take profit|no stop loss marked|no take profit marked|no stop loss$|no take profit$/.test(t)) return true;
  if (trade?.stopLoss && /no stop loss|stop loss.*not (marked|shown|provided)|without a stop|add a stop loss|first add a stop/.test(t)) return true;
  if (trade?.takeProfit && /no take profit|take profit.*not (marked|shown|provided)|without a (take profit|target)|reward is unknown|no target|add a take profit/.test(t)) return true;
  if ((trade?.stopLoss || trade?.takeProfit) && /risk can't be checked yet:.*no stop loss or take profit|there is no stop loss or take profit to measure/.test(t)) return true;
  if ((trade?.outcome || trade?.exitPrice) && /trade management not shown|nothing on the chart shows how you managed|no trade is shown, so trade management/.test(t)) return true;
  // Plan check: never an open/entered trade, never in profit/against you.
  if (isPreTradeMode(analysisType) && /trade outcome:\s*(open|win|loss|profit|breakeven)|outcome:\s*(open|win|loss|profit|breakeven)|\bin profit\b|\bagainst you\b|open-trade review|loss review|profit review|entered at|exit recorded|closed as/.test(t)) return true;
  return false;
};

const sanitizeText = (text, trade, feedback, analysisType = "") => {
  let out = String(text ?? "");
  if (!trade?.hasAny) return out;
  out = out.split("\n").map((line) => {
    if (!contradictsStructured(line, trade, analysisType)) return line;
    if (isPreTradeMode(analysisType) && /trade outcome:|outcome:|in profit|against you|entered at/i.test(line) && !/wrong side/i.test(line)) return line; // exactify rewrites to plan-check wording
    if (/no stop loss marked/i.test(line) && trade.stopLoss) return line.replace(/.*no stop loss marked\.?/i, `- Stop loss you provided: ${trade.userPriceText?.stopLoss || trade.stopLoss}.`);
    if (/no take profit marked/i.test(line) && trade.takeProfit) return line.replace(/.*no take profit marked\.?/i, `- Take profit you provided: ${trade.userPriceText?.takeProfit || trade.takeProfit}.`);
    if (/add a stop loss/i.test(line) && trade.stopLoss) return line.replace(/add a stop loss[^.]*\.?/i, `Keep your stop loss at ${trade.userPriceText?.stopLoss || trade.stopLoss} unless the level proves it wrong.`);
    if (/add a take profit/i.test(line) && trade.takeProfit) return line.replace(/add a take profit[^.]*\.?/i, `Keep your take profit at ${trade.userPriceText?.takeProfit || trade.takeProfit} or take partial profit at the nearest key level.`);
    return feedback.weaknesses[0] || feedback.strengths[0] || line;
  }).join("\n");
  return out;
};

/**
 * Safety net: trader-typed structured levels must never be contradicted by
 * chart-marking language elsewhere in the feedback.
 */
export function reconcileStructuredTradeFeedback(feedback = {}, trade = null, symbol = "", analysisType = "") {
  if (!trade?.hasAny || !isObject(feedback)) return feedback;
  const planned = isPreTradeMode(analysisType);
  const structured = structuredTradeFeedback(trade, symbol, analysisType);
  const cleanList = (items, additions) => {
    const kept = (Array.isArray(items) ? items : []).map((item) => typeof item === "string" ? exactify(item) : item).filter((item) => !contradictsStructured(typeof item === "string" ? item : item?.title || item?.text || item?.summary, trade, analysisType));
    for (const addition of additions) if (!kept.some((item) => cleanText(item).toLowerCase() === addition.toLowerCase())) kept.push(addition);
    return kept;
  };
  const out = { ...feedback };
  const geometryTrade = feedback.chartGeometry?.trade || {};
  const exactPairs = [
    [geometryTrade.entry, trade.userPriceText?.entryPrice || trade.entryPrice],
    [geometryTrade.stop, trade.userPriceText?.stopLoss || trade.stopLoss],
    [geometryTrade.targets?.[0], trade.userPriceText?.takeProfit || trade.takeProfit],
    [geometryTrade.exit, trade.userPriceText?.exitPrice || trade.exitPrice],
  ].filter(([from,to]) => from && to && Number(from) !== Number(to));
  const exactTextFor = (key) => trade.userPriceText?.[key] || (trade[key] ? String(trade[key]) : null);
  const exactify = (value) => {
    if (typeof value !== "string") return value;
    let text = value;
    for (const [from,to] of exactPairs) {
      const variants = new Set([String(from), Number(from).toFixed(5), Number(from).toFixed(4), Number(from).toFixed(3), Number(from).toFixed(2)]);
      for (const variant of variants) text = text.replace(new RegExp(`(?<![0-9.])${variant.replace(".", "\\.")}(?![0-9])`, "g"), String(to));
    }
    // Context-labelled user prices are exact even when snapped value was not
    // present in chartGeometry (analysis/coachAdvice/entry-comparison text).
    const labelled = [
      [/(\b(?:your|the)?\s*(?:sell|buy)?\s*entry(?: price)?(?: was| at| is|:)?\s*)(\d+(?:\.\d+)?)/gi, "entryPrice"],
      [/(\bentered at\s*)(\d+(?:\.\d+)?)/gi, "entryPrice"],
      [/(\b(?:your\s*)?stop(?: loss)?(?: was| at| is|:)?\s*)(\d+(?:\.\d+)?)/gi, "stopLoss"],
      [/(\b(?:your\s*)?take profit(?: was| at| is|:)?\s*)(\d+(?:\.\d+)?)/gi, "takeProfit"],
      [/(\b(?:your\s*)?target(?: was| at| is|:)?\s*)(\d+(?:\.\d+)?)/gi, "takeProfit"],
      [/(\b(?:your\s*)?exit(?: price)?(?: was| at| is|:)?\s*)(\d+(?:\.\d+)?)/gi, "exitPrice"],
      [/(\bexited at\s*)(\d+(?:\.\d+)?)/gi, "exitPrice"],
    ];
    for (const [regex,key] of labelled) {
      const exact = exactTextFor(key);
      if (exact) text = text.replace(regex, (m,prefix,price,offset,full) => {
        // Coach/framework/planned levels are not the trader's prices, even
        // when close (e.g. coach stop 111.603 beside user stop 111.73).
        if (/\b(?:coach|framework|planned)(?:'s)?\s*$/i.test(full.slice(Math.max(0, offset - 24), offset))) return m;
        return Math.abs(Number(price)-Number(trade[key])) <= Math.max(Number(trade[key])*0.002, 0.002) ? `${prefix}${exact}` : m;
      });
    }
    if (trade.exitPrice) {
      const exactExit = exactTextFor("exitPrice");
      text = text.replace(/\bPrice is now\s+\d+(?:\.\d+)?/gi, `Result price (your exit) is ${exactExit}`);
    }
    const metrics = structured.metrics;
    if (metrics?.outcomeStatus) {
      text = text.replace(/\b(Trade outcome:\s*)(?:win|loss|profit|breakeven|open(?: or unknown|_or_unknown)?)\b/gi, `$1${metrics.outcomeStatus}`);
      text = text.replace(/\b(Outcome:\s*)(?:win|loss|profit|breakeven)\b/gi, `$1${metrics.outcomeStatus}`);
    }
    if (metrics?.rewardToRisk !== null && metrics?.rewardToRisk !== undefined) {
      text = text.replace(/\b(reward(?::risk|[- ]to[- ]risk|[- ]risk)?\s*(?:is|was|:)?\s*)\d+(?:\.\d+)?\s*(?:x|times)?/gi, `$1${metrics.rewardToRisk} times your risk`);
      text = text.replace(/\b(\d+(?:\.\d+)?)\s*(?:x|times)\s+(?:your\s+)?risk\b/gi, (m,v)=>Math.abs(Number(v)-metrics.rewardToRisk)>0.05?`${metrics.rewardToRisk} times your risk`:m);
    }
    if (metrics?.resultPips !== null && metrics?.resultPips !== undefined) {
      const sign = metrics.resultPips > 0 ? "+" : "";
      text = text.replace(/\b(?:in profit|against you)(?: by)?\s*[+-]?\d+(?:\.\d+)?\s*pips(?:\s*\([+-]?\d+(?:\.\d+)?R\))?/gi,
        `${metrics.resultPips >= 0 ? "In profit" : "Against you"} by ${sign}${metrics.resultPips} pips${metrics.resultR !== null ? ` (${sign}${metrics.resultR}R)` : ""}`);
      // Only result parentheticals are corrected. A stop-distance note such
      // as "coach 111.603 (11 pips)" must not become the trade result.
      text = text.split("\n").map((line) =>
        /\b(?:outcome|result|in profit|against you|exit)\b/i.test(line)
          ? line.replace(/\([+-]?\d+(?:\.\d+)?\s*pips(?:,\s*[+-]?\d+(?:\.\d+)?R)?\)/gi,
              `(${sign}${metrics.resultPips} pips${metrics.resultR !== null ? `, ${sign}${metrics.resultR}R` : ""})`)
          : line
      ).join("\n");
    }
    if (planned) {
      text = text
        .replace(/\bTrade outcome:\s*(?:open(?: or unknown|_or_unknown)?|win|loss|profit|breakeven|plan_check)\b[^.\n]*/gi, "Plan check: not entered yet")
        .replace(/\bOutcome:\s*(?:open(?: or unknown|_or_unknown)?|win|loss|profit|breakeven|plan_check)\b[^.\n]*/gi, "Plan check: not entered yet")
        .replace(/\b(?:open-trade|loss|profit) review\b/gi, "Plan check")
        .replace(/\bentered at\b/gi, "planned entry at")
        .replace(/(?<!not )\bentered\b/gi, "planned")
        .replace(/\bIn profit by\s*[+-]?\d+(?:\.\d+)?\s*pips(?:\s*\([+-]?\d+(?:\.\d+)?R\))?/gi, "Planned reward is measured from your planned entry to your planned target")
        .replace(/\bAgainst you by\s*[+-]?\d+(?:\.\d+)?\s*pips(?:\s*\([+-]?\d+(?:\.\d+)?R\))?/gi, "Planned risk is measured from your planned entry to your planned stop")
        .replace(/\bin profit\b/gi, "towards your planned target")
        .replace(/\bagainst you\b/gi, "towards your planned stop")
        .replace(/\bYOUR TRADE SO FAR:/g, "YOUR PLANNED TRADE:")
        .replace(/\bexit recorded\b/gi, "planned exit");
    }
    text = text.replace(/\brisk\s+risk\b/gi, "risk").replace(/\byour risk your risk\b/gi, "your risk");
    return text;
  };
  const exactifyDeep = (value, key = "") => {
    if (["coachPrices","entry1","entry2","entry3","narrativeLock","selectorDiagnostics","diagnostics","userPriceText","displayPrices","structuredTrade","tradeMetrics"].includes(key)) return value;
    if (typeof value === "string") return exactify(value);
    if (Array.isArray(value)) return value.map((item) => exactifyDeep(item, key));
    if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k,v]) => [k, exactifyDeep(v,k)]));
    return value;
  };
  out.strengths = cleanList(feedback.strengths, structured.strengths);
  out.weaknesses = cleanList(feedback.weaknesses, structured.weaknesses);
  out.nextSteps = cleanList(feedback.nextSteps, structured.nextSteps);
  const canonicalMistakes = (items) => {
    const mapped = (Array.isArray(items) ? items : [])
      .filter((item) => !contradictsStructured(item?.title || item, trade, analysisType))
      .map((item) => isObject(item) ? { ...item, title: canonicalMistakeTitle(item.title || item.name || "") } : canonicalMistakeTitle(item))
      .filter((item) => (typeof item === "string" ? item : item.title));
    const deduped = [...new Map(mapped.map((item) => [(typeof item === "string" ? item : item.title).toLowerCase(), item])).values()];
    const top = deriveTopMistake({ mistakes: deduped, structuredTrade: trade });
    if (top && (top.title === "No stop loss" || top.title === "No take profit") && !deduped.some((item) => (typeof item === "string" ? item : item.title) === top.title)) {
      deduped.unshift(isObject(deduped[0]) || !deduped.length ? { title: top.title, severity: top.severity } : top.title);
    } else if (top && deduped.length) {
      const idx = deduped.findIndex((item) => (typeof item === "string" ? item : item.title) === top.title);
      if (idx > 0) deduped.unshift(deduped.splice(idx, 1)[0]);
    }
    return deduped;
  };
  if (Array.isArray(feedback.tradeMistakes)) out.tradeMistakes = canonicalMistakes(feedback.tradeMistakes);
  if (Array.isArray(feedback.mistakes)) out.mistakes = canonicalMistakes(feedback.mistakes);
  for (const key of ["analysis", "summary", "nextAction", "riskComment", "todaysLesson"]) {
    if (typeof feedback[key] === "string") out[key] = exactify(sanitizeText(feedback[key], trade, structured, analysisType));
  }
  if (Array.isArray(feedback.coachAdvice)) out.coachAdvice = feedback.coachAdvice.map((item) => exactify(sanitizeText(item, trade, structured, analysisType)));
  if (Array.isArray(feedback.tradeSnapshot)) out.tradeSnapshot = feedback.tradeSnapshot.map((item) => exactify(sanitizeText(item, trade, structured, analysisType)));
  if (feedback.chartGeometry?.trade) {
    out.chartGeometry = { ...feedback.chartGeometry, trade: { ...feedback.chartGeometry.trade,
      entry: trade.entryPrice ?? feedback.chartGeometry.trade.entry,
      stop: trade.stopLoss ?? feedback.chartGeometry.trade.stop,
      targets: trade.takeProfit ? [trade.takeProfit] : feedback.chartGeometry.trade.targets,
      exit: planned ? null : trade.exitPrice ?? feedback.chartGeometry.trade.exit,
      userPrices: structured.metrics?.userPrices || null,
      userPriceText: structured.metrics?.userPriceText || null,
      coachPrices: null, // snapped chart-read prices are internal only; never a display source
    }};
  }
  if (isObject(feedback.riskManagement) && typeof feedback.riskManagement.summary === "string" && contradictsStructured(feedback.riskManagement.summary, trade, analysisType)) {
    out.riskManagement = { ...feedback.riskManagement, summary: structured.strengths[0] || structured.weaknesses[0] || feedback.riskManagement.summary };
  }
  const deep = exactifyDeep(out);
  deep.structuredTrade = trade;
  deep.tradeMetrics = structured.metrics;
  deep.displayPrices = structured.metrics?.userPriceText || null;
  deep.displayPriceSource = "user_entered_exact";
  return deep;
}

export function exactifyStructuredFeedbackDeep(value, trade = null, symbol = "", analysisType = "") {
  if (!trade?.hasAny) return value;
  return reconcileStructuredTradeFeedback(isObject(value) ? value : { value }, trade, symbol, analysisType);
}

const NO_MISTAKE_TITLES = new Set([
  "no major mistake detected",
  "no executed-trade mistake confirmed",
  "no major mistake",
]);

export function isNoMistakeTitle(title) {
  return NO_MISTAKE_TITLES.has(cleanText(title).toLowerCase());
}

function mistakeTitle(item) {
  if (typeof item === "string") return cleanText(item);
  if (isObject(item)) return cleanText(item.title || item.name || item.tag || item.label || item.summary || item.detail);
  return "";
}

function weaknessTitle(weakness) {
  const text = cleanText(typeof weakness === "string" ? weakness : weakness?.title || weakness?.summary || weakness?.detail);
  if (!text) return "";
  // "Entry area: No bias or entry yet" -> "Entry area" reads as a mistake title.
  const head = text.split(/[:—–-]/)[0].trim();
  const title = head.length >= 4 && head.length <= 60 ? head : text.slice(0, 60).trim();
  return title.charAt(0).toUpperCase() + title.slice(1);
}

// One name for the same mistake in pre-trade, post-trade and the journal,
// so the main mistake and pill counts do not drift between runs.
export function canonicalMistakeTitle(title) {
  const t = cleanText(title);
  const low = t.toLowerCase();
  if (!t) return "";
  if (/no take profit|no target|reward (is )?unknown|target not (planned|provided|marked)/.test(low)) return "No take profit";
  if (/no stop loss|no stop\b|stop not (planned|provided|marked)/.test(low)) return "No stop loss";
  if (/risk per trade (is )?unknown|risk can'?t be checked|risk unknown|account balance|lot size/.test(low) && /risk/.test(low)) return "Risk per trade unknown";
  if (/no trigger|no confirmation|not confirmed|entered too early|early entry|entry before|before price reached|no clear trigger|entry may not fill|may not fill|fill (is )?not confirmed/.test(low)) return "Entry not confirmed yet";
  if (/against the trend|against trend/.test(low)) return "Against the trend";
  if (/stop.*(too tight|inside|too close)|tight stop/.test(low)) return "Stop inside a key level";
  if (/target (past|beyond|too far)|take profit.*beyond/.test(low)) return "Target past a key level";
  if (/chasing|fomo/.test(low)) return "Chasing price";
  if (/late entry|entered late/.test(low)) return "Late entry";
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function deriveTopMistake({ mistakes = [], tradeMistakes = [], weaknesses = [], outcome = null, overallScore = null, structuredTrade = null } = {}) {
  // Missing stop/target is deterministic from typed prices and must be the
  // same main mistake pre- and post-trade, not whichever AI label came first.
  if (structuredTrade?.entryPrice && structuredTrade?.takeProfit && !structuredTrade?.stopLoss) return { title: "No stop loss", severity: "REVIEW" };
  if (structuredTrade?.entryPrice && structuredTrade?.stopLoss && !structuredTrade?.takeProfit) return { title: "No take profit", severity: "REVIEW" };

  const fromMistakes = [...(Array.isArray(tradeMistakes) ? tradeMistakes : []), ...(Array.isArray(mistakes) ? mistakes : [])]
    .map((item) => ({ title: canonicalMistakeTitle(mistakeTitle(item)), severity: cleanText(item?.severity || item?.tag || "REVIEW").toUpperCase() || "REVIEW" }))
    .filter((item) => item.title && !isNoMistakeTitle(item.title) && item.title !== "Risk per trade unknown");
  if (fromMistakes.length) return fromMistakes[0];

  const weaknessTitles = (Array.isArray(weaknesses) ? weaknesses : [])
    .map((w) => { const raw = typeof w === "string" ? w : w?.title || w?.text || ""; const canon = canonicalMistakeTitle(raw); return canon && canon !== cleanText(raw) ? canon : weaknessTitle(w); })
    .filter((title) => title && title !== "Risk per trade unknown");
  const fromWeakness = weaknessTitles.find((title) => !/^(exit|risk|entry area|trade management)$/i.test(title)) || weaknessTitles[0];
  if (fromWeakness) return { title: fromWeakness.length <= 60 ? fromWeakness : weaknessTitle(fromWeakness), severity: "REVIEW" };

  if (outcome === "loss") return { title: "Losing trade needs a clearer entry plan", severity: "REVIEW" };
  if (Number.isFinite(Number(overallScore)) && Number(overallScore) < 70) {
    return { title: "Setup was not ready yet", severity: "REVIEW" };
  }
  return null;
}

/**
 * The hub must never say only "No major mistake detected" when the score is
 * low, the trade lost, or weaknesses exist — that contradiction is what made
 * the Starter result feel broken in the UX test.
 */
export function ensureMistakeHub(items = [], context = {}) {
  const list = (Array.isArray(items) ? items : [])
    .map((item) => ({
      title: canonicalMistakeTitle(mistakeTitle(item)),
      severity: cleanText(item?.severity || item?.tag || "REVIEW").toUpperCase() || "REVIEW",
      tag: cleanText(item?.severity || item?.tag || "REVIEW").toUpperCase() || "REVIEW",
      label: cleanText(item?.severity || item?.tag || "REVIEW").toUpperCase() || "REVIEW",
      detail: cleanText(item?.detail || ""),
      correction: cleanText(item?.correction || ""),
      summary: cleanText(item?.summary || ""),
    }))
    .filter((item) => item.title);
  const real = list.filter((item) => !isNoMistakeTitle(item.title));
  const structuredTop = (context.structuredTrade?.entryPrice && (!context.structuredTrade?.stopLoss || !context.structuredTrade?.takeProfit))
    ? deriveTopMistake(context) : null;
  if (real.length) {
    const deduped = [...new Map(real.map((item) => [item.title.toLowerCase(), item])).values()];
    if (structuredTop && !deduped.some((item) => item.title === structuredTop.title)) {
      return [{ ...structuredTop, tag: structuredTop.severity, label: structuredTop.severity, detail: "", correction: "", summary: "" }, ...deduped].slice(0, 5);
    }
    return deduped.slice(0, 5);
  }

  const score = Number(context.overallScore);
  const needsMistake =
    context.outcome === "loss" ||
    (Number.isFinite(score) && score < 70) ||
    (Array.isArray(context.weaknesses) && context.weaknesses.length > 0) ||
    (Array.isArray(context.tradeMistakes) && context.tradeMistakes.length > 0);
  if (!needsMistake) return list.slice(0, 5);

  const top = deriveTopMistake(context);
  return top ? [{ ...top, tag: top.severity, label: top.severity, detail: "", correction: "", summary: "" }] : list.slice(0, 5);
}

function areaText(area) {
  if (!area) return null;
  if (typeof area === "string") return cleanText(area) || null;
  const text = cleanText(area.levelText || area.zoneText || area.label || area.priceText);
  if (text) return text;
  const price = parseTradePrice(area.authoritativeCenter ?? area.price ?? area.center);
  return price ? String(price) : null;
}

function collectAreaCandidates({ facts = {}, finalFeedback = {}, chartOverlay = null } = {}) {
  const candidates = [];
  const push = (area, fallbackKind = null) => {
    if (!area) return;
    if (typeof area === "string" || typeof area === "number") {
      candidates.push({ areaType: fallbackKind, levelText: String(area), price: parseTradePrice(area) });
      return;
    }
    candidates.push({
      ...area,
      areaType: area.areaType || area.type || area.kind || fallbackKind,
      price: parseTradePrice(area.price ?? area.authoritativeCenter ?? area.frameworkCenter ?? area.chartReconciledCenter ?? area.center ?? area.levelText),
    });
  };
  [finalFeedback.entry1, finalFeedback.entry2, finalFeedback.entry3].forEach((a) => push(a));
  (Array.isArray(facts.activeEntryAreas) ? facts.activeEntryAreas : []).forEach((a) => push(a));
  push(facts.preferredEntryArea); push(facts.secondaryEntryArea);
  push(facts.nearestSupport, "support"); push(facts.nearestResistance, "resistance");
  (Array.isArray(facts.structuralReferenceAreas) ? facts.structuralReferenceAreas : []).forEach((a) => push(a));
  (Array.isArray(chartOverlay?.elements) ? chartOverlay.elements : [])
    .filter((e) => ["frame_line", "period_level", "entry"].includes(e.type))
    .forEach((e) => push({ areaType: e.kind === "high" ? "resistance" : e.kind === "low" ? "support" : e.type, levelText: e.price ? String(e.price) : e.label, price: e.price }));
  return candidates.filter((a) => areaText(a) || a.price);
}

export function buildChartRead({ facts = {}, finalFeedback = {}, structuredTrade = null, chartOverlay = null } = {}) {
  const direction = cleanText(facts.direction || finalFeedback.directionalBias).toLowerCase();
  const trend =
    direction === "bullish" ? "Price is biased upwards (bullish)."
    : direction === "bearish" ? "Price is biased downwards (bearish)."
    : "No clear directional bias yet — more price action is needed.";

  const candidates = collectAreaCandidates({ facts, finalFeedback, chartOverlay });
  const currentPrice = structuredTrade?.exitPrice || parseTradePrice(facts.currentPrice) || structuredTrade?.entryPrice || null;
  const byKind = (regex) => candidates.filter((a) => regex.test(cleanText(a.areaType)) || regex.test(cleanText(a.levelText)));
  const nearest = (list, side) => {
    const priced = list.filter((a) => a.price);
    if (!priced.length) return list[0] || null;
    if (!currentPrice) return priced[0];
    const relevant = priced.filter((a) => side === "below" ? a.price <= currentPrice : a.price >= currentPrice);
    const pool = relevant.length ? relevant : priced;
    return pool.sort((a, b) => Math.abs(a.price - currentPrice) - Math.abs(b.price - currentPrice))[0];
  };
  const supportArea = nearest(byKind(/support|demand/i), "below");
  const resistanceArea = nearest(byKind(/resistance|supply/i), "above");
  const support = areaText(supportArea) || (supportArea?.price ? String(supportArea.price) : null);
  const resistance = areaText(resistanceArea) || (resistanceArea?.price ? String(resistanceArea.price) : null);
  const entries = [finalFeedback.entry1, finalFeedback.entry2, finalFeedback.entry3].filter(Boolean);

  let location = "Price location versus support/resistance was not verified on this chart.";
  if (support && resistance) location = `Price is between support (${support}) and resistance (${resistance}).`;
  else if (resistance) location = `Nearest resistance above is ${resistance}; avoid buying straight into it without confirmation.`;
  else if (support) location = `Nearest support below is ${support}; a hold/retest there matters more than chasing price.`;
  else if (entries.length) location = `Planned entry area: ${areaText(entries[0])}. Wait for price to reach it and confirm.`;
  if (structuredTrade?.entryPrice && (support || resistance)) {
    location += ` Your ${structuredTrade.direction || "trade"} entry was ${structuredTrade.userPriceText?.entryPrice || structuredTrade.entryPrice}.`;
  }

  const metrics = structuredTradeMetrics(structuredTrade);
  const lastCandles =
    cleanText(facts.lastCandles) ||
    (metrics?.outcome === "loss" && metrics.exitNearStop
      ? `Exit at ${metrics.userPriceText?.exitPrice || metrics.exitPrice} was close to your stop at ${metrics.userPriceText?.stopLoss || metrics.stopLoss}; the lesson is entry location/confirmation, not widening the stop.`
      : structuredTrade?.outcome === "loss"
        ? "This was a losing trade, so judge the entry location and confirmation, not the outcome alone."
        : "Judge the last candles by whether they confirm at a level, not by one candle alone.");

  return {
    trend, support, resistance, location, lastCandles, currentPrice,
    resultPrice: structuredTrade?.exitPrice || null,
    displayCurrentPrice: structuredTrade?.exitPrice ? (structuredTrade.userPriceText?.exitPrice || String(structuredTrade.exitPrice)) : (currentPrice ? String(currentPrice) : null),
    displayResultPrice: structuredTrade?.exitPrice ? (structuredTrade.userPriceText?.exitPrice || String(structuredTrade.exitPrice)) : null,
    resultPriceSource: structuredTrade?.exitPrice ? "user_exit" : "chart_current",
    supportPrice: supportArea?.price ?? null,
    resistancePrice: resistanceArea?.price ?? null,
    zones: candidates.slice(0, 6).map((a) => ({ kind: cleanText(a.areaType) || "level", label: areaText(a), price: a.price ?? null })),
  };
}

export function buildBeginnerSummary({ finalFeedback: rawFeedback = {}, facts = {}, structuredTrade = null, chartOverlay = null, symbol = "", analysisType = "" } = {}) {
  const mode = analysisType || facts?.analysisType || "";
  const planned = isPreTradeMode(mode);
  const finalFeedback = reconcileStructuredTradeFeedback(rawFeedback, structuredTrade, symbol || facts?.instrument || facts?.symbol || "", mode);
  const scores = isObject(finalFeedback.scores) ? finalFeedback.scores : {};
  const overall = Number(scores.overall ?? finalFeedback.overallScore100 ?? finalFeedback.confidence);
  const overallScore100 = Number.isFinite(overall) ? Math.max(0, Math.min(100, Math.round(overall))) : null;
  const metrics = structuredTradeMetrics(structuredTrade, symbol || facts?.instrument || facts?.symbol || "", mode);
  const outcome = planned ? "planned" : metrics?.derivedOutcome || structuredTrade?.outcome || facts?.trade?.outcome || "open";
  const weaknesses = Array.isArray(finalFeedback.weaknesses) ? finalFeedback.weaknesses : [];
  const topMistake = deriveTopMistake({
    mistakes: finalFeedback.mistakes || [],
    tradeMistakes: finalFeedback.tradeMistakes || [],
    weaknesses,
    outcome,
    overallScore: overallScore100,
    structuredTrade,
  });

  const suppliedVerdict = cleanText(finalFeedback.verdictLabel);
  const verdictLabel = planned
    ? (topMistake ? `Plan check: fix ${topMistake.title.toLowerCase()} before entering.` : "Plan check: wait for confirmation at the level before entering.")
    : (suppliedVerdict && !(outcome !== "loss" && /loss review/i.test(suppliedVerdict)) ? suppliedVerdict : "") ||
    (outcome === "loss" && topMistake
      ? `Loss review: fix ${topMistake.title.toLowerCase()} before the next trade.`
      : outcome === "win" && topMistake
        ? `Profit review: keep the process, fix ${topMistake.title.toLowerCase()} before the next trade.`
        : outcome === "open" && topMistake
          ? `Open-trade review: fix ${topMistake.title.toLowerCase()} before the next trade.`
      : overallScore100 !== null && overallScore100 < 60
        ? "Avoid forcing a trade here — wait for a clearer entry area."
        : overallScore100 !== null && overallScore100 >= 75
          ? "Setup looks structured — still wait for confirmation at the level."
          : "Review complete — one clear fix before the next trade.");

  const structured = structuredTradeFeedback(structuredTrade, symbol || facts?.instrument || facts?.symbol || "", mode);
  const componentScores = {
    setup: Number(scores.setup ?? scores.setupQualityScore ?? finalFeedback.setupQualityScore),
    entry: Number(scores.entry ?? scores.entryAccuracyScore ?? finalFeedback.entryAccuracyScore),
    risk: Number(scores.risk ?? scores.riskManagementScore ?? finalFeedback.riskManagementScore),
  };
  const scoreBreakdown = Object.fromEntries(Object.entries(componentScores).filter(([,v]) => Number.isFinite(v)).map(([k,v]) => [k, Math.round(v)]));
  const scoreExplanation = overallScore100 === null ? null : Object.keys(scoreBreakdown).length
    ? `Score ${overallScore100}/100 from setup ${scoreBreakdown.setup ?? "—"}, entry ${scoreBreakdown.entry ?? "—"} and risk ${scoreBreakdown.risk ?? "—"}. It grades process, not profit.`
    : `Score ${overallScore100}/100 grades setup, entry and risk process, not whether this trade made money.`;
  const oneNextAction =
    structured.nextSteps[0] ||
    cleanText(finalFeedback.nextSteps?.[0]) ||
    cleanText(finalFeedback.nextAction) ||
    (topMistake ? `Next trade, fix this first: ${topMistake.title.toLowerCase()}.` : "Wait for price to reach a clear level, then look for confirmation.");

  return {
    verdictLabel,
    analysisType: planned ? "pre-trade" : cleanText(mode) || null,
    planned,
    outcomeStatus: planned ? "plan_check" : metrics?.outcomeStatus || outcome,
    resultPips: metrics?.resultPips ?? null,
    resultR: metrics?.resultR ?? null,
    overallScore100,
    scoreBreakdown,
    scoreExplanation,
    oneNextAction,
    chartRead: buildChartRead({ facts, finalFeedback, structuredTrade, chartOverlay }),
    tradeMetrics: structured.metrics,
    userPrices: structured.metrics?.userPrices || null,
    userPriceText: structured.metrics?.userPriceText || null,
    coachPrices: null,
    displayPrices: structured.metrics?.userPriceText || null,
    displayPriceSource: "user_entered_exact",
    structuredFeedback: { strengths: structured.strengths, weaknesses: structured.weaknesses },
    topMistake,
    structuredTrade: structuredTrade?.hasAny ? structuredTrade : null,
    annotations: buildAnnotationPayload({ chartOverlay, finalFeedback, facts, topMistake, oneNextAction, structuredTrade }),
  };
}

/**
 * Beginner annotation payload for drawing on the UPLOADED chart. Derived from
 * the existing chart overlay elements (screenshot pixel coordinates); when the
 * overlay is unavailable we say so plainly instead of inventing coordinates.
 */
export function buildAnnotationPayload({ chartOverlay = null, finalFeedback = {}, facts = {}, topMistake = null, oneNextAction = "", structuredTrade = null } = {}) {
  const elements = Array.isArray(chartOverlay?.elements) ? chartOverlay.elements : [];
  const zones = elements
    .filter((element) => element.type === "entry" || element.type === "frame_line" || element.type === "period_level")
    .slice(0, 8)
    .map((element) => ({
      kind: element.type === "entry" ? "entry_area" : element.kind === "high" ? "resistance" : element.kind === "low" ? "support" : element.type,
      label: cleanText(element.label || element.tag || element.type),
      price: parseTradePrice(element.price),
      x1: Number.isFinite(Number(element.x1)) ? Number(element.x1) : null,
      x2: Number.isFinite(Number(element.x2)) ? Number(element.x2) : null,
      y: Number.isFinite(Number(element.y)) ? Number(element.y) : null,
      yTop: Number.isFinite(Number(element.yTop)) ? Number(element.yTop) : null,
      yBottom: Number.isFinite(Number(element.yBottom)) ? Number(element.yBottom) : null,
      verified: element.verified === true,
      offChart: element.offChart === true,
    }));

  const levelHints = collectAreaCandidates({ facts, finalFeedback, chartOverlay })
    .slice(0, 6)
    .map((a) => ({ kind: cleanText(a.areaType) || "level", label: areaText(a), price: a.price ?? null }));
  const reasons = Array.isArray(chartOverlay?.reasons) && chartOverlay.reasons.length
    ? chartOverlay.reasons
    : zones.length ? [] : ["marked image unavailable: price axis could not be calibrated from the screenshot, so zones cannot be drawn on the uploaded chart yet"];
  return {
    status: zones.length ? (chartOverlay?.status || "partial") : "unavailable",
    unavailableReason: zones.length ? null : reasons[0],
    levelHints,
    coordinateSpace: zones.length ? "uploaded_image_pixels" : null,
    imageWidth: chartOverlay?.imageWidth ?? null,
    imageHeight: chartOverlay?.imageHeight ?? null,
    zones,
    entry: structuredTrade?.entryPrice
      ? { price: structuredTrade.entryPrice, direction: structuredTrade.direction, label: `${structuredTrade.direction || "trade"} entry ${structuredTrade.userPriceText?.entryPrice || structuredTrade.entryPrice}` }
      : zones.find((zone) => zone.kind === "entry_area") || null,
    mistake: topMistake ? { title: topMistake.title, label: `Mistake to fix: ${topMistake.title}` } : null,
    fix: oneNextAction || null,
    reasons,
  };
}

function reviewMistakeTitles(review) {
  const raw = isObject(review?.raw_ai_response) ? review.raw_ai_response : {};
  const candidates = [
    raw?.dashboard?.beginnerSummary?.topMistake,
    raw?.beginnerSummary?.topMistake,
    review?.beginnerSummary?.topMistake,
    review?.topMistake,
    ...(Array.isArray(raw?.dashboard?.mistakes) ? raw.dashboard.mistakes : []),
    ...(Array.isArray(raw?.dashboard?.mistakeHub) ? raw.dashboard.mistakeHub : []),
    ...(Array.isArray(raw?.mistakes) ? raw.mistakes : []),
    ...(Array.isArray(review?.mistakes) ? review.mistakes : []),
    ...(Array.isArray(review?.tradeMistakes) ? review.tradeMistakes : []),
  ];
  const titles = [];
  const push = (title) => {
    const canon = canonicalMistakeTitle(title);
    if (canon && !isNoMistakeTitle(canon) && !titles.some((item) => item.toLowerCase() === canon.toLowerCase())) titles.push(canon);
  };
  for (const candidate of candidates) push(mistakeTitle(candidate));
  // Secondary mistakes live in weaknesses; counting only the top mistake
  // made pills reset to x1 (e.g. "Risk per trade unknown" every review).
  const weaknessLists = [
    raw?.dashboard?.weaknesses, raw?.weaknesses, review?.weaknesses,
    raw?.dashboard?.beginnerSummary?.structuredFeedback?.weaknesses,
    raw?.beginnerSummary?.structuredFeedback?.weaknesses,
  ];
  for (const list of weaknessLists) {
    for (const weakness of Array.isArray(list) ? list : []) {
      const rawText = typeof weakness === "string" ? weakness : weakness?.title || weakness?.text || "";
      const canon = canonicalMistakeTitle(rawText);
      // Only recognised patterns from free text; generic pillar heads are noise.
      if (canon && canon !== cleanText(rawText)) push(canon);
    }
  }
  if (!titles.length) {
    const weaknesses = raw?.dashboard?.weaknesses || review?.weaknesses || [];
    const title = (Array.isArray(weaknesses) ? weaknesses : []).map(weaknessTitle).find(Boolean);
    if (title) titles.push(title);
  }
  return titles;
}

/**
 * Aggregate repeated mistakes across journal reviews. Available to Starter:
 * naming the pattern is the free teaser; the fix plan stays Pro.
 */
const MISTAKE_PILLS = [
  [/chasing|chase price|fomo/i, "chasing_price", "Chasing price"],
  [/stop.*tight|tight stop|stop inside|stop too close/i, "stop_inside_key_level", "Stop inside a key level"],
  [/no confirmation|no trigger|entered too early|early entry|entry not confirmed/i, "entry_not_confirmed", "Entry not confirmed yet"],
  [/risk per trade unknown|risk unknown/i, "risk_per_trade_unknown", "Risk per trade unknown"],
  [/over.?risk|risk.*too (big|high)|position.*too big/i, "over_risking", "Over-risking"],
  [/trading news|news trade/i, "trading_news", "Trading news"],
  [/late entry|entered late|entry.*late/i, "late_entry", "Late entry"],
  [/no take profit|no target/i, "no_take_profit", "No take profit"],
  [/no stop/i, "no_stop_loss", "No stop loss"],
  [/against the trend/i, "against_trend", "Against the trend"],
  [/target past|target.*beyond/i, "target_too_far", "Target too far"],
];
export function mistakePillForTitle(title) {
  const clean = canonicalMistakeTitle(title);
  const found = MISTAKE_PILLS.find(([regex]) => regex.test(clean));
  if (found) return { id: found[1], label: found[2] };
  return { id: clean.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "review", label: clean };
}
/**
 * One canonical score/main mistake for response, saved journal and journal API.
 * beginnerSummary is what the trader saw, so it wins over legacy dashboard
 * averages/labels (pre-trade UI 71/"Entry not confirmed yet" must not become
 * journal 67/"Entry may not fill"). Also repairs existing rows on read.
 */
export function normalizeJournalReview(review = {}) {
  const raw = isObject(review?.raw_ai_response) ? review.raw_ai_response : {};
  const summary = raw?.beginnerSummary || raw?.dashboard?.beginnerSummary || review?.beginnerSummary || null;
  const scoreValue = Number(summary?.overallScore100 ?? review?.overallScore100);
  const overallScore100 = Number.isFinite(scoreValue) ? Math.max(0, Math.min(100, Math.round(scoreValue))) : null;
  const topTitle = canonicalMistakeTitle(mistakeTitle(summary?.topMistake || review?.topMistake || review?.mainMistake));
  const topMistake = topTitle && !isNoMistakeTitle(topTitle)
    ? { ...(isObject(summary?.topMistake) ? summary.topMistake : {}), title: topTitle, severity: cleanText(summary?.topMistake?.severity || "REVIEW").toUpperCase() || "REVIEW" }
    : null;
  const normalizedSummary = summary ? { ...summary, overallScore100: overallScore100 ?? summary.overallScore100 ?? null, topMistake: topMistake || summary.topMistake || null } : null;
  const canonicalList = (items) => {
    const mapped = (Array.isArray(items) ? items : [])
      .map((item) => isObject(item) ? { ...item, title: canonicalMistakeTitle(mistakeTitle(item)) } : canonicalMistakeTitle(item))
      .filter((item) => (typeof item === "string" ? item : item.title) && !isNoMistakeTitle(typeof item === "string" ? item : item.title));
    const deduped = [...new Map(mapped.map((item) => [(typeof item === "string" ? item : item.title).toLowerCase(), item])).values()];
    if (topMistake && !deduped.some((item) => (typeof item === "string" ? item : item.title) === topMistake.title)) deduped.unshift(topMistake);
    else if (topMistake) {
      const idx = deduped.findIndex((item) => (typeof item === "string" ? item : item.title) === topMistake.title);
      if (idx > 0) deduped.unshift(deduped.splice(idx, 1)[0]);
    }
    return deduped;
  };
  const dashboard = isObject(raw.dashboard) ? {
    ...raw.dashboard,
    beginnerSummary: normalizedSummary || raw.dashboard.beginnerSummary || null,
    mistakes: canonicalList(raw.dashboard.mistakes || raw.dashboard.mistakeHub || raw.dashboard.aiMistakeDetectionHub),
    mistakeHub: canonicalList(raw.dashboard.mistakeHub || raw.dashboard.mistakes),
    aiMistakeDetectionHub: canonicalList(raw.dashboard.aiMistakeDetectionHub || raw.dashboard.mistakes),
    topMistake,
    mainMistake: topMistake?.title || null,
    overallScore100,
  } : raw.dashboard;
  return {
    ...review,
    overall_score: overallScore100 ?? review?.overall_score ?? null,
    overallScore100: overallScore100 ?? review?.overallScore100 ?? null,
    beginnerSummary: normalizedSummary,
    topMistake,
    mainMistake: topMistake?.title || null,
    raw_ai_response: { ...raw, beginnerSummary: normalizedSummary, topMistake, mainMistake: topMistake?.title || null, overallScore100, dashboard },
  };
}

export function aggregateRepeatedMistakes(reviews = []) {
  const list = (Array.isArray(reviews) ? reviews : []).map((review) => normalizeJournalReview(review));
  const totalReviews = list.length;
  const counts = new Map();
  for (const review of list) {
    const seen = new Set();
    for (const title of reviewMistakeTitles(review)) {
      const pill = mistakePillForTitle(title);
      if (seen.has(pill.id)) continue;
      seen.add(pill.id);
      const existing = counts.get(pill.id) || { id: pill.id, label: pill.label, title: pill.label, count: 0 };
      existing.count += 1;
      counts.set(pill.id, existing);
    }
  }
  const repeatedMistakes = [...counts.values()]
    .map((item) => {
      const share = totalReviews ? Math.round((item.count / totalReviews) * 100) / 100 : 0;
      const severity = item.count >= 3 || share >= 0.5 ? "high" : item.count === 2 ? "medium" : "low";
      return {
        ...item,
        totalReviews,
        share,
        severity,
        severityLabel: severity === "high" ? "Fix first" : severity === "medium" ? "Repeating" : "Watch",
        tone: severity === "high" ? "red" : severity === "medium" ? "amber" : "teal",
        color: severity === "high" ? "red" : severity === "medium" ? "amber" : "teal",
        displayText: `${item.label} ×${item.count}`,
      };
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const topRepeatedMistake = repeatedMistakes.find((item) => item.count >= 2) || null;
  return {
    repeatedMistakes,
    repeatedMistakePills: repeatedMistakes,
    topRepeatedMistake,
    repeatedMistakeMessage: topRepeatedMistake
      ? `Repeated in ${topRepeatedMistake.count} of ${totalReviews} reviews: ${topRepeatedMistake.label.toLowerCase()}.`
      : totalReviews >= 2
        ? "No single mistake has repeated yet — keep reviewing to reveal the pattern."
        : "Run one more review to see which mistake repeats.",
  };
}
