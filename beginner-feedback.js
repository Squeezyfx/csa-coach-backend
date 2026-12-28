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
  const source = isObject(body) ? body : {};
  const trade = {
    direction: normalizeTradeDirection(firstPresent(source, ["direction", "tradeDirection", "trade_direction", "side"])),
    outcome: normalizeTradeOutcome(firstPresent(source, ["outcome", "tradeOutcome", "trade_outcome", "result"])),
    entryPrice: parseTradePrice(firstPresent(source, ["entryPrice", "entry_price", "entry", "plannedEntry", "planned_entry"])),
    stopLoss: parseTradePrice(firstPresent(source, ["stopLoss", "stop_loss", "stop", "plannedStop", "planned_stop", "sl"])),
    takeProfit: parseTradePrice(firstPresent(source, ["takeProfit", "take_profit", "target", "plannedTarget", "planned_target", "tp"])),
    exitPrice: parseTradePrice(firstPresent(source, ["exitPrice", "exit_price", "exit", "closePrice", "close_price"])),
  };
  trade.hasAny = Object.values(trade).some((value) => value !== null && value !== false);
  return trade;
}

export function structuredTradeSummary(trade) {
  if (!trade?.hasAny) return "";
  const parts = [];
  if (trade.direction) parts.push(`Direction: ${trade.direction}`);
  if (trade.outcome) parts.push(`Outcome: ${trade.outcome}`);
  if (trade.entryPrice) parts.push(`Entry: ${trade.entryPrice}`);
  if (trade.stopLoss) parts.push(`Stop loss: ${trade.stopLoss}`);
  if (trade.takeProfit) parts.push(`Take profit: ${trade.takeProfit}`);
  if (trade.exitPrice) parts.push(`Exit: ${trade.exitPrice}`);
  return parts.length ? `Trader-provided trade details — ${parts.join("; ")}.` : "";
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

export function deriveTopMistake({ mistakes = [], tradeMistakes = [], weaknesses = [], outcome = null, overallScore = null } = {}) {
  const fromMistakes = [...(Array.isArray(tradeMistakes) ? tradeMistakes : []), ...(Array.isArray(mistakes) ? mistakes : [])]
    .map((item) => ({ title: mistakeTitle(item), severity: cleanText(item?.severity || item?.tag || "REVIEW").toUpperCase() || "REVIEW" }))
    .find((item) => item.title && !isNoMistakeTitle(item.title));
  if (fromMistakes) return fromMistakes;

  const fromWeakness = (Array.isArray(weaknesses) ? weaknesses : []).map(weaknessTitle).find(Boolean);
  if (fromWeakness) return { title: fromWeakness, severity: "REVIEW" };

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
      title: mistakeTitle(item),
      severity: cleanText(item?.severity || item?.tag || "REVIEW").toUpperCase() || "REVIEW",
      tag: cleanText(item?.severity || item?.tag || "REVIEW").toUpperCase() || "REVIEW",
      label: cleanText(item?.severity || item?.tag || "REVIEW").toUpperCase() || "REVIEW",
      detail: cleanText(item?.detail || ""),
      correction: cleanText(item?.correction || ""),
      summary: cleanText(item?.summary || ""),
    }))
    .filter((item) => item.title);
  const real = list.filter((item) => !isNoMistakeTitle(item.title));
  if (real.length) return real.slice(0, 5);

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

export function buildChartRead({ facts = {}, finalFeedback = {}, structuredTrade = null } = {}) {
  const direction = cleanText(facts.direction || finalFeedback.directionalBias).toLowerCase();
  const trend =
    direction === "bullish" ? "Price is biased upwards (bullish)."
    : direction === "bearish" ? "Price is biased downwards (bearish)."
    : "No clear directional bias yet — more price action is needed.";

  const entries = [finalFeedback.entry1, finalFeedback.entry2, finalFeedback.entry3].filter(Boolean);
  const supportEntry = entries.find((entry) => /support|demand/i.test(cleanText(entry.areaType)));
  const resistanceEntry = entries.find((entry) => /resistance|supply/i.test(cleanText(entry.areaType)));
  const support = areaText(supportEntry) || areaText(facts.nearestSupport) || null;
  const resistance = areaText(resistanceEntry) || areaText(facts.nearestResistance) || null;

  const currentPrice = parseTradePrice(facts.currentPrice);
  let location = "Price location versus support/resistance was not verified on this chart.";
  if (support && resistance) location = `Price is between support (${support}) and resistance (${resistance}).`;
  else if (resistance) location = `Nearest resistance above is ${resistance}; avoid buying straight into it without confirmation.`;
  else if (support) location = `Nearest support below is ${support}; a hold/retest there matters more than chasing price.`;
  else if (entries.length) location = `Planned entry area: ${areaText(entries[0])}. Wait for price to reach it and confirm.`;

  const lastCandles =
    cleanText(facts.lastCandles) ||
    (structuredTrade?.outcome === "loss"
      ? "This was a losing trade, so judge the entry location and confirmation, not the outcome alone."
      : "Judge the last candles by whether they confirm at a level, not by one candle alone.");

  return { trend, support, resistance, location, lastCandles, currentPrice };
}

export function buildBeginnerSummary({ finalFeedback = {}, facts = {}, structuredTrade = null, chartOverlay = null } = {}) {
  const scores = isObject(finalFeedback.scores) ? finalFeedback.scores : {};
  const overall = Number(scores.overall ?? finalFeedback.overallScore100 ?? finalFeedback.confidence);
  const overallScore100 = Number.isFinite(overall) ? Math.max(0, Math.min(100, Math.round(overall))) : null;
  const outcome = structuredTrade?.outcome || facts?.trade?.outcome || null;
  const weaknesses = Array.isArray(finalFeedback.weaknesses) ? finalFeedback.weaknesses : [];
  const topMistake = deriveTopMistake({
    mistakes: finalFeedback.mistakes || [],
    tradeMistakes: finalFeedback.tradeMistakes || [],
    weaknesses,
    outcome,
    overallScore: overallScore100,
  });

  const verdictLabel =
    cleanText(finalFeedback.verdictLabel) ||
    (outcome === "loss" && topMistake
      ? `Loss review: fix ${topMistake.title.toLowerCase()} before the next trade.`
      : overallScore100 !== null && overallScore100 < 60
        ? "Avoid forcing a trade here — wait for a clearer entry area."
        : overallScore100 !== null && overallScore100 >= 75
          ? "Setup looks structured — still wait for confirmation at the level."
          : "Review complete — one clear fix before the next trade.");

  const oneNextAction =
    cleanText(finalFeedback.nextSteps?.[0]) ||
    cleanText(finalFeedback.nextAction) ||
    (topMistake ? `Next trade, fix this first: ${topMistake.title.toLowerCase()}.` : "Wait for price to reach a clear level, then look for confirmation.");

  return {
    verdictLabel,
    overallScore100,
    oneNextAction,
    chartRead: buildChartRead({ facts, finalFeedback, structuredTrade }),
    topMistake,
    structuredTrade: structuredTrade?.hasAny ? structuredTrade : null,
    annotations: buildAnnotationPayload({ chartOverlay, finalFeedback, topMistake, oneNextAction, structuredTrade }),
  };
}

/**
 * Beginner annotation payload for drawing on the UPLOADED chart. Derived from
 * the existing chart overlay elements (screenshot pixel coordinates); when the
 * overlay is unavailable we say so plainly instead of inventing coordinates.
 */
export function buildAnnotationPayload({ chartOverlay = null, finalFeedback = {}, topMistake = null, oneNextAction = "", structuredTrade = null } = {}) {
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

  return {
    status: zones.length ? (chartOverlay?.status || "partial") : "unavailable",
    coordinateSpace: zones.length ? "uploaded_image_pixels" : null,
    imageWidth: chartOverlay?.imageWidth ?? null,
    imageHeight: chartOverlay?.imageHeight ?? null,
    zones,
    entry: structuredTrade?.entryPrice
      ? { price: structuredTrade.entryPrice, direction: structuredTrade.direction, label: `${structuredTrade.direction || "trade"} entry ${structuredTrade.entryPrice}` }
      : zones.find((zone) => zone.kind === "entry_area") || null,
    mistake: topMistake ? { title: topMistake.title, label: `Mistake to fix: ${topMistake.title}` } : null,
    fix: oneNextAction || null,
    reasons: Array.isArray(chartOverlay?.reasons) ? chartOverlay.reasons : zones.length ? [] : ["price axis could not be calibrated from the screenshot"],
  };
}

function reviewMistakeTitles(review) {
  const raw = isObject(review?.raw_ai_response) ? review.raw_ai_response : {};
  const candidates = [
    raw?.dashboard?.beginnerSummary?.topMistake,
    raw?.beginnerSummary?.topMistake,
    review?.beginnerSummary?.topMistake,
    ...(Array.isArray(raw?.dashboard?.mistakes) ? raw.dashboard.mistakes : []),
    ...(Array.isArray(raw?.mistakes) ? raw.mistakes : []),
    ...(Array.isArray(review?.mistakes) ? review.mistakes : []),
    ...(Array.isArray(review?.tradeMistakes) ? review.tradeMistakes : []),
  ];
  const titles = [];
  for (const candidate of candidates) {
    const title = mistakeTitle(candidate);
    if (title && !isNoMistakeTitle(title) && !titles.some((item) => item.toLowerCase() === title.toLowerCase())) {
      titles.push(title);
    }
  }
  // Older Starter rows may only carry weaknesses; use the first weakness head
  // so a repeated pattern can still be named honestly.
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
export function aggregateRepeatedMistakes(reviews = []) {
  const list = Array.isArray(reviews) ? reviews : [];
  const totalReviews = list.length;
  const counts = new Map();
  for (const review of list) {
    for (const title of reviewMistakeTitles(review)) {
      const key = title.toLowerCase();
      const existing = counts.get(key) || { title, count: 0 };
      existing.count += 1;
      counts.set(key, existing);
    }
  }
  const repeatedMistakes = [...counts.values()]
    .map((item) => ({
      ...item,
      totalReviews,
      share: totalReviews ? Math.round((item.count / totalReviews) * 100) / 100 : 0,
    }))
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
  const topRepeatedMistake = repeatedMistakes.find((item) => item.count >= 2) || null;
  return {
    repeatedMistakes,
    topRepeatedMistake,
    repeatedMistakeMessage: topRepeatedMistake
      ? `Repeated in ${topRepeatedMistake.count} of ${totalReviews} reviews: ${topRepeatedMistake.title.toLowerCase()}.`
      : totalReviews >= 2
        ? "No single mistake has repeated yet — keep reviewing to reveal the pattern."
        : "Run one more review to see which mistake repeats.",
  };
}
