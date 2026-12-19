// Post-trade: the trader's order beside the plan the coach would have given just before they entered. The plan comes
// from running the same review again, cut off before the entry candle (see server.js); this file finds that candle,
// prepares the second run, and words the two side by side.
import { fmtPrice, priceDistance, detectEntryTrigger } from "./trade-pillars.js";
import { fibBandBoundaryAllowance } from "./csa-entry-policy.js";

const positive = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};
const stamp = (value) => String(value || "").replace("T", " ").slice(0, 19);
// Candle and typed times are both wall-clock times with no zone, so they are compared as if they were UTC.
const at = (value) => {
  const text = stamp(value);
  return Date.parse(text.length > 10 ? `${text.replace(" ", "T")}${text.length === 16 ? ":00" : ""}Z` : `${text}T00:00:00Z`);
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function describeTime(value) {
  const match = stamp(value).match(/^\d{4}-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?/);
  if (!match) return "";
  const time = match[3] && `${match[3]}:${match[4]}` !== "00:00" ? `, ${match[3]}:${match[4]}` : "";
  return `${Number(match[2])} ${MONTHS[Number(match[1]) - 1]}${time}`;
}

export function mergeCandles(...lists) {
  const byTime = new Map();
  for (const list of lists) {
    for (const candle of Array.isArray(list) ? list : []) {
      if (!candle?.datetime || ![candle.open, candle.high, candle.low, candle.close].every((v) => positive(v))) continue;
      byTime.set(stamp(candle.datetime), candle);
    }
  }
  return [...byTime.keys()].sort().map((key) => byTime.get(key));
}

const spacing = (candles) => {
  const gaps = candles.slice(-50).map((c, i, list) => (i ? at(c.datetime) - at(list[i - 1].datetime) : 0)).filter((g) => g > 0).sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)] || 3600000;
};

// The candle the trader entered on. A typed time wins when price was at the entry around it (12 hours either side,
// so a broker clock that differs from the trader's own still lands); otherwise the last candle that reached the
// entry price.
export function findEntryCandle({ candles = [], entryPrice, typedTime = "" } = {}) {
  const entry = positive(entryPrice);
  if (entry === null || !candles.length) return null;
  const tolerance = entry * 0.0001;
  const reached = [];
  candles.forEach((c, index) => {
    if (Number(c.low) - tolerance <= entry && entry <= Number(c.high) + tolerance) reached.push(index);
  });
  if (!reached.length) return null;
  const typed = typedTime ? at(typedTime) : NaN;
  let index = reached[reached.length - 1];
  let basis = "latest";
  if (Number.isFinite(typed)) {
    let containing = -1;
    candles.forEach((c, i) => { if (at(c.datetime) <= typed) containing = i; });
    const window = Math.max(12 * 3600000, spacing(candles) * 2);
    const near = reached
      .filter((i) => Math.abs(at(candles[i].datetime) - typed) <= window)
      .sort((a, b) => Math.abs(a - containing) - Math.abs(b - containing) || a - b);
    if (near.length) {
      index = near[0];
      basis = "typed";
    } else {
      basis = "typed_missed";
    }
  }
  // The plan is cut at the candle before, so there has to be one.
  if (index < 1) return null;
  return { index, candle: candles[index], previous: candles[index - 1], basis };
}

// Where the move into the entry began: the furthest price on the other side since the start of that day (at least the
// last 8 candles). The plan made there still has the areas price went through on its way to the entry.
export function findApproachStart({ candles = [], index, side }) {
  if (!(index >= 1)) return null;
  const day = stamp(candles[index].datetime).slice(0, 10);
  let from = index;
  while (from > 0 && stamp(candles[from - 1].datetime).slice(0, 10) === day) from -= 1;
  from = Math.max(0, Math.min(from, index - 8));
  const sell = side === "sell";
  let start = from;
  for (let i = from + 1; i < index; i += 1) {
    if (sell ? Number(candles[i].low) < Number(candles[start].low) : Number(candles[i].high) > Number(candles[start].high)) start = i;
  }
  return start;
}

// An entry of the plan made at `from` that price got to by the entry candle, the one nearest the trader's. The first
// run cannot list it: price had already gone through it, so it was no longer ahead.
export function reachedPlan({ candles, from, to, plan, side, entry }) {
  if (!plan || plan.entry === null || plan.side !== side) return null;
  const sell = side === "sell";
  const hits = [];
  for (const price of [plan.entry, ...(plan.backups || [])]) {
    for (let i = from + 1; i <= to; i += 1) {
      if (sell ? Number(candles[i].high) >= price : Number(candles[i].low) <= price) {
        hits.push({ price, index: i });
        break;
      }
    }
  }
  if (!hits.length) return null;
  hits.sort((a, b) => Math.abs(a.price - entry) - Math.abs(b.price - entry));
  return { plan: { ...plan, entry: hits[0].price, backups: [] }, from, reachedAt: candles[hits[0].index].datetime };
}

// A level beyond the coach's zone that turned price back shortly before the entry: a fair reaction to trade from,
// but not one the coach plans. `audit` is the first run's record of its zone and the levels it looked at.
export function rejectedBeyondZone({ candles, from, to, side, entry, audit }) {
  const sell = side === "sell";
  const edge = positive(sell ? audit?.frame?.bandHigh : audit?.frame?.bandLow);
  if (edge === null) return null;
  const beyond = (price) => (sell ? price > edge && price > entry : price < edge && price < entry);
  const turnedBack = (price) => {
    for (let i = Math.max(from + 1, to - 6); i <= to; i += 1) {
      const c = candles[i];
      if (sell ? Number(c.high) >= price && Number(c.close) < price : Number(c.low) <= price && Number(c.close) > price) return true;
    }
    return false;
  };
  const levels = (audit.candidates || []).map((c) => positive(c.price)).filter((p) => p !== null && beyond(p) && turnedBack(p));
  return levels.sort((a, b) => Math.abs(a - entry) - Math.abs(b - entry))[0] ?? null;
}

// Whether the entry sits past the far edge of the coach's zone (a sell above it, a buy below it). The coach plans no
// trade there, so a price that beats the coach's entry is not a better entry. The edge has the same allowance a planned
// level gets (a few pips, 5% of the range, at most 0.1% of price; 0.15% for the dollar index), and an entry at one of the
// coach's own planned prices is never outside.
export function isBeyondZone({ side, entry, audit, planned = [], symbol = "" }) {
  const sell = side === "sell";
  const edge = positive(sell ? audit?.frame?.bandHigh : audit?.frame?.bandLow);
  const price = positive(entry);
  if (edge === null || price === null) return false;
  if (planned.some((level) => positive(level) !== null && Math.abs(price - level) / level <= 0.0005)) return false;
  const code = String(symbol || "").toUpperCase().replace(/[^A-Z]/g, "");
  const allowance = fibBandBoundaryAllowance({
    pipBuffer: /^[A-Z]{6}$/.test(code) ? (code.endsWith("JPY") ? 0.03 : 0.0003) : 0,
    impulseRange: Number(audit.frame.swingHigh) - Number(audit.frame.swingLow),
    price: edge,
    capFraction: /USDINDEX|USDX|DXY/.test(code) ? 0.0015 : 0.001,
  }) || 0;
  return sell ? price > edge + allowance : price < edge - allowance;
}

// What the second run is told it saw: a chart ending at `candle`, with that candle's own prices in the header and
// nothing read from the picture that belongs to a later time.
export function replayChartDetection(detection = {}, candle) {
  const time = stamp(candle.datetime);
  const [open, high, low, close] = ["open", "high", "low", "close"].map((key) => Number(candle[key]));
  return {
    ...detection,
    latestVisibleDate: time.slice(0, 10),
    latestVisibleTime: time.slice(11, 16) || "00:00",
    dateConfidence: "high",
    latestVisibleTimeConfidence: "high",
    latestVisibleDateEvidence: "explicit_final_candle_timestamp",
    latestVisibleOpen: open,
    latestVisibleHigh: high,
    latestVisibleLow: low,
    latestVisibleClose: close,
    latestVisiblePrice: close,
    latestVisiblePriceConfidence: "high",
    headerOpen: open,
    headerHigh: high,
    headerLow: low,
    headerClose: close,
    latestPrintedAxisDate: null,
    visibleCandlesAfterLastPrintedDate: null,
    timeAxisTimestamps: [],
    timeAxisDates: [],
    priceAxisTicks: [],
    priceAxisCalibration: null,
    timestampAudit: null,
    chartTimezone: null,
    chartClock: null,
    selectedDateVisible: true,
    visibleTrigger: null,
    rejectedTriggerContext: null,
    triggerDirection: null,
    hoveredCandleHeaderIgnored: null,
    marketInventoryDiagnostics: null,
    rasterDiagnostics: null,
    finalVisibleDate: null,
  };
}

// The plan in a second run's response: null when that run failed, `entry: null` when it had no entry to offer.
export function planFromReview(body) {
  if (!body || body.success !== true || !body.finalFeedback) return null;
  const direction = body.analysisFacts?.direction;
  const side = direction === "bullish" ? "buy" : direction === "bearish" ? "sell" : null;
  const geometry = body.finalFeedback.chartGeometry?.trade;
  if (!geometry || geometry.kind !== "plan" || geometry.fromWatch || positive(geometry.entry) === null) {
    return { side, entry: null, backups: [], stop: null, targets: [] };
  }
  return {
    side: geometry.side === "buy" || geometry.side === "sell" ? geometry.side : side,
    entry: Number(geometry.entry),
    backups: (Array.isArray(geometry.backups) ? geometry.backups : []).map((area) => positive(area?.entry)).filter((p) => p !== null),
    stop: positive(geometry.stop),
    targets: (Array.isArray(geometry.targets) ? geometry.targets : []).map(positive).filter((p) => p !== null),
  };
}

// How far price has gone each way since the entry candle, and whether the stop or target was touched. The entry
// candle itself is left out: its high and low may belong to before the entry.
export function sinceEntry({ candles, index, side, entry, stop, target }) {
  const later = candles.slice(index + 1);
  const sell = side === "sell";
  let best = 0, worst = 0, stopAt = null, targetAt = null;
  for (const c of later) {
    best = Math.max(best, sell ? entry - Number(c.low) : Number(c.high) - entry);
    worst = Math.max(worst, sell ? Number(c.high) - entry : entry - Number(c.low));
    if (!stopAt && !targetAt && stop !== null && (sell ? Number(c.high) >= stop : Number(c.low) <= stop)) stopAt = c.datetime;
    if (!targetAt && !stopAt && target !== null && (sell ? Number(c.low) <= target : Number(c.high) >= target)) targetAt = c.datetime;
  }
  return { candles: later.length, best, worst, stopAt, targetAt };
}

// What the coach's own trade did from the moment its plan was made: filled or not, then stop or first target.
export function planOutcome({ candles, index, plan }) {
  if (!plan || plan.entry === null) return null;
  const sell = plan.side === "sell";
  const stop = plan.stop, target = plan.targets[0] ?? null;
  let filledAt = null;
  for (let i = index; i < candles.length; i += 1) {
    const c = candles[i];
    const filledNow = !filledAt && (sell ? Number(c.high) >= plan.entry : Number(c.low) <= plan.entry);
    if (filledNow) filledAt = c.datetime;
    if (!filledAt) continue;
    // A candle that reaches both is counted as the stop.
    if (stop !== null && (sell ? Number(c.high) >= stop : Number(c.low) <= stop)) return { filledAt, stopAt: c.datetime, targetAt: null };
    // On the filling candle the target's side may have traded before the fill.
    if (!filledNow && target !== null && (sell ? Number(c.low) <= target : Number(c.high) >= target)) return { filledAt, stopAt: null, targetAt: c.datetime };
  }
  return { filledAt, stopAt: null, targetAt: null };
}

const times = (reward, risk) => `${(reward / risk).toFixed(1)} times`;

// The section of the review, plus what the rest of the coaching needs to judge the trade as of the entry.
// Each row reads "Label: you X · framework Y", which the page turns into a table.
export function buildEntryComparison({ order, plan: ahead, found, candles, reached = null, rejected = null, audit = null, symbol = "", typedTime = "", zone = "" }) {
  const side = order.direction;
  const sell = side === "sell";
  const entry = Number(order.entryPrice);
  const stop = positive(order.stopPrice);
  const target = positive(order.targetPrice);
  const approx = order.approximate === true ? "about " : "";
  const distance = (value) => priceDistance(value, symbol).text;
  const word = (value) => (value === "buy" ? "buy" : value === "sell" ? "sell" : "no clear side");

  const when = describeTime(found.candle.datetime);
  // A typed time can be a few hours from the candle used (price was not at the entry then, or the broker's clock\n  // differs), so the text says which time was used and which was typed.
  const typedCandle = typedTime ? describeTime(typedTime) : "";
  const lines = [
    found.basis === "typed"
      ? Math.abs(at(found.candle.datetime) - at(typedTime)) <= spacing(candles) * 2
        ? `Compared as of ${when}, the time you gave for your entry.`
        : `You gave ${typedCandle}. The nearest time price was at your entry is ${when}, so this compares as of then.`
      : found.basis === "typed_missed"
      ? `Price was not at your entry around ${describeTime(typedTime)}, so this compares as of ${when}, the last time it was.`
      : `Compared as of ${when}, the last time price was at your entry.`,
  ];

  // The chart's own clock is often hours from these, so the zone is named.
  if (zone) lines[0] += zone === "UTC" ? " Times here are UTC." : ` Times here are ${zone} time.`;

  const riskDist = stop !== null && (sell ? stop > entry : stop < entry) ? Math.abs(stop - entry) : null;
  const rewardDist = target !== null && (sell ? target < entry : target > entry) ? Math.abs(target - entry) : null;
  // An area price had already reached is compared instead when it is the nearer one to the trader's entry.
  const useReached = Boolean(reached) && (ahead.entry === null || Math.abs(reached.plan.entry - entry) < Math.abs(ahead.entry - entry));
  const plan = useReached ? reached.plan : ahead;
  const hasPlan = plan.entry !== null;
  const planRisk = hasPlan && plan.stop !== null ? Math.abs(plan.stop - plan.entry) : null;
  const finalTarget = hasPlan && plan.targets.length ? plan.targets[plan.targets.length - 1] : null;

  const backups = hasPlan ? plan.backups || [] : [];
  lines.push(`Direction: you ${word(side)} · coach ${word(plan.side)}`);
  lines.push(
    `Entry: you ${approx}${fmtPrice(entry)} · coach ${hasPlan ? fmtPrice(plan.entry) : "no entry then"}` +
    (backups.length ? `, backup ${backups.map(fmtPrice).join(" or ")}` : "")
  );
  lines.push(
    `Stop loss: you ${stop === null ? "none" : `${approx}${fmtPrice(stop)}${riskDist && !approx ? ` (${distance(riskDist)})` : ""}`}` +
    ` · coach ${planRisk ? `${fmtPrice(plan.stop)} (${distance(planRisk)})` : "none"}`
  );
  lines.push(
    `Take profit: you ${target === null ? "none" : `${approx}${fmtPrice(target)}`}` +
    ` · coach ${hasPlan && plan.targets.length ? plan.targets.map(fmtPrice).join(", then ") : "none"}`
  );
  lines.push(
    `Reward to risk: you ${riskDist && rewardDist ? (approx ? "not measured" : times(rewardDist, riskDist)) : "unknown"}` +
    ` · coach ${planRisk && finalTarget !== null ? times(Math.abs(plan.entry - finalTarget), planRisk) : "none"}`
  );

  if (reached && reached.plan.entry !== ahead.entry) {
    lines.push(`Before your entry, price had already reached the coach's ${word(side)} area at ${fmtPrice(reached.plan.entry)} (${describeTime(reached.reachedAt)}).`);
  }
  if (rejected !== null) {
    lines.push(
      `Your ${word(side)} came after price was turned back from ${fmtPrice(rejected)}, a fair level to react from. ` +
      `It sits ${sell ? "above" : "below"} the zone the coach takes ${word(side)}s from, so the coach did not plan a trade there.`
    );
  }

  // Without the trader's own time the entry candle is only the last one that reached the price, so how far price has
  // moved since (always nothing on one side) and the candle they entered on cannot be judged.
  const timeKnown = found.basis === "typed";
  if (!timeKnown) {
    lines.push(
      found.basis === "typed_missed"
        ? "The move since your entry and your entry candle are not checked, because price was not at your entry at the time you gave."
        : "Add the time you entered to also see how far price moved for and against you, and to have your entry candle checked."
    );
  }

  const since = sinceEntry({ candles, index: found.index, side, entry, stop, target });
  if (timeKnown && since.candles) {
    let text = `Your trade since then: price went as far as ${distance(since.best)} your way and ${distance(since.worst)} against you.`;
    const touched = since.stopAt ? ["stop", since.stopAt] : since.targetAt ? ["take profit", since.targetAt] : null;
    if (touched) text += ` Price reached your ${touched[0]} on ${describeTime(touched[1])}. If your trade was still open after that, check the entry time.`;
    lines.push(text);
  }
  // A plan reached earlier is followed from where it was made, not from the trader's entry.
  const outcome = planOutcome({ candles, index: useReached ? reached.from + 1 : found.index, plan });
  if (outcome) {
    const lead = useReached ? "The coach's plan from there" : "The coach's plan since then";
    lines.push(
      !outcome.filledAt
        ? `${lead}: price has not reached its entry.`
        : outcome.stopAt
        ? `${lead}: entered ${describeTime(outcome.filledAt)}, stopped out ${describeTime(outcome.stopAt)}.`
        : outcome.targetAt
        ? `${lead}: entered ${describeTime(outcome.filledAt)}, reached its first take profit ${describeTime(outcome.targetAt)}.`
        : `${lead}: entered ${describeTime(outcome.filledAt)}, still open.`
    );
  }

  // Five candles ending with the entry candle: the trigger has to be where the trader got in.
  const trigger = timeKnown
    ? detectEntryTrigger({ candles: candles.slice(Math.max(0, found.index - 4), found.index + 1), price: entry, direction: side })
    : null;

  return {
    title: "YOU VS THE COACH AT YOUR ENTRY:",
    lines,
    entryTime: stamp(found.candle.datetime),
    basis: found.basis,
    planSide: plan.side,
    // The planned entry nearest to the trader's: an order on a backup area is a planned order too.
    planEntry: hasPlan ? [plan.entry, ...backups].sort((a, b) => Math.abs(a - entry) - Math.abs(b - entry))[0] : null,
    beyondZone: isBeyondZone({ side, entry, audit, planned: hasPlan ? [plan.entry, ...backups] : [], symbol }),
    trigger,
  };
}
