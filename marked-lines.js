import { isPrintedAxisTick } from "./axis-ticks.js";
// Lines the trader drew on the chart, as read by the independent line reader.
const EXACT_LINE_SOURCE = "independent_horizontal_line_reader_exact";

const positive = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};

const isExactLineRead = (item) =>
  item?.extractionSource === EXACT_LINE_SOURCE && positive(item?.displayedPrice) !== null;

const sameLine = (a, b) => Math.abs(a - b) <= Number.EPSILON * 100;

// How far a drawn line's printed price may sit from a framework level and still count as that level: the larger of
// the standard reconciliation tolerance, a quarter of the ATR, and the feed allowance. The dollar index is built from
// six currency pairs (OANDA), not the trader's broker feed, and its levels drift 0.07 to 0.19 from the broker's chart;
// USDINDEX H4 2026-11-22: the trader's line at 102.227 (the week of 2 Nov high on the ThinkMarkets chart, 102.22 on the
// MT4 chart) was 0.074 from the exchange weekly high and 0.118 from the candle-built one, outside a 0.037 tolerance, so
// it stayed a second entry next to that high. feedAllowance is that index tolerance (0 for every other instrument).
export function lineMatchTolerance({ standardTolerance = 0, atr = 0, feedAllowance = 0 } = {}) {
  return Math.max(Number(standardTolerance) || 0, (Number(atr) || 0) * 0.25, Number(feedAllowance) || 0);
}

// The same drawn line is read twice: once on its own (no framework period) and once
// matched to a framework level. Only the first copy survives the de-duplication, so
// the match is copied onto it as extra fields that nothing else reads.
export function annotateMatchedLines(levels = [], matchedLevels = []) {
  const matched = (Array.isArray(matchedLevels) ? matchedLevels : []).filter(
    (item) => isExactLineRead(item) && Boolean(item?.frameworkPeriodHint)
  );
  return (Array.isArray(levels) ? levels : []).map((item) => {
    if (!isExactLineRead(item)) return item;
    const match = matched.find((candidate) => sameLine(Number(candidate.displayedPrice), Number(item.displayedPrice)));
    if (!match) return item;
    return {
      ...item,
      matchedFrameworkPeriod: match.frameworkPeriodHint,
      matchedFrameworkSide: match.frameworkSideHint || null,
      matchedFrameworkPrice: positive(match.matchedFrameworkPrice),
      matchedAreaType: String(match.matchedAreaType || ""),
      matchTolerance: positive(match.matchTolerance),
    };
  });
}

// The price map compares the drawn lines with the framework levels known when it runs, which
// follow the earlier direction. When the final review flips direction (or picks other entries),
// a line on one of the final areas was never compared with it. Compare the lines that have no
// match yet with the final areas, within the same ATR-scaled tolerance.
export function matchLinesToAreas(levels = [], areas = [], tolerance = 0) {
  const list = Array.isArray(levels) ? levels : [];
  const allowed = positive(tolerance);
  const candidates = (Array.isArray(areas) ? areas : []).filter((area) => positive(area?.price) !== null);
  if (allowed === null || !candidates.length) return list;
  let changed = false;
  const result = list.map((item) => {
    if (!isExactLineRead(item) || isOrderLine(item) || item.frameworkPeriodHint || item.matchedFrameworkPeriod) return item;
    const price = Number(item.displayedPrice);
    const nearest = candidates
      .map((area) => ({ area, distance: Math.abs(Number(area.price) - price) }))
      .sort((a, b) => a.distance - b.distance)[0];
    if (nearest.distance > allowed) return item;
    changed = true;
    return {
      ...item,
      matchedFrameworkPeriod: nearest.area.period || "framework",
      matchedFrameworkSide: null,
      matchedFrameworkPrice: Number(nearest.area.price),
      matchedAreaType: String(nearest.area.areaType || ""),
      matchTolerance: allowed,
    };
  });
  return changed ? result : list;
}

// Reads that are not a line the trader drew as a level: platform order lines (stop, target, ticket) and Fibonacci
// tool lines.
const NOT_A_LEVEL_LINE = /#\d+|\b(sl|tp|stop|take[\s-]?profit|limit|order|ticket|fib\w*)\b|0\.(236|382|618|786)/i;
const ORDER_SIDE_LABEL = /\b(buy|sell)\b/i;
// A line MetaTrader draws for an order, labelled with the ticket number ("#489524900 sl"). It is the trade itself:
// never a level the trader drew, and never mistaken for a printed axis number.
const ORDER_LINE_LABEL = /^\s*#\d+\s+(buy|sell|sl|tp)\b/i;
const isOrderLine = (item) => ORDER_LINE_LABEL.test(String(item?.platformLabel || ""));
const isPriceLine = (price, lastPrices) => lastPrices.some((other) => Math.abs(price - other) <= other * 0.0002);
// Two prices this close are the same line read twice.
const SAME_PRICE = 0.00002;

// Every completed period's high and low.
const completedExtremes = (periods) =>
  (Array.isArray(periods) ? periods : [])
    .filter((period) => period?.partialPeriod !== true && period?.periodLifecycle !== "in_progress")
    .flatMap((period) => {
      const label = String(period?.label || period?.day || period?.periodLabel || period?.key || "").trim();
      return ["high", "low"].map((side) => ({ label, side, price: positive(period?.[side]) }));
    })
    .filter((extreme) => extreme.price !== null);

// A drawn line on a completed period's high or low is evidence for an entry in its own right. The AI's own flag for
// that varies on the same picture (chart 2902, 26 Nov 2026: set at 17:00 UTC, not set from 19:29, so Entry 2 at
// 53421.2, 0.011% from Monday's low, was dropped).
export function lineSitsOnPeriodExtreme(price, periods = [], fraction = 0.0005) {
  const target = positive(price);
  return target !== null && completedExtremes(periods).some((extreme) => Math.abs(extreme.price - target) <= target * fraction);
}

// The line reader sometimes misses a line that the AI's candidate list reports as printed on the chart (chart 2914:
// 53524.2, 0.042% from Monday's high; the reader returned the price tag beside it instead). Such a line is added to
// the reads when the reader found lines at all, the list calls it an exact printed line, it sits within `fraction` of
// a completed high or low that no read line already holds, and it is not the price line, an order or a Fibonacci line.
export function lineReadsFromCandidateList(levels = [], candidates = [], periods = [], { lastPrices = [], fraction = 0.0005 } = {}) {
  const list = Array.isArray(levels) ? levels : [];
  const reads = list.filter(isExactLineRead);
  const extremes = completedExtremes(periods);
  if (!reads.length || !extremes.length) return list;
  const last = (Array.isArray(lastPrices) ? lastPrices : []).map(positive).filter((price) => price !== null);
  const near = (a, b) => Math.abs(a - b) <= b * fraction;
  const held = reads.map((item) => Number(item.displayedPrice)).filter((price) => !isPriceLine(price, last));
  const added = [];
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    const price = positive(candidate?.price);
    const evidence = String(candidate?.structuralEvidence || "");
    if (price === null || candidate?.exactVisiblePrice !== true || !/\bline\b/i.test(evidence)) continue;
    if (NOT_A_LEVEL_LINE.test(evidence) || isPriceLine(price, last)) continue;
    const extreme = extremes.filter((item) => near(item.price, price)).sort((a, b) => Math.abs(a.price - price) - Math.abs(b.price - price))[0];
    if (!extreme || held.some((other) => near(other, extreme.price) || Math.abs(other - price) <= price * SAME_PRICE)) continue;
    held.push(price);
    added.push({
      type: "label",
      description: evidence,
      displayedPrice: price,
      approximatePrice: null,
      platformLabel: String(price),
      extractionSource: EXACT_LINE_SOURCE,
      extractionConfidence: "medium",
    });
  }
  return added.length ? [...list, ...added] : list;
}

// The trader's rule: a line drawn within 0.05% of price of a completed period's high or low is that level. The price
// map only matches within a quarter of the ATR (GBPUSD H1, 26 Nov 2026: the line at 1.30496, 4.4 pips above
// Wednesday's low 1.30452, was ignored: no entry, no credit). Run once, before marking, so the entry, the marked
// status and the credit all read the same match. One line per high or low (the closest), none where a line is already
// matched to it, and never the price line (within 0.02% of the last price) or an order or Fibonacci line.
export function matchLinesToCompletedExtremes(levels = [], periods = [], { areas = [], lastPrices = [], fraction = 0.0005 } = {}) {
  const list = Array.isArray(levels) ? levels : [];
  const extremes = (Array.isArray(periods) ? periods : [])
    .filter((period) => period?.partialPeriod !== true && period?.periodLifecycle !== "in_progress")
    .flatMap((period) => {
      const label = String(period?.label || period?.day || period?.periodLabel || period?.key || "").trim();
      return ["high", "low"].map((side) => ({ label, side, price: positive(period?.[side]) }));
    })
    .filter((extreme) => extreme.label && extreme.price !== null);
  if (!extremes.length) return list;
  const nearestExtreme = (price) =>
    extremes
      .map((extreme) => ({ extreme, gap: Math.abs(extreme.price - price) }))
      .sort((a, b) => a.gap - b.gap)[0];
  const last = (Array.isArray(lastPrices) ? lastPrices : []).map(positive).filter((price) => price !== null);
  // The price line, even when the price map matched it, does not occupy a high or low (chart 2914).
  const taken = new Set(
    frameworkMatchedLineReads(list)
      .filter((item) => !isPriceLine(Number(item.displayedPrice), last))
      .map((item) => nearestExtreme(Number(item.displayedPrice)).extreme)
  );
  const best = new Map();
  for (const item of list) {
    if (!isExactLineRead(item) || item.frameworkPeriodHint || item.matchedFrameworkPeriod) continue;
    const label = String(item.platformLabel || "");
    if (NOT_A_LEVEL_LINE.test(`${label} ${item.description || ""}`) || ORDER_SIDE_LABEL.test(label)) continue;
    const price = Number(item.displayedPrice);
    if (isPriceLine(price, last)) continue;
    const { extreme, gap } = nearestExtreme(price);
    if (gap > price * fraction || taken.has(extreme)) continue;
    const current = best.get(extreme);
    if (!current || gap < current.gap) best.set(extreme, { item, gap });
  }
  if (!best.size) return list;
  const matches = new Map([...best].map(([extreme, { item }]) => [item, extreme]));
  return list.map((item) => {
    const extreme = matches.get(item);
    if (!extreme) return item;
    const price = Number(item.displayedPrice);
    const area = (Array.isArray(areas) ? areas : []).find((candidate) => sameLine(Number(candidate?.price), extreme.price));
    return {
      ...item,
      matchedFrameworkPeriod: extreme.label,
      matchedFrameworkSide: extreme.side,
      // The trader's own price, so the review names the level they drew.
      matchedFrameworkPrice: price,
      matchedAreaType: String(area?.type || (extreme.side === "low" ? "support" : "resistance")),
      matchTolerance: price * fraction,
    };
  });
}

// The visual review with its drawn lines compared with the final framework areas, and the chart
// marked when one of them sits on a framework level.
export function markLinesOnAreas(visualReview = {}, areas = [], tolerance = 0) {
  const levels = Array.isArray(visualReview?.visibleMarkedLevels) ? visualReview.visibleMarkedLevels : [];
  const matched = matchLinesToAreas(levels, areas, tolerance);
  const review = matched === levels ? visualReview : { ...visualReview, visibleMarkedLevels: matched };
  return markChartFromFrameworkLines(review);
}

// The framework levels the trader's drawn lines sit on, nearest to price first.
// Two lines on the same level count once.
export function matchedFrameworkAreas(levels = [], referencePrice = null) {
  const areas = [];
  for (const item of frameworkMatchedLineReads(levels)) {
    const price = positive(item?.matchedFrameworkPrice);
    if (price === null || areas.some((area) => sameLine(area.price, price))) continue;
    areas.push({ price, areaType: String(item?.matchedAreaType || "") });
  }
  const reference = positive(referencePrice);
  return reference === null
    ? areas
    : areas.sort((a, b) => Math.abs(a.price - reference) - Math.abs(b.price - reference));
}

const COUNT_WORDS = { 2: "two", 3: "three", 4: "four", 5: "five", 6: "six" };

// "You marked two framework levels: the A area around 1.2 and the B area around 1.1."
// Only for two or more levels; one level is credited by the first-area strength.
export function markedAreasStrength(areas = [], { label = (type) => type, format = String, entryNumbers = null } = {}) {
  if (!Array.isArray(areas) || areas.length < 2) return "";
  const parts = areas.map((area) => {
    const name = String(label(area.areaType) || "").trim();
    return `the ${name ? `${name} area` : "level"} around ${format(area.price)}`;
  });
  const list = parts.length === 2 ? parts.join(" and ") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  // Which of the marked levels are entry areas ("Entry 3"), when the caller knows.
  const entries = (Array.isArray(entryNumbers) ? entryNumbers : []).filter((number) => number > 0);
  const named = entries.map((number) => `Entry ${number}`);
  const entryNote = !named.length
    ? ""
    : named.length === 1
    ? ` ${named[0]} is one of them.`
    : ` ${named.slice(0, -1).join(", ")} and ${named[named.length - 1]} are among them.`;
  return `You marked ${COUNT_WORDS[areas.length] || areas.length} key levels: ${list}.${entryNote}`;
}

// Which entry (1, 2, 3 in the order they are listed) each marked framework area is; 0 when it is none of them.
// The marked area carries the framework's own price, so the match is within a hair of exact.
export function markedEntryNumbers(areas = [], entries = [], relativeTolerance = 0.00005) {
  const list = Array.isArray(entries) ? entries : [];
  return (Array.isArray(areas) ? areas : []).map((area) => {
    const price = positive(area?.price);
    if (price === null) return 0;
    const index = list.findIndex((entry) => {
      const center = positive(entry?.authoritativeCenter);
      return center !== null && Math.abs(center - price) <= price * relativeTolerance + Number.EPSILON * 100;
    });
    return index + 1;
  });
}

const ORDINAL_WORDS = ["first", "second", "third"];

// Which drawn lines are entry areas (USDCAD H1, 26 Nov 2026: two lines drawn, only 1.42633 was an entry, and the
// review said "Your marked areas match"). None of the wording below may say how the areas are found.

// The lines the trader drew: the chart's own price line, order and Fibonacci lines and a second read of the same line
// are left out. Each keeps the tolerance it was matched with.
export function drawnLevelLines(levels = [], { lastPrices = [] } = {}) {
  const last = (Array.isArray(lastPrices) ? lastPrices : []).map(positive).filter((price) => price !== null);
  const lines = [];
  for (const item of Array.isArray(levels) ? levels : []) {
    if (!isExactLineRead(item)) continue;
    const label = String(item.platformLabel || "");
    if (NOT_A_LEVEL_LINE.test(`${label} ${item.description || ""}`) || ORDER_SIDE_LABEL.test(label)) continue;
    const price = Number(item.displayedPrice);
    if (isPriceLine(price, last)) continue;
    const tolerance = positive(item.matchTolerance) || 0;
    const same = lines.find((line) => Math.abs(line.price - price) <= price * SAME_PRICE);
    if (same) same.tolerance = Math.max(same.tolerance, tolerance);
    else lines.push({ price, tolerance });
  }
  return lines;
}

// A line is an entry when it sits within `fraction` of the entry's price, or within the tolerance it was matched with.
// Of the other lines, those on a take-profit level are listed apart so the review can say that is what they are
// (benchmark 2912: leaving them out made three drawn lines read as "your 2 lines").
export function sortDrawnLines(lines = [], entries = [], targets = [], fraction = 0.0005) {
  const takeProfits = (Array.isArray(targets) ? targets : []).map(positive).filter((price) => price !== null);
  const onEntry = [];
  const other = [];
  const onTarget = [];
  for (const line of Array.isArray(lines) ? lines : []) {
    const price = positive(line?.price);
    if (price === null) continue;
    const allowed = Math.max(positive(line.tolerance) || 0, price * fraction);
    let best = null;
    (Array.isArray(entries) ? entries : []).forEach((entry, index) => {
      const center = positive(entry?.authoritativeCenter);
      if (center === null) return;
      const gap = Math.abs(center - price);
      if (gap <= allowed && (!best || gap < best.gap)) best = { gap, number: index + 1, areaType: String(entry.areaType || "") };
    });
    if (best) onEntry.push({ price, number: best.number, areaType: best.areaType });
    else if (takeProfits.some((target) => Math.abs(target - price) <= price * fraction)) onTarget.push(price);
    else other.push(price);
  }
  onEntry.sort((a, b) => a.number - b.number);
  return { onEntry, other, onTarget };
}

const joinList = (parts) => (parts.length < 3 ? parts.join(" and ") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);

// "1 of your 2 lines matches an entry area: 1.42633 (support-turned-resistance) is Entry 1." Null when none matches.
export function drawnLinesStrength({ onEntry = [], other = [], onTarget = [] } = {}, { label = (type) => type, format = String } = {}) {
  if (!onEntry.length) return null;
  const missed = other.length + onTarget.length;
  const total = onEntry.length + missed;
  if (total === 1) {
    const [only] = onEntry;
    const areas = [{ price: only.price, areaType: only.areaType }];
    return { text: markedEntryStrength(areas, [only.number], { label, format }), short: "Your marked area matches" };
  }
  const named = onEntry.map((item) => {
    const name = String(label(item.areaType) || "").trim();
    return `${format(item.price)}${name ? ` (${name})` : ""} is Entry ${item.number}`;
  });
  const head = !missed
    ? total === 2
      ? "Both of your lines match entry areas"
      : `All ${total} of your lines match entry areas`
    : `${onEntry.length} of your ${total} lines ${onEntry.length === 1 ? "matches an entry area" : "match entry areas"}`;
  const short = !missed
    ? "Your marked areas match"
    : `${onEntry.length} of ${total} lines ${onEntry.length === 1 ? "matches" : "match"}`;
  return { text: `${head}: ${joinList(named)}.`, short };
}

// Why each other line is not an entry, with lines that share a reason in one sentence. `side` is "sell" or "buy",
// `stops` are the review's own stops (past the furthest one the idea is cancelled), `zone` is the price area the
// entries are looked for in, `onTarget` the lines that sit on a take profit. Null when there is nothing to say.
export function drawnLinesNotEntry(other = [], { side, currentPrice = null, stops = [], zone = null, onTarget = [], format = String } = {}) {
  const prices = (Array.isArray(other) ? other : []).map(positive).filter((price) => price !== null);
  if (!prices.length || !["sell", "buy"].includes(side)) return null;
  const sell = side === "sell";
  const stopPrices = (Array.isArray(stops) ? stops : []).map(positive).filter((price) => price !== null);
  const cancel = stopPrices.length ? (sell ? Math.max(...stopPrices) : Math.min(...stopPrices)) : null;
  const current = positive(currentPrice);
  const low = positive(zone?.low);
  const high = positive(zone?.high);
  const takeProfitLines = new Set((Array.isArray(onTarget) ? onTarget : []).map(positive));
  const reasonFor = (price) => {
    if (takeProfitLines.has(price)) return "takeProfit";
    if (cancel !== null && (sell ? price > cancel : price < cancel)) return "cancelled";
    if (current !== null && (sell ? price < current : price > current)) return "wrongSide";
    if (low !== null && high !== null && (price < low * 0.9995 || price > high * 1.0005)) return "outside";
    return "notChosen";
  };
  const groups = new Map();
  for (const price of prices.slice(0, 3)) {
    const reason = reasonFor(price);
    groups.set(reason, [...(groups.get(reason) || []), price]);
  }
  const sentences = [...groups].map(([reason, list]) => {
    const many = list.length > 1;
    const subject = many ? "They are" : "It is";
    const why = {
      takeProfit: () => (many ? "They are at take profit levels for this setup." : "It is at a take profit level for this setup."),
      cancelled: () => `${subject} ${sell ? "above" : "below"} ${format(cancel)}, where the ${side} idea is already cancelled.`,
      wrongSide: () => `${subject} ${sell ? "below" : "above"} the current price, so not a place to ${side} from.`,
      outside: () => `${subject} outside the area where this setup looks for entries.`,
      notChosen: () => `${many ? "They" : "It"} did not qualify as an entry for this setup.`,
    }[reason]();
    const lead = many
      ? `Your lines at ${joinList(list.map(format))} are not entry areas.`
      : `Your line at ${format(list[0])} is not an entry area.`;
    return `${lead} ${why}`;
  });
  return {
    text: sentences.join(" "),
    short: prices.length === 1 ? "1 line is not an entry" : `${prices.length} lines are not entries`,
  };
}

// The trader's own drawn lines that the engine used as entry areas, in entry order (the entries array is the entry
// list: index 0 is Entry 1). A drawn line that reached no framework period is an entry in its own right (the
// price map compares lines with framework levels, and the line reader's own areas are left out of that
// comparison), so nothing else credits it: USDINDEX H4 2026-11-22, the trader's line at 102.227 became Buy 2 and
// "What you did well" only said the pair and timeframe matched.
// Returns { areas: [{ price, areaType }], numbers: [entry numbers] }.
export const DRAWN_LINE_ENTRY_SOURCE = "independent_horizontal_line_reader_exact";
export function drawnLineEntryCredit(entries = []) {
  const areas = [];
  const numbers = [];
  (Array.isArray(entries) ? entries : []).forEach((entry, index) => {
    if (String(entry?.priceSource || "") !== DRAWN_LINE_ENTRY_SOURCE) return;
    const price = positive(entry?.authoritativeCenter);
    if (price === null || areas.some((area) => sameLine(area.price, price))) return;
    areas.push({ price, areaType: String(entry?.areaType || "") });
    numbers.push(index + 1);
  });
  return { areas, numbers };
}

// One marked level that sits on one of the framework's entry areas: "You marked the ... area around 0.68538,
// which is the framework's third entry area (Entry 3)." Several levels are credited by markedAreasStrength.
export function markedEntryStrength(areas = [], entryNumbers = [], { label = (type) => type, format = String } = {}) {
  if (!Array.isArray(areas) || areas.length !== 1) return "";
  const number = Number(entryNumbers?.[0]);
  if (!(number > 0)) return "";
  const name = String(label(areas[0].areaType) || "").trim();
  const ordinal = ORDINAL_WORDS[number - 1];
  return `You marked the ${name ? `${name} area` : "level"} around ${format(areas[0].price)}, which is the coach's ${ordinal ? `${ordinal} ` : ""}entry area (Entry ${number}).`;
}

// The price map only keeps a displayed price when it is within tolerance of one
// framework level, so an exact read that names a framework period is a drawn
// line sitting on a real previous high or low. Lines with no period behind them
// (a gridline, the last-price line) are not.
export function frameworkMatchedLineReads(levels = []) {
  return (Array.isArray(levels) ? levels : []).filter(
    (item) => isExactLineRead(item) && !isOrderLine(item) && Boolean(item?.frameworkPeriodHint || item?.matchedFrameworkPeriod)
  );
}

// A drawn line marks an area when it sits within the fixed tolerance of the
// area's centre, or within the wider tolerance it was matched to the framework
// with (feeds differ by a few pips, so the match tolerance scales with ATR).
export function lineMarksArea(levels = [], center, baseTolerance = 0) {
  const target = positive(center);
  if (target === null) return false;
  return (Array.isArray(levels) ? levels : []).some((item) => {
    if (!isExactLineRead(item) || isOrderLine(item)) return false;
    const allowed = Math.max(Number(baseTolerance) || 0, positive(item?.matchTolerance) || 0);
    return Math.abs(Number(item.displayedPrice) - target) <= allowed;
  });
}

const UNMARKED_CLAIM = /no visible evidence|not marked|could not be verified/i;

// When the visual review called the chart unmarked but a drawn line sits on a
// framework level, the chart is marked. Statements that say otherwise are dropped.
export function markChartFromFrameworkLines(visualReview = {}) {
  if (String(visualReview?.chartMarkingStatus || "").toLowerCase() === "marked") return visualReview;
  if (!frameworkMatchedLineReads(visualReview?.visibleMarkedLevels).length) return visualReview;

  const keep = (items) =>
    (Array.isArray(items) ? items : []).filter((item) => !UNMARKED_CLAIM.test(String(item || "")));

  return {
    ...visualReview,
    chartMarkingStatus: "marked",
    csaLevelVisibility: "partial",
    visualChartStyle: "marked chart",
    csaSimilarities: keep(visualReview?.csaSimilarities),
    csaDifferences: keep(visualReview?.csaDifferences),
    chartSpecificStrengths: keep(visualReview?.chartSpecificStrengths),
    chartSpecificWeaknesses: keep(visualReview?.chartSpecificWeaknesses),
  };
}

// The drawn line (if any) that replaces a period high/low as an entry candidate, or undefined. A line replaces a
// level that is not identical to it when the gap is within `fraction` of price (the long-standing 0.05% rule), or
// when the line has a match tolerance (how far it was matched to a framework level) and the level is the nearest
// period level to the line and within that tolerance. The nearest-only rule keeps a line between two levels from
// swallowing both.
export function supersedingDrawnLine({ candidatePrice, candidatePrices = [], lines = [], fraction = 0.0005 } = {}) {
  const price = positive(candidatePrice);
  if (price === null) return undefined;
  const others = (Array.isArray(candidatePrices) ? candidatePrices : []).map(positive).filter((value) => value !== null);
  for (const line of Array.isArray(lines) ? lines : []) {
    const linePrice = positive(line?.price);
    if (linePrice === null) continue;
    const gap = Math.abs(linePrice - price);
    if (gap === 0) continue;
    if (gap <= linePrice * fraction) return linePrice;
    const tolerance = positive(line?.tolerance);
    if (tolerance !== null && gap <= tolerance) {
      const nearest = Math.min(...others.map((other) => Math.abs(linePrice - other)).filter((distance) => distance > 0), gap);
      if (gap <= nearest) return linePrice;
    }
  }
  return undefined;
}

// The price a line read points at: the exact reader's displayed price, else the first number in the
// approximate price or the platform label.
const readLinePrice = (item) => {
  const direct = positive(item?.displayedPrice);
  if (direct !== null) return direct;
  for (const field of [item?.approximatePrice, item?.platformLabel]) {
    if (field === null || field === undefined) continue;
    const match = String(field).replace(/,/g, "").match(/\d+(?:\.\d+)?/);
    const value = match ? positive(match[0]) : null;
    if (value !== null) return value;
  }
  return null;
};

const reviewMarkingStatus = (review) => {
  const explicit = String(review?.chartMarkingStatus || "").toLowerCase();
  if (["marked", "unmarked", "unclear"].includes(explicit)) return explicit;
  const visibility = String(review?.csaLevelVisibility || "").toLowerCase();
  const style = String(review?.visualChartStyle || "").toLowerCase();
  if (visibility === "not marked" || style.includes("unmarked")) return "unmarked";
  if (["clear", "partial"].includes(visibility) || style.includes("marked chart") || style.includes("clear support")) return "marked";
  return "unclear";
};

// A chart is only "marked" when a line the trader could have drawn was actually read. The image reader's
// "marked" call alone is not evidence: USDINDEX H4, 25 Nov 2026, a clean chart, was told "Levels marked on chart".
// Reads that do not count: no price at all, a printed axis number, and the chart's own last-price line.
export function hasDrawnLineEvidence(visualReview = {}, { axisTicks = [], lastPrice = null } = {}) {
  const reads = [
    ...(Array.isArray(visualReview?.visibleMarkedLevels) ? visualReview.visibleMarkedLevels : []),
    ...(Array.isArray(visualReview?.visibleHorizontalLines) ? visualReview.visibleHorizontalLines : []),
  ];
  const last = positive(lastPrice);
  return reads.some((item) => {
    const price = readLinePrice(item);
    if (price === null) return false;
    if (isPrintedAxisTick(price, axisTicks)) return false;
    if (last !== null && Math.abs(price - last) <= last * 0.0002) return false;
    return true;
  });
}

// "marked" with no drawn line behind it becomes "unclear": neither "you marked levels" nor "you marked nothing".
export function requireLineEvidenceForMarked(visualReview = {}, options = {}) {
  if (reviewMarkingStatus(visualReview) !== "marked") return visualReview;
  if (hasDrawnLineEvidence(visualReview, options)) return visualReview;
  return {
    ...visualReview,
    chartMarkingStatus: "unclear",
    csaLevelVisibility: "unclear",
    visualChartStyle: "unclear",
    csaSimilarities: [],
    csaDifferences: [],
    markedClaimDropped: true,
  };
}

// A line read exactly at a printed axis number is the axis number, not a drawn line (USDINDEX H4, 25 Nov 2026: the
// reader "saw" a dashed line at 104.000; the index's wide 0.25 line tolerance matched it to the week-3 high 103.975,
// so a later step marked the chart again and credited levels the trader never drew). These reads are removed from the
// review before any marking or matching step looks at them. Fewer than three printed ticks: nothing is judged.
export function withoutAxisTickReads(visualReview = {}, axisTicks = []) {
  let removed = 0;
  const keep = (items) => {
    if (!Array.isArray(items)) return items;
    return items.filter((item) => {
      const price = readLinePrice(item);
      // A stop or target near a printed number is still the trader's order (AUDUSD H1, 14 Dec 2026: both were
      // removed, and the review said there was no stop loss and no take profit).
      if (price !== null && !isOrderLine(item) && isPrintedAxisTick(price, axisTicks)) {
        removed += 1;
        return false;
      }
      return true;
    });
  };
  const visibleMarkedLevels = keep(visualReview?.visibleMarkedLevels);
  const visibleHorizontalLines = keep(visualReview?.visibleHorizontalLines);
  if (!removed) return visualReview;
  return { ...visualReview, visibleMarkedLevels, visibleHorizontalLines, axisTickReadsRemoved: removed };
}

// The printed prices of the drawn lines that were credited to a framework level (the lines the review says the
// trader "marked"). The same lines also come back as reference-only levels, which the chart would draw a second
// time as "Level to watch" (USDINDEX H4, 25 Nov 2026: the line at 103.237, credited to Buy 1 at 103.366, was also
// listed as "Level to watch 103.2370").
export function creditedLinePrices(levels = []) {
  return frameworkMatchedLineReads(levels)
    .map((item) => positive(item?.displayedPrice))
    .filter((price) => price !== null);
}

// References that are one of those credited lines are left out of the levels to watch. A reference only counts as
// the line when it sits on the line's printed price (within 0.01% of price), so an unrelated nearby level stays.
export function withoutCreditedLineReferences(references = [], linePrices = [], relativeTolerance = 0.0001) {
  const prices = (Array.isArray(linePrices) ? linePrices : []).map(positive).filter((price) => price !== null);
  const list = Array.isArray(references) ? references : [];
  if (!prices.length) return list;
  return list.filter((reference) => {
    const center = positive(reference?.authoritativeCenter);
    if (center === null) return true;
    return !prices.some((price) => Math.abs(price - center) <= price * relativeTolerance);
  });
}

// A drawn line that sits on a completed period's high or low is an entry candidate in its own right, whether or not
// the AI's own candidate list happens to name it. The list is the vision model's, and it varies from run to run:
// benchmark chart 2902 (USA30 H1, four runs on 26 Nov 2026) had the trader's line at 53275.6 in two runs and not in the
// other two, so Entry 1 flipped between the line and the candle low 53261.4. Here the candidate is built from the line
// read itself.
//
// Only lines that the price map or the final matching put on a framework level count (a loose line stays reference
// only), and only when the nearest period candidate is within that match tolerance (or 0.05% of price), so the
// existing replacement rule swaps the period level for the line instead of keeping both. One line per period level,
// the closest one. Nothing is built when the AI list already has the line's price. `replacesPrice` is the period
// level the line stands in for, so an AI candidate that is just that level can be dropped by the caller.
//
// A read sitting on the last price (within 0.02%, the same allowance hasDrawnLineEvidence uses) is the platform's
// price line, not a line the trader drew (chart 2914: 53496.2, exactly the last price), so it builds nothing.

export function drawnLineCandidatesFromReads({ levels = [], periodCandidates = [], existingPrices = [], lastPrices = [], fraction = 0.0005 } = {}) {
  const last = (Array.isArray(lastPrices) ? lastPrices : []).map(positive).filter((price) => price !== null);
  const periods = (Array.isArray(periodCandidates) ? periodCandidates : []).filter((candidate) => positive(candidate?.price) !== null);
  if (!periods.length) return [];
  const taken = (Array.isArray(existingPrices) ? existingPrices : []).map(positive).filter((price) => price !== null);
  const bestByPeriod = new Map();
  for (const line of frameworkMatchedLineReads(levels)) {
    const price = positive(line?.displayedPrice);
    if (price === null || last.some((other) => Math.abs(price - other) <= other * 0.0002)) continue;
    const nearest = periods
      .map((candidate) => ({ candidate, gap: Math.abs(Number(candidate.price) - price) }))
      .sort((a, b) => a.gap - b.gap)[0];
    const allowed = Math.max(positive(line?.matchTolerance) || 0, price * fraction);
    if (!nearest || nearest.gap > allowed) continue;
    const current = bestByPeriod.get(nearest.candidate);
    if (!current || nearest.gap < current.gap) bestByPeriod.set(nearest.candidate, { price, gap: nearest.gap });
  }
  const built = [];
  for (const [candidate, { price }] of bestByPeriod) {
    if (taken.some((other) => Math.abs(other - price) <= price * SAME_PRICE)) continue;
    built.push({
      ...candidate,
      price,
      zoneLow: price,
      zoneHigh: price,
      exactVisiblePrice: true,
      independentEntryEvidence: true,
      structuralEvidence: `exact line drawn at ${price} on the ${candidate.sourcePeriod || candidate.sourceDay || "framework"} ${candidate.sourceExtreme || "level"}`,
      builtFromDrawnLine: true,
      replacesPrice: Number(candidate.price),
    });
  }
  return built;
}

// The AI-listed candidates that are only the period level a line has replaced.
export function withoutReplacedPeriodCandidates(listed = [], lineBuilt = []) {
  const list = Array.isArray(listed) ? listed : [];
  const replaced = (Array.isArray(lineBuilt) ? lineBuilt : []).map((item) => positive(item?.replacesPrice)).filter((price) => price !== null);
  if (!replaced.length) return list;
  return list.filter((candidate) => {
    const price = positive(candidate?.price);
    return price === null || !replaced.some((other) => Math.abs(other - price) <= other * SAME_PRICE);
  });
}

// TradingView's price line reads as a drawn line when the price was misread by a little (GBPUSD H1, 1 Jan 2027:
// 1.26609 read for 1.26669, so the red line at 1.26669 was "a line you drew"). A line this close to the price but
// not on it is the sign to read the price again.
export function lineReadsNearPrice(visualReview = {}, { lastPrices = [], marketPrice = null, near = 0.001, same = 0.0002 } = {}) {
  const read = (Array.isArray(lastPrices) ? lastPrices : []).map(positive).filter((price) => price !== null);
  const references = positive(marketPrice) === null ? read : [...read, positive(marketPrice)];
  const prices = [
    ...(Array.isArray(visualReview?.visibleMarkedLevels) ? visualReview.visibleMarkedLevels : []),
    ...(Array.isArray(visualReview?.visibleHorizontalLines) ? visualReview.visibleHorizontalLines : []),
  ].map(readLinePrice);
  for (const candidate of visualReview?.chartNativeEntryFallback?.candidates || []) {
    if (candidate?.exactVisiblePrice === true && /\bline\b/i.test(String(candidate.structuralEvidence || ""))) prices.push(positive(candidate.price));
  }
  return prices.some((price) => price !== null &&
    references.some((other) => Math.abs(price - other) <= other * near) &&
    !read.some((other) => Math.abs(price - other) <= other * same));
}

// Removes the reads that sit on the price given: they are the chart's price line. Order lines stay.
export function withoutPriceLineReads(visualReview = {}, price = null, same = 0.0002) {
  const last = positive(price);
  if (last === null) return visualReview;
  let removed = 0;
  const keep = (items) => {
    if (!Array.isArray(items)) return items;
    return items.filter((item) => {
      const value = readLinePrice(item);
      if (value === null || isOrderLine(item) || Math.abs(value - last) > last * same) return true;
      removed += 1;
      return false;
    });
  };
  const visibleMarkedLevels = keep(visualReview?.visibleMarkedLevels);
  const visibleHorizontalLines = keep(visualReview?.visibleHorizontalLines);
  if (!removed) return visualReview;
  return { ...visualReview, visibleMarkedLevels, visibleHorizontalLines, priceLineReadsRemoved: removed };
}
