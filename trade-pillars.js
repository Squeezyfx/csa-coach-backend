// Plain-language trade review organised around the five things that decide
// whether a trade was a good one:
//   1. Entry area   - was it taken at a real support/resistance or supply/demand level?
//   2. Entry trigger - did a trigger candle/pattern confirm the level was holding?
//   3. Exit         - where were the stop loss and take profit placed?
//   4. Risk         - how much was risked for the reward (risk-to-reward)?
//   5. Management   - breakeven, partial close, trailing stop.
// Pure functions only: no I/O, no model calls. Every figure is computed from
// facts the engine already verified (the placed order read from the chart,
// structural levels, current price, candles).
//
// Style rule: every line is one short bullet, one idea, about one line long,
// so a brand-new trader can scan it in seconds. Each item also carries a
// 2-5 word `short` headline for the summary boxes, so those and the full
// coaching bullets are never the same sentence twice.

export const PILLAR_ORDER = ["trade", "entry", "trigger", "exit", "risk", "management"];

export const PILLAR_LABELS = {
  trade: "Trade",
  entry: "Entry area",
  trigger: "Entry trigger",
  exit: "Exit",
  risk: "Risk",
  management: "Trade management",
};

const WHY = {
  noStop: "It limits your loss if you are wrong.",
  stopInside: "Price often pokes into a level, then reverses.",
  noTarget: "Without a target you can't judge the trade.",
  targetBeyond: "Price often stalls at key levels.",
  rewardRisk: "Aim for 1.5 to 2 times more reward than risk.",
  trend: "Trading with the trend gives better odds.",
  trigger: "A trigger candle confirms the level is holding.",
  loss: "Stick to your stop and don't widen it.",
  early: "Early entries have less confirmation.",
};

const num = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

// The chart's last price, or null when it is far from market data that could not be matched to it.
const readCurrentPrice = (facts) => (facts?.priceUnreliable === true ? null : num(facts?.currentPrice));

const compactSymbol = (symbol = "") =>
  String(symbol || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

export function fmtPrice(value) {
  const n = num(value);
  if (n === null) return "";
  if (Math.abs(n) >= 1000) return n.toFixed(2);
  if (Math.abs(n) >= 100) return n.toFixed(3);
  if (Math.abs(n) >= 10) return n.toFixed(4);
  return n.toFixed(5);
}

// Distance in pips for standard FX pairs, and for gold and the US Dollar Index with a fixed pip
// (gold 1.00, so 95.6 points is 95.6 pips; dollar index 0.01). Anything else (silver, crypto, other
// indices) stays in plain price points, where "pips" would mean different things.
// Gold is always shown to one decimal (95.6, 192.3). Env GOLD_INDEX_PIPS=off puts gold and the
// dollar index back to points.
const goldIndexPip = (code) => {
  if (String(process.env.GOLD_INDEX_PIPS || "").trim().toLowerCase() === "off") return null;
  if (/^XAU[A-Z]{3}$/.test(code)) return { size: 1, oneDecimal: true };
  if (/^(USDINDEX|DXY|USDOLLARINDEX|USDX)$/.test(code)) return { size: 0.01, oneDecimal: false };
  return null;
};

// Instruments that are NOT a forex pair although their code may be six letters: metals and every coin the page offers.
// A six-letter coin code (ETCUSD, DOTUSD, SOLUSD, ADAUSD ...) used to be read as a currency pair, so a 0.13 move was "1316
// pips" and a 0.3 lot "risked $3,949" (ETCUSD H4, 2026-11-23). COIN_RISK_UNITS=off restores that.
const COIN_BASES = "BTC|ETH|LTC|XRP|SOL|ADA|DOGE|BCH|BNB|AVAX|LINK|DOT|MATIC|POL|TRX|UNI|ATOM|NEAR|APT|SUI|FIL|ETC|XLM|SHIB|PEPE";
const NON_FX_OLD = /XAU|XAG|XPT|XPD|BTC|ETH|LTC|XRP/;
const NON_FX_NEW = new RegExp(`XAU|XAG|XPT|XPD|BTC|ETH|LTC|XRP|^(?:${COIN_BASES})`);
const nonFx = (code) =>
  (String(process.env.COIN_RISK_UNITS || "").trim().toLowerCase() === "off" ? NON_FX_OLD : NON_FX_NEW).test(code);
// A coin the page offers (BTCUSD, ETCUSD, XLMUSD ...), as opposed to a metal or index.
const COIN_CODE = new RegExp(`^(?:${COIN_BASES})`);
const isCoinCode = (code) => COIN_CODE.test(code);

export function priceDistance(diff, symbol = "") {
  const abs = Math.abs(Number(diff));
  if (!Number.isFinite(abs)) return { value: null, text: "" };
  const code = compactSymbol(symbol);
  const isFxPair = /^[A-Z]{6}$/.test(code) && !nonFx(code);
  const fixed = goldIndexPip(code);
  if (isFxPair || fixed) {
    const pipSize = fixed ? fixed.size : code.includes("JPY") ? 0.01 : 0.0001;
    const pips = abs / pipSize;
    const rounded = pips >= 10 && !fixed?.oneDecimal ? Math.round(pips) : Math.round(pips * 10) / 10;
    return { value: abs, text: `${rounded} ${rounded === 1 ? "pip" : "pips"}` };
  }
  // A coin under one dollar needs its small digits (0.017, not 0.02; 0.000012, not 0).
  const rounded = abs >= 100 ? Math.round(abs * 10) / 10 : abs >= 1 || abs === 0 ? Math.round(abs * 100) / 100 : Number(abs.toPrecision(2));
  // A coin's move is a dollar amount per coin ("$0.0028 per coin"): "0.0028 points" read like a currency pip count on a cheap
  // coin (XLMUSD H4, 2026-11-23). COIN_DOLLAR_UNITS=off goes back to "points".
  if (isCoinCode(code) && String(process.env.COIN_DOLLAR_UNITS || "").trim().toLowerCase() !== "off") {
    // maximumFractionDigits: toLocaleString keeps only three decimals by default, which would turn 0.0028 into 0.003.
    return { value: abs, text: `$${rounded.toLocaleString("en-US", { maximumFractionDigits: 10 })} per coin` };
  }
  return { value: abs, text: `${rounded} points` };
}

// Every structural price the engine knows about, de-duplicated and sorted.
export function collectStructuralLevels(facts = {}, { includeInProgress = false } = {}) {
  const sources = [
    ...(Array.isArray(facts?.selectorDiagnostics?.structuralCandidates)
      ? facts.selectorDiagnostics.structuralCandidates
      : []),
    ...(Array.isArray(facts?.activeEntryAreas) ? facts.activeEntryAreas : []),
    ...(Array.isArray(facts?.structuralReferenceAreas) ? facts.structuralReferenceAreas : []),
  ];

  // A level the AI only read off the chart picture (a dashed line it described, which can be the
  // chart's own last-price line) has no completed period behind it. Targets and stops come from
  // completed periods' highs and lows, so such a level is left out whenever the review has any.
  const hasCompletedPeriodLevel = sources.some((item) => item?.sourcePeriod || item?.sourceDay || item?.frameworkPeriod);
  const isChartReadOnly = (item) =>
    !item?.frameworkPeriod && !item?.sourcePeriod && !item?.sourceDay &&
    String(item?.priceSource || "").includes("independent_horizontal_line_reader");

  const prices = [];
  for (const item of sources) {
    // Structural candidates that failed the framework's own checks are noise.
    if (item?.structurallyValid === false) continue;
    if (hasCompletedPeriodLevel && isChartReadOnly(item)) continue;
    const low = num(item?.zoneLow);
    const high = num(item?.zoneHigh);
    // The selector reports candidates as chartReconciledPrice/frameworkPrice,
    // entry areas as authoritativeCenter.
    const price =
      num(item?.price) ??
      num(item?.chartReconciledPrice) ??
      num(item?.frameworkPrice) ??
      num(item?.authoritativeCenter) ??
      (low !== null && high !== null ? (low + high) / 2 : null);
    if (price !== null && price > 0) prices.push(price);
  }

  // Today's unfinished period cannot source an entry, but its high/low so far
  // is a fair take-profit target or place to put a stop.
  if (includeInProgress) {
    const live = facts?.selectorDiagnostics?.inProgressPeriodInventory;
    for (const period of Array.isArray(live) ? live : []) {
      for (const value of [period?.high, period?.low]) {
        const price = num(value);
        if (price !== null && price > 0) prices.push(price);
      }
    }
  }

  // The chart's own last-price line is sometimes read as a "level" (EURCHF W1
  // reported a resistance at exactly the close, 0.93173). A target or stop
  // sitting on the current price is not a key level, so leave it out.
  const current = readCurrentPrice(facts);
  const notOnCurrentPrice = (price) =>
    current === null || Math.abs(price - current) > price * 0.00003;
  const keyPrices = prices.filter(notOnCurrentPrice);

  keyPrices.sort((a, b) => a - b);
  const levels = [];
  for (const price of keyPrices) {
    if (!levels.length || Math.abs(price - levels[levels.length - 1]) > price * 0.00003) {
      levels.push(price);
    }
  }
  return levels;
}

// Looks for a trigger candle at the entry price: a rejection candle (long
// wick that pushed into the level and closed back away from it) or an
// engulfing candle. Reports what the chart shows at that level; it cannot
// know which candle the trader actually clicked on.
export function detectEntryTrigger({ candles = [], price, direction, lookback = 48 } = {}) {
  const level = num(price);
  const side = direction === "buy" || direction === "sell" ? direction : null;
  const rows = (Array.isArray(candles) ? candles : [])
    .map((c) => ({
      datetime: c?.datetime || null,
      open: num(c?.open),
      high: num(c?.high),
      low: num(c?.low),
      close: num(c?.close),
    }))
    .filter(
      (c) =>
        c.open !== null &&
        c.high !== null &&
        c.low !== null &&
        c.close !== null &&
        c.high >= c.low
    )
    .sort((a, b) => String(a.datetime).localeCompare(String(b.datetime)))
    .slice(-lookback);

  if (level === null || !side || rows.length < 5) {
    return { found: false, candlesChecked: rows.length };
  }

  const tol = level * 0.0004;

  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const c = rows[i];
    const range = c.high - c.low;
    if (range <= 0) continue;
    const prev = i > 0 ? rows[i - 1] : null;

    if (side === "sell") {
      const reached = c.high >= level - tol && c.high <= level + tol * 2;
      if (!reached) continue;
      const upperWick = c.high - Math.max(c.open, c.close);
      if (upperWick / range >= 0.55 && (c.close - c.low) / range <= 0.45) {
        return { found: true, type: "rejection", datetime: c.datetime, candlesChecked: rows.length };
      }
      if (
        prev &&
        prev.close > prev.open &&
        c.close < c.open &&
        c.open >= prev.close - tol * 0.25 &&
        c.close <= prev.open + tol * 0.25
      ) {
        return { found: true, type: "engulfing", datetime: c.datetime, candlesChecked: rows.length };
      }
    } else {
      const reached = c.low <= level + tol && c.low >= level - tol * 2;
      if (!reached) continue;
      const lowerWick = Math.min(c.open, c.close) - c.low;
      if (lowerWick / range >= 0.55 && (c.high - c.close) / range <= 0.45) {
        return { found: true, type: "rejection", datetime: c.datetime, candlesChecked: rows.length };
      }
      if (
        prev &&
        prev.close < prev.open &&
        c.close > c.open &&
        c.open <= prev.close + tol * 0.25 &&
        c.close >= prev.open - tol * 0.25
      ) {
        return { found: true, type: "engulfing", datetime: c.datetime, candlesChecked: rows.length };
      }
    }
  }

  return { found: false, candlesChecked: rows.length };
}

function triggerExplanation(dir) {
  if (dir === "sell") {
    return "Wait for a trigger candle at the level: a long upper wick that closes back down, or a bearish engulfing candle (a big down candle).";
  }
  if (dir === "buy") {
    return "Wait for a trigger candle at the level: a long lower wick that closes back up, or a bullish engulfing candle (a big up candle).";
  }
  return "Wait for a trigger candle at the level, such as a rejection wick or an engulfing candle.";
}

const RISK_RULE =
  "Aim for at least 1.5 to 2 times more reward than risk. Risk only a small share of your account (many use 1%).";

const PLAN_MANAGEMENT =
  "Plan ahead: move your stop to breakeven (your entry price), take some profit (a partial close), or trail your stop.";

// ---------------------------------------------------------- take-profit ladder
// The last take profit is the main swing in the trade's direction: the swing
// low for a sell, the swing high for a buy. Key levels between the entry and
// that swing become TP1, TP2 (at most two, spread out). Without a usable swing
// the ladder is the single next key level, as before.

// The main swing in the profit direction, if it lies beyond `origin`.
export function finalSwingTarget(facts = {}, origin, isSell) {
  const start = num(origin);
  if (start === null) return null;
  const fib = facts?.selectorDiagnostics?.fibonacci;
  const swing = isSell ? num(fib?.swingLow) : num(fib?.swingHigh);
  if (swing === null || swing <= 0) return null;
  const gap = start * 0.0003;
  return (isSell ? swing < start - gap : swing > start + gap) ? swing : null;
}

// Where the final take profit goes: slightly INSIDE the main swing, so a sell's last target sits a little above the
// lowest price and a buy's a little below the highest (price often turns just short of the extreme, and a sell closes
// on the ask). The distance is a quarter of an average candle (plus the typical spread for a sell), never more than a
// tenth of the way from the entry to the swing; with no candle data, 0.05% of the price. The swing itself stays the
// yardstick a trader's own take profit is judged against (finalSwingTarget). FINAL_TP_INSIDE=off puts it back on the swing.
export function finalTpTarget(facts = {}, origin, isSell) {
  const swing = finalSwingTarget(facts, origin, isSell);
  if (swing === null) return null;
  if (typeof process !== "undefined" && String(process.env?.FINAL_TP_INSIDE || "on").toLowerCase() === "off") return swing;
  const start = num(origin);
  const avgRange = num(facts?.volatility?.avgRange);
  const spread = isSell ? typicalSpread(facts?.instrument) : 0;
  const wanted = (avgRange !== null ? avgRange * 0.25 : start * 0.0005) + spread;
  const buffer = Math.min(wanted, Math.abs(start - swing) * 0.1);
  const target = isSell ? swing + buffer : swing - buffer;
  const gap = start * 0.0003;
  return (isSell ? target < start - gap : target > start + gap) ? target : swing;
}

// A take profit nearer to the entry than the stop pays less than it risks (USDCAD H1, 28 Nov 2026: TP1 12 pips
// away with a 15 pip stop; USDINDEX: 4 against 6), so such a level is not offered as TP1 or TP2. The final swing
// target is kept whatever its distance. NEAR_TP_FILTER=off offers the near levels again.
const nearTargetFilterOn = () =>
  !(typeof process !== "undefined" && String(process.env?.NEAR_TP_FILTER || "on").toLowerCase() === "off");

// [{ price, final }] ordered nearest to farthest, at most `maxIntermediate`
// key levels plus the final swing target. `minDistance` is the stop distance, measured from `entry`.
export function buildTargetLadder({ levels = [], origin, isSell, finalTarget = null, maxIntermediate = 2, minDistance = null, entry = null }) {
  const start = num(origin);
  if (start === null) return [];
  const gap = start * 0.0003;
  const beyond = levels
    .filter((l) => (isSell ? l < start - gap : l > start + gap))
    .sort((a, b) => (isSell ? b - a : a - b));
  const from = num(entry) ?? start;
  const least = nearTargetFilterOn() ? num(minDistance) : null;
  const farEnough = (l) => least === null || Math.abs(l - from) >= least;

  if (finalTarget === null) {
    // With no swing there is only one target: the first level worth the stop, else the nearest there is.
    return beyond.length ? [{ price: beyond.find(farEnough) ?? beyond[0], final: false }] : [];
  }

  const between = beyond.filter((l) => farEnough(l) && Math.abs(l - finalTarget) > gap && (isSell ? l > finalTarget : l < finalTarget));
  const picks = Math.min(maxIntermediate, between.length);
  const chosen = [];
  for (let k = 1; k <= picks; k++) {
    const index = Math.min(between.length - 1, Math.max(0, Math.round((k * (between.length + 1)) / (picks + 1)) - 1));
    if (!chosen.includes(between[index])) chosen.push(between[index]);
  }
  return [
    ...chosen.map((price) => ({ price, final: false })),
    { price: finalTarget, final: true },
  ];
}

// "Take profit: ..." wording for a ladder (without the leading "Take profit(s):").
function describeLadder(ladder, isSell) {
  const swingWord = isSell ? "swing low" : "swing high";
  const keyWord = isSell ? "key low" : "key high";
  const justInside = isSell ? "just above" : "just below";
  if (ladder.length === 1) {
    return ladder[0].final
      ? `Take profit: ${justInside} the main ${swingWord}, at ${fmtPrice(ladder[0].price)}.`
      : `Take profit: the next ${keyWord} at ${fmtPrice(ladder[0].price)}.`;
  }
  const parts = ladder.map((t, i) =>
    t.final ? `final TP ${fmtPrice(t.price)} (${justInside} the main ${swingWord})` : `TP${i + 1} ${fmtPrice(t.price)}`
  );
  return `Take profits: ${parts.join(", ")}.`;
}

// ------------------------------------------------------------ planned stop loss

// Average high-low range of the last `lookback` candles: how far one normal
// candle travels on this chart. Null with too few candles.
export function averageCandleRange(candles = [], lookback = 14) {
  const ranges = (Array.isArray(candles) ? candles : [])
    .map((c) => ({ datetime: c?.datetime || null, high: num(c?.high), low: num(c?.low) }))
    .filter((c) => c.high !== null && c.low !== null && c.high >= c.low)
    .sort((a, b) => String(a.datetime).localeCompare(String(b.datetime)))
    .slice(-lookback)
    .map((c) => c.high - c.low);
  if (ranges.length < 5) return null;
  const mean = ranges.reduce((sum, value) => sum + value, 0) / ranges.length;
  return mean > 0 ? mean : null;
}

const MAJOR_FX = new Set(["EURUSD", "GBPUSD", "USDJPY", "USDCHF", "USDCAD", "AUDUSD", "NZDUSD"]);
const NON_FX = { test: nonFx };

// Typical broker spread, in price units. A planned stop has to survive it
// (a sell's stop is hit on the ask), and the chart does not show it. Unknown
// instruments (indices, crypto) get 0 rather than a guess.
export function typicalSpread(symbol = "") {
  const code = compactSymbol(symbol);
  if (code === "XAUUSD") return 0.3;
  if (code === "XAGUSD") return 0.03;
  if (!/^[A-Z]{6}$/.test(code) || NON_FX.test(code)) return 0;
  const pip = code.includes("JPY") ? 0.01 : 0.0001;
  return (MAJOR_FX.has(code) ? 1 : 2) * pip;
}

// The tightest stop worth suggesting. The entry price is not known exactly (a
// trader may enter on a candle break or close), so a stop of a couple of pips
// would be stopped out by noise. FX only; other instruments rely on the
// average candle range alone.
export function minimumStopFloor(symbol = "") {
  const code = compactSymbol(symbol);
  if (!/^[A-Z]{6}$/.test(code) || NON_FX.test(code)) return 0;
  return 6 * (code.includes("JPY") ? 0.01 : 0.0001);
}

// { price, level, keyLevel, spread, riskDistance } for the stop of a planned trade
// from `center`. The price sits beyond the key level (or the entry zone) by the spread, and
// riskDistance includes it. `level` is the key level itself, which the text names.
function planStopFor({ facts, area, center, levels, isSell }) {
  const avgRange = num(facts?.volatility?.avgRange);
  const sameLevel = center * 0.00005;
  const spread = typicalSpread(facts?.instrument);
  const floor = minimumStopFloor(facts?.instrument);
  const minDist = Math.max(avgRange !== null ? avgRange : center * 0.0003, floor);
  const maxDist = avgRange !== null ? Math.max(avgRange, floor) * 2.5 : Infinity;
  const buffer = avgRange !== null ? avgRange * 0.1 : center * 0.0001;

  // Backup entries on the stop side of the entry: a separate trade, so the
  // stop belongs in front of them when there is room.
  const backups = (Array.isArray(facts?.activeEntryAreas) ? facts.activeEntryAreas : [])
    .map((a) => num(a?.authoritativeCenter))
    .filter((p) => p !== null && (isSell ? p > center + sameLevel : p < center - sameLevel));
  const isBackup = (level) => backups.some((p) => Math.abs(p - level) <= sameLevel);
  const nearestBackup = backups.length ? Math.min(...backups.map((p) => Math.abs(p - center))) : null;
  const roomBeforeBackup = nearestBackup !== null && nearestBackup > minDist;

  // A typed entry on the near side of the area only fills after price has crossed the area, so the
  // stop has to clear the area as well as the entry.
  const areaEdge = isSell ? num(area?.zoneHigh) : num(area?.zoneLow);
  const clearOf = areaEdge === null ? center : isSell ? Math.max(center, areaEdge) : Math.min(center, areaEdge);
  const candidates = levels
    .filter((l) => (isSell ? l > clearOf : l < clearOf))
    .filter((l) => {
      const dist = Math.abs(l - center);
      if (dist < minDist || dist > maxDist || isBackup(l)) return false;
      return !roomBeforeBackup || dist < nearestBackup - sameLevel;
    })
    .sort((a, b) => Math.abs(a - center) - Math.abs(b - center));
  if (candidates.length) {
    const level = candidates[0];
    return {
      price: isSell ? level + spread : level - spread,
      level,
      keyLevel: true,
      spread,
      riskDistance: Math.abs(level - center) + spread,
    };
  }

  const edge = areaEdge;
  const edgeDist = edge !== null ? Math.max(0, isSell ? edge - center : center - edge) : 0;
  let dist = Math.max(minDist, edgeDist + buffer) + spread;
  if (roomBeforeBackup && dist >= nearestBackup) dist = Math.max(minDist + spread, nearestBackup - buffer);
  return {
    price: isSell ? center + dist : center - dist,
    keyLevel: false,
    spread,
    riskDistance: dist,
  };
}

// ---------------------------------------------------------------- account risk
// How much of the account one trade puts at risk, from the account balance and
// lot size the trader entered. The chart cannot show either, so both are
// optional; with them missing the review says the risk is unknown.

const QUOTE_TO_USD = {
  EUR: 1.08,
  GBP: 1.27,
  AUD: 0.66,
  NZD: 0.6,
  CAD: 0.73,
  CHF: 1.12,
  JPY: 0.0067,
};

export function readRiskInputs(facts = {}) {
  const balance = num(facts?.riskInputs?.balance);
  const lots = num(facts?.riskInputs?.lots);
  return {
    balance: balance !== null && balance > 0 ? balance : null,
    lots: lots !== null && lots > 0 ? lots : null,
  };
}

// Dollar loss if price travels `distance` against `lots` standard lots (a
// standard FX lot is 100,000 units). Returns null for instruments whose
// contract size varies by broker (indices, crypto, ...).
export function estimateRiskUsd({ symbol = "", lots, distance, price }) {
  const size = num(lots);
  const move = Math.abs(Number(distance));
  if (size === null || !Number.isFinite(move) || move <= 0) return null;
  const code = compactSymbol(symbol);

  if (code === "XAUUSD") return { amount: move * 100 * size, approx: false };
  if (code === "XAGUSD") return { amount: move * 5000 * size, approx: false };
  if (!/^[A-Z]{6}$/.test(code) || nonFx(code)) return null;

  const base = code.slice(0, 3);
  const quote = code.slice(3);
  if (quote === "USD") return { amount: move * 100000 * size, approx: false };
  const ref = num(price);
  if (base === "USD" && ref !== null && ref > 0) {
    return { amount: (move * 100000 * size) / ref, approx: false };
  }
  if (QUOTE_TO_USD[quote]) {
    return { amount: move * 100000 * size * QUOTE_TO_USD[quote], approx: true };
  }
  return null;
}

const formatMoney = (value) => {
  const rounded = value >= 100 ? Math.round(value) : Math.round(value * 100) / 100;
  return `$${rounded.toLocaleString("en-US")}`;
};

const formatPercent = (value) =>
  `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10}%`;

// Risk of one trade as a share of the account, or null when it cannot be told.
export function accountRisk({ facts = {}, distance, price }) {
  const { balance, lots } = readRiskInputs(facts);
  if (balance === null || lots === null) return null;
  const usd = estimateRiskUsd({ symbol: facts?.instrument, lots, distance, price });
  if (!usd || !(usd.amount > 0)) return null;

  // Rounded so a float like 5.000000000003 is read as exactly 5%.
  const pct = Math.round((usd.amount / balance) * 10000) / 100;
  const safeLots = Math.floor(((lots * 1) / pct) * 100) / 100;
  return { amount: usd.amount, approx: usd.approx, pct, lots, safeLots };
}

// Plain-language verdict on that risk: 2% or less is sensible, then
// high / too high / far too high. `planned` words it for a trade not yet taken.
export function describeAccountRisk(risk, { planned = false } = {}) {
  const money = `${risk.approx ? "about " : ""}${formatMoney(risk.amount)}`;
  const pctText = formatPercent(risk.pct);
  const lead = planned
    ? `At that stop, ${risk.lots} lots would risk ${money} (${pctText} of your account).`
    : `Risking ${money} (${pctText} of your account).`;

  let level;
  let judgement;
  let short;
  let why = "";
  let priority = 0;
  if (risk.pct <= 2) {
    level = "ok";
    judgement = "That is a sensible size.";
    short = `Risk per trade ${pctText} (sensible)`;
  } else if (risk.pct <= 5) {
    level = "high";
    judgement = "That is on the high side.";
    short = `Risk per trade ${pctText} (high)`;
    why = "Many traders risk 1% or less per trade.";
  } else if (risk.pct <= 10) {
    level = "tooHigh";
    judgement = "That is too high.";
    short = `Risk too high (${pctText})`;
    why = "A short losing streak could do serious damage.";
  } else {
    level = "danger";
    judgement = "That is far too high.";
    short = `Risk far too high (${pctText})`;
    const p = risk.pct / 100;
    const losses = p >= 1 ? 1 : Math.ceil(Math.log(0.5) / Math.log(1 - p));
    why =
      losses <= 1
        ? "Your account could be wiped out fast: one loss could cost half of it or more."
        : `Your account could be wiped out fast: just ${losses} losses in a row would cost more than half of it.`;
    priority = -1;
  }

  let advice;
  if (level === "ok") {
    advice = "Keep your risk at 2% or less per trade.";
  } else if (risk.safeLots >= 0.01) {
    // The safe lot size is rounded down so it never goes over 1%, which can leave it well under
    // (0.01 lots at a 53-pip stop is about 0.5%), so say where it actually lands.
    const safePct = (risk.pct * risk.safeLots) / risk.lots;
    const landing = safePct < 0.95 ? ` (that risks about ${formatPercent(safePct)} at this stop)` : "";
    advice = `Cut your lot size to about ${risk.safeLots.toFixed(2)} to stay at or under 1%${landing}.`;
  } else {
    advice = "Even the smallest lot risks too much at this stop distance. Use a closer stop or skip the trade.";
  }

  return { level, text: `${lead} ${judgement}`, short, why, priority, advice };
}

// ------------------------------------------------------------- planned trade
// A trader preparing a trade (Pre-trade mode) can type the entry, stop loss and
// take profit they are thinking of. Every one is optional and judged on its own.

export function readPlannedTrade(facts = {}) {
  const planned = facts?.plannedTrade || {};
  const price = (value) => {
    const n = num(value);
    return n !== null && n > 0 ? n : null;
  };
  return { entry: price(planned.entry), stop: price(planned.stop), target: price(planned.target) };
}

// Which way the planned trade points, from where the stop (or target) sits
// relative to the entry. Null when it cannot be told.
function plannedDirection({ entry, stop, target }) {
  if (entry === null) return null;
  const stopSide = stop === null || stop === entry ? null : stop > entry ? "sell" : "buy";
  const targetSide = target === null || target === entry ? null : target < entry ? "sell" : "buy";
  // A stop and a target on the same side of the entry contradict each other,
  // so neither says which way the trade points; the chart decides instead.
  if (stopSide !== null && targetSide !== null && stopSide !== targetSide) return null;
  return stopSide || targetSide;
}

const PLAN_NOTE =
  "This is a plan to prepare with, not a signal to trade. Wait for the trigger at the area, then decide.";

const RISK_RULE_SHORT = "Aim for at least 1.5 to 2 times more reward than risk.";

const RISK_UNKNOWN_HINT = "Add your account balance and lot size to see how much you risk per trade.";
// Coins: the dollar risk is never worked out (what one lot holds differs between brokers), so asking for a balance and lot
// size would be wrong even when the trader entered them.
const COIN_RISK_HINT =
  "Dollar risk is not worked out for coins, because one lot holds a different amount of the coin at each broker. Multiply the stop size per coin by the number of coins you trade to check your risk.";
const riskUnknownHint = (symbol) =>
  isCoinCode(compactSymbol(symbol)) && String(process.env.COIN_DOLLAR_UNITS || "").trim().toLowerCase() !== "off"
    ? COIN_RISK_HINT
    : RISK_UNKNOWN_HINT;

// watchLevel: the price of the level worth watching when there is no validated entry (Pre-trade
// only). The suggested stop and take profits are then laid out from that level, as "if you buy
// there", so a trader sees where the idea would be wrong and where it could go.
export function assessTradePillars({ facts = {}, area = null, hasValidatedArea = false, watchLevel = null } = {}) {
  const strengths = [];
  const weaknesses = [];
  const next = { trigger: "", exit: "", risk: "", management: "" };
  let signals = null;
  // Prices behind the trade lines in the text (the trader's own order, or the planned
  // entry, stop and take profits), so the chart picture can draw exactly the same numbers.
  let geometry = null;
  const snapshot = [];
  const add = (list, pillar, text, short, extra = {}) =>
    list.push({ pillar, text, short, priority: 1, ...extra });

  const symbol = facts?.instrument || "";
  const structured = facts?.structuredTrade && typeof facts.structuredTrade === "object" ? facts.structuredTrade : null;
  const structuredDirection = structured?.direction === "buy" || structured?.direction === "sell" ? structured.direction : null;
  const structuredEntry = num(structured?.entryPrice);
  const structuredStop = num(structured?.stopLoss);
  const structuredTarget = num(structured?.takeProfit);
  const structuredExit = num(structured?.exitPrice);
  const preTradeMode = facts?.analysisType === "pre-trade";
  const structuredOutcome = preTradeMode ? null : ["win", "loss", "breakeven"].includes(structured?.outcome) ? structured.outcome : structured?.outcome === "open" ? "open" : null;
  // A planned entry/stop/target is a plan check, not a placed/open trade.
  const chartTradeVisible = facts?.trade?.visible === true && Boolean(facts?.executedOrder);
  const tradeVisible = chartTradeVisible || (!preTradeMode && Boolean(structuredDirection && structuredEntry !== null));
  const chartOrder = chartTradeVisible ? facts.executedOrder : null;
  // Trader-typed structured levels fill gaps in chart-read order lines. This
  // is the staging bug: stop/target were echoed in the response but discarded
  // here whenever an order was detected, so feedback claimed none existed.
  const order = chartOrder || (!preTradeMode && structuredDirection && structuredEntry !== null)
    ? {
        ...(chartOrder || {}),
        // Trader-typed exact values win over chart-read estimates: shifting
        // them caused false wrong-side SL and misread-price feedback.
        direction: structuredDirection || chartOrder?.direction,
        entryPrice: structuredEntry ?? num(chartOrder?.entryPrice),
        stopPrice: structuredStop ?? num(chartOrder?.stopPrice),
        targetPrice: structuredTarget ?? num(chartOrder?.targetPrice),
        exitPrice: structuredExit ?? num(chartOrder?.exitPrice),
        outcome: structuredOutcome || chartOrder?.outcome,
        userPrices: { entryPrice: structuredEntry, stopLoss: structuredStop, takeProfit: structuredTarget, exitPrice: structuredExit },
        userPriceText: structured?.userPriceText || null,
        coachPrices: { entryPrice: num(chartOrder?.entryPrice), stopLoss: num(chartOrder?.stopPrice), takeProfit: num(chartOrder?.targetPrice) },
        structured: Boolean(structured?.hasAny),
      }
    : null;
  const biasDir =
    facts?.direction === "bearish" ? "sell" : facts?.direction === "bullish" ? "buy" : null;
  const areaDir = area?.direction === "buy" || area?.direction === "sell" ? area.direction : null;
  const orderDir = order?.direction === "buy" || order?.direction === "sell" ? order.direction : null;
  // Prices typed for a different pair, or with a slip, are far from this
  // chart's price; judging them would only produce nonsense, so they are set
  // aside (and the trader is told).
  const typedPlan = readPlannedTrade(facts);
  if (typedPlan.entry === null) typedPlan.entry = structuredEntry;
  if (typedPlan.stop === null) typedPlan.stop = structuredStop;
  if (typedPlan.target === null) typedPlan.target = structuredTarget;
  const chartPrice = readCurrentPrice(facts);
  const offChart =
    chartPrice !== null &&
    chartPrice > 0 &&
    [typedPlan.entry, typedPlan.stop, typedPlan.target].some(
      (p) => p !== null && Math.abs(p - chartPrice) / chartPrice > 0.15
    );
  const planned = offChart ? { entry: null, stop: null, target: null } : typedPlan;
  const plannedDir = plannedDirection(planned);
  const dir = orderDir || structuredDirection || plannedDir || areaDir || biasDir;
  const isSell = dir === "sell";
  const protectWord = isSell ? "high" : "low";
  const targetWord = isSell ? "low" : "high";
  const levels = collectStructuralLevels(facts);
  const liveLevels = collectStructuralLevels(facts, { includeInProgress: true });

  const stopShown = facts?.risk?.stopShown === true || structuredStop !== null;
  const targetShown = facts?.risk?.targetShown === true || structuredTarget !== null;

  next.trigger = triggerExplanation(dir);
  next.risk = RISK_RULE;
  next.management = PLAN_MANAGEMENT;
  next.cancel = "";
  next.note = "";
  let snapshotTitle = "YOUR TRADE SO FAR:";
  let planSignals = null;

  const entry = order ? num(order.entryPrice) : null;

  // ---------------------------------------------------------------- a real,
  // placed order with a readable entry price
  if (order && orderDir && entry !== null) {
    const sl = num(order.stopPrice);
    const tp = num(order.targetPrice);
    const current = readCurrentPrice(facts);
    const small = entry * 0.00005;
    const beTol = entry * 0.00008;
    const flatTol = entry * 0.0003;
    const word = isSell ? "sell" : "buy";
    // Order lines that could not be measured: their prices are estimates, so they are given as "about", with no
    // distances from the entry and no reward-to-risk figure.
    const approx = order.approximate === true && !structured?.hasAny;
    const exactText = (key, value) => structured?.userPriceText?.[key] || (structured?.[key === "entryPrice" ? "entryPrice" : key === "stopLoss" ? "stopLoss" : key === "takeProfit" ? "takeProfit" : "exitPrice"] === value ? String(value) : null);
    const at = (value, key = null) => `${approx ? "about " : ""}${(key && exactText(key, value)) || fmtPrice(value)}`;
    const userAt = (key, value) => structured?.userPriceText?.[key] || fmtPrice(value);
    geometry = {
      kind: "placed",
      side: isSell ? "sell" : "buy",
      entry,
      stop: sl !== null && sl > 0 ? sl : null,
      targets: tp !== null && tp > 0 ? [tp] : [],
      exit: structuredExit,
      userPrices: order.userPrices || null,
      userPriceText: order.userPriceText || null,
      coachPrices: order.coachPrices || null,
    };

    signals = {
      trend: null,
      plan: null,
      trigger: null,
      stop: "none",
      target: "none",
      rr: null,
    };

    // 1. Entry area -------------------------------------------------------
    // With a comparison (see entry-comparison.js) the entry is judged by the plan as it stood when the trader got
    // in. Today's trend and areas are only known afterwards. When the entry time could not be placed, no area is
    // judged at all.
    const comparison = facts?.entryComparison?.lines ? facts.entryComparison : null;
    const judgedSide = comparison ? comparison.planSide : biasDir;
    if (judgedSide) {
      const trend = comparison ? (judgedSide === "sell" ? "bearish" : "bullish") : facts.direction;
      if (judgedSide === orderDir) {
        signals.trend = "with";
        add(
          strengths,
          "entry",
          comparison ? `Your ${word} matched the ${trend} trend at the time.` : `Your ${word} matches the ${trend} trend.`,
          "With the trend",
          { priority: 0 }
        );
      } else {
        signals.trend = "against";
        add(
          weaknesses,
          "entry",
          comparison ? `Your ${word} went against the ${trend} trend at the time.` : `Your ${word} goes against the ${trend} trend.`,
          "Against the trend",
          { priority: 0, why: WHY.trend }
        );
      }
    }

    const judgeArea = comparison
      ? comparison.planSide === orderDir && num(comparison.planEntry) !== null
      : !facts?.entryComparison && hasValidatedArea;
    const frameworkPrice = num(comparison ? comparison.planEntry : area?.authoritativeCenter);
    const levelName = comparison ? "coach's entry at the time" : "planned level";
    if (comparison && num(comparison.planEntry) === null) {
      add(weaknesses, "entry", "The coach had no entry at the time you took this trade.", "No planned entry at the time", {
        priority: 0,
      });
    }
    if (judgeArea && frameworkPrice !== null) {
      const closeEnough = Math.abs(entry - frameworkPrice) / frameworkPrice <= 0.0005;
      const betterPrice = isSell ? entry > frameworkPrice : entry < frameworkPrice;
      if (closeEnough) {
        signals.plan = "close";
        add(
          strengths,
          "entry",
          `Entry at ${at(entry, "entryPrice")} is right at the ${levelName} (${fmtPrice(frameworkPrice)}).`,
          "At the planned level",
          { priority: 0 }
        );
      } else if (betterPrice && comparison?.beyondZone) {
        // Past the far edge of the zone: a better number than the coach's, at a level the coach would not trade.
        signals.plan = "beyond";
        add(
          weaknesses,
          "entry",
          `Entry at ${at(entry, "entryPrice")} is ${isSell ? "above" : "below"} the zone the coach takes ${word}s from, so the coach did not plan a trade there.`,
          "Outside the planned zone",
          { priority: 0 }
        );
      } else if (betterPrice) {
        signals.plan = "better";
        add(
          strengths,
          "entry",
          `Entry at ${at(entry, "entryPrice")} beat the ${levelName} (${fmtPrice(frameworkPrice)}).`,
          "Better price than planned",
          { priority: 0 }
        );
      } else {
        signals.plan = "early";
        add(
          weaknesses,
          "entry",
          `Entry at ${at(entry, "entryPrice")} came before price reached the ${levelName} (${fmtPrice(frameworkPrice)}).`,
          "Entered before the planned level",
          { priority: 0, why: WHY.early }
        );
      }
    }

    // 2. Entry trigger ----------------------------------------------------
    const trigger = comparison ? comparison.trigger : facts?.entryTrigger;
    if (trigger?.found) {
      signals.trigger = "found";
      const what =
        trigger.type === "engulfing"
          ? isSell
            ? "A bearish engulfing candle (big down candle)"
            : "A bullish engulfing candle (big up candle)"
          : isSell
          ? "A bearish rejection candle (long upper wick)"
          : "A bullish rejection candle (long lower wick)";
      add(strengths, "trigger", `${what} formed at your entry level.`, "Trigger candle at your entry", {
        priority: 0,
      });
    } else if (trigger && trigger.candlesChecked >= 5) {
      signals.trigger = "missing";
      add(weaknesses, "trigger", "No clear trigger candle at your entry level.", "No trigger candle", {
        priority: 0,
        why: WHY.trigger,
      });
    }

    // 3. Exit -------------------------------------------------------------
    const slOnRiskSide = sl !== null && (isSell ? sl > entry : sl < entry);
    const slAtBreakeven = sl !== null && Math.abs(sl - entry) <= beTol;
    const slLockedProfit = sl !== null && (isSell ? sl < entry - beTol : sl > entry + beTol);
    const riskDist = slOnRiskSide ? Math.abs(sl - entry) : null;
    const tpOnProfitSide = tp !== null && (isSell ? tp < entry : tp > entry);
    const rewardDist = tpOnProfitSide ? Math.abs(tp - entry) : null;

    const protectLevels = liveLevels
      .filter((l) => (isSell ? l > entry + small : l < entry - small))
      .sort((a, b) => (isSell ? a - b : b - a));
    const nearestProtect = protectLevels.length ? protectLevels[0] : null;

    const targetLevels = liveLevels
      .filter((l) => (isSell ? l < entry - small : l > entry + small))
      .sort((a, b) => (isSell ? b - a : a - b));
    const nearestTarget = targetLevels.length ? targetLevels[0] : null;

    // Where a sensible first take profit could go: the next key level beyond
    // BOTH the entry and wherever price is now, in the profit direction.
    const reference =
      current !== null ? (isSell ? Math.min(entry, current) : Math.max(entry, current)) : entry;
    const suggestionLevels = liveLevels
      .filter((l) => (isSell ? l < reference - small : l > reference + small))
      .sort((a, b) => (isSell ? b - a : a - b));
    const tpSuggestion = suggestionLevels.length ? suggestionLevels[0] : null;

    // Suggested take profits: key levels on the way, ending at the main swing.
    const suggestionLadder = buildTargetLadder({
      levels: liveLevels,
      origin: reference,
      isSell,
      finalTarget: finalTpTarget(facts, reference, isSell),
      minDistance: slOnRiskSide ? riskDist : null,
      entry,
    });
    const addTpAdvice = () => {
      if (suggestionLadder.length > 1) {
        const text = describeLadder(suggestionLadder, isSell);
        return `Add ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
      }
      if (suggestionLadder.length === 1 && suggestionLadder[0].final) {
        return `Add a take profit just ${isSell ? "above" : "below"} the main swing ${targetWord} (${fmtPrice(suggestionLadder[0].price)}).`;
      }
      return `Add a take profit near the next key ${targetWord}${
        tpSuggestion !== null ? ` (${fmtPrice(tpSuggestion)})` : ""
      }.`;
    };

    // A take profit is judged against the main swing when there is one, so
    // aiming for the full move is not marked down for passing a nearer level.
    const mainSwing = finalSwingTarget(facts, entry, isSell);
    const tpLimit = mainSwing !== null ? mainSwing : nearestTarget;
    const tpLimitName = mainSwing !== null ? `main swing ${targetWord}` : `next key ${targetWord}`;

    if (sl !== null) signals.stop = "present";
    if (tp !== null) signals.target = "present";

    if (sl === null && tp === null) {
      add(weaknesses, "exit", "No stop loss or take profit marked.", "No stop loss or take profit", {
        priority: 0,
        why: WHY.noStop,
      });
      next.exit = `Add a stop loss just ${isSell ? "above" : "below"} the nearest key ${protectWord}${
        nearestProtect !== null ? ` (${fmtPrice(nearestProtect)})` : ""
      }. ${addTpAdvice()}`;
    } else {
      const parts = [];

      if (sl === null) {
        add(weaknesses, "exit", "No stop loss marked.", "No stop loss", {
          priority: 0,
          why: WHY.noStop,
        });
        parts.push(
          `Add a stop loss just ${isSell ? "above" : "below"} the nearest key ${protectWord}${
            nearestProtect !== null ? ` (${fmtPrice(nearestProtect)})` : ""
          }.`
        );
      } else if (slOnRiskSide) {
        if (nearestProtect !== null) {
          const beyond = isSell ? sl > nearestProtect : sl < nearestProtect;
          if (beyond) {
            signals.stop = "beyond";
            add(
              strengths,
              "exit",
              `Stop loss at ${at(sl, "stopLoss")} sits ${isSell ? "above" : "below"} the nearest key ${protectWord} (${fmtPrice(nearestProtect)}).`,
              "Stop beyond a key level",
              { priority: 0 }
            );
            parts.push("Keep your stop where it is.");
          } else {
            signals.stop = "inside";
            add(
              weaknesses,
              "exit",
              `Stop loss at ${at(sl, "stopLoss")} sits before the nearest key ${protectWord} (${fmtPrice(nearestProtect)}).`,
              "Stop inside a key level",
              { priority: 0, why: WHY.stopInside }
            );
            parts.push(`Move your stop just beyond the key ${protectWord} (${fmtPrice(nearestProtect)}).`);
          }
        } else {
          add(
            strengths,
            "exit",
            `Stop loss marked at ${at(sl, "stopLoss")}, so your loss is limited.`,
            "Stop loss marked",
            { priority: 0 }
          );
          parts.push("Keep your stop in place.");
        }
      } else if (slAtBreakeven) {
        signals.stop = "breakeven";
        parts.push("Your stop is at your entry price (breakeven).");
      } else if (slLockedProfit) {
        signals.stop = "locked";
        parts.push("Your stop is past your entry, so some profit is locked in.");
      }

      if (tp === null) {
        add(weaknesses, "exit", "No take profit marked.", "No take profit", {
          priority: 0,
          why: WHY.noTarget,
        });
        parts.push(addTpAdvice());
      } else if (tpOnProfitSide) {
        if (tpLimit !== null) {
          const beyondLevel = isSell ? tp < tpLimit : tp > tpLimit;
          if (beyondLevel) {
            signals.target = "beyond";
            add(
              weaknesses,
              "exit",
              `Take profit at ${at(tp, "takeProfit")} is beyond the ${tpLimitName} (${fmtPrice(tpLimit)}).`,
              "Target past a key level",
              { priority: 0, why: WHY.targetBeyond }
            );
            parts.push(`Consider taking some profit at the ${tpLimitName} (${fmtPrice(tpLimit)}).`);
          } else {
            signals.target = "ok";
            add(
              strengths,
              "exit",
              `Take profit at ${at(tp, "takeProfit")} sits at or before the ${tpLimitName} (${fmtPrice(tpLimit)}).`,
              "Target at a key level",
              { priority: 0 }
            );
          }
        } else {
          add(strengths, "exit", `Take profit marked at ${at(tp, "takeProfit")}.`, "Take profit marked", {
            priority: 0,
          });
        }
      }

      next.exit = parts.join(" ").trim();
    }

    // 4. Risk -------------------------------------------------------------
    if (riskDist !== null) {
      const riskText = priceDistance(riskDist, symbol).text;
      if (rewardDist !== null) {
        const rr = rewardDist / riskDist;
        signals.rr = rr;
        const rewardText = priceDistance(rewardDist, symbol).text;
        const rrText = rr.toFixed(1);
        if (rr >= 1.5) {
          add(
            strengths,
            "risk",
            approx
              ? "Your take profit is further from your entry than your stop loss."
              : `Risking ${riskText} to make ${rewardText} (${rrText} times your risk).`,
            approx ? "Target further than stop" : `Reward is ${rrText} times risk`,
            { priority: 0 }
          );
        } else if (rr < 1) {
          add(
            weaknesses,
            "risk",
            approx
              ? "Your stop loss is further from your entry than your take profit: more risk than reward."
              : `Risking ${riskText} to make ${rewardText}: more risk than reward.`,
            "More risk than reward",
            { priority: 0, why: WHY.rewardRisk }
          );
        } else {
          add(
            weaknesses,
            "risk",
            approx
              ? "Your take profit is only a little further from your entry than your stop loss."
              : `Reward is only ${rrText} times your risk (${riskText} risked, ${rewardText} to gain).`,
            "Thin reward for the risk",
            { priority: 0, why: WHY.rewardRisk }
          );
        }
      } else if (tp === null) {
        add(
          weaknesses,
          "risk",
          approx ? "With no take profit, the reward is unknown." : `Risking ${riskText}, but with no take profit the reward is unknown.`,
          "Reward unknown (no target)",
          { priority: 0, why: WHY.rewardRisk }
        );
      }
    }

    // How much of the account this trade puts at risk (needs balance + lots).
    if (riskDist !== null) {
      const accountRiskNow = accountRisk({ facts, distance: riskDist, price: entry });
      if (accountRiskNow) {
        const verdict = describeAccountRisk(accountRiskNow);
        signals.riskPct = accountRiskNow.pct;
        add(
          verdict.level === "ok" ? strengths : weaknesses,
          "risk",
          verdict.text,
          verdict.short,
          { priority: verdict.priority, why: verdict.why }
        );
        next.risk = `${verdict.advice} ${RISK_RULE_SHORT}`;
      } else {
        // For a coin no balance or lot size could fix this, so it is not flagged as a weakness.
        if (riskUnknownHint(symbol) === RISK_UNKNOWN_HINT) {
          add(weaknesses, "risk", "Risk per trade is unknown.", "Risk per trade unknown", {
            priority: 2,
            why: "Add your account balance and lot size to check it.",
          });
        }
        next.risk = `${RISK_RULE_SHORT} ${riskUnknownHint(symbol)}`;
      }
    }

    // 5. Trade management -------------------------------------------------
    const exitPrice = num(order.exitPrice) ?? structuredExit;
    const outcome = order.outcome || structuredOutcome;
    const nearLevel = (level) => exitPrice !== null && level !== null && Math.abs(exitPrice - level) <= Math.max(entry * 0.0002, riskDist ? riskDist * 0.15 : 0);
    if (outcome || exitPrice !== null) {
      const exitText = exitPrice !== null ? ` at ${userAt("exitPrice", exitPrice)}` : "";
      const resultMove = exitPrice !== null ? (isSell ? entry - exitPrice : exitPrice - entry) : null;
      const resultDist = resultMove !== null ? priceDistance(resultMove, symbol) : null;
      const resultPips = resultMove !== null ? Math.round((Math.abs(resultMove) / (compactSymbol(symbol).includes("JPY") ? 0.01 : 0.0001)) * 10) / 10 : null;
      const resultR = resultMove !== null && riskDist ? Math.round((resultMove / riskDist) * 100) / 100 : null;
      if (exitPrice !== null && resultMove !== null && Math.abs(resultMove) > flatTol) {
        const sign = resultMove > 0 ? "+" : "-";
        add(resultMove > 0 ? strengths : weaknesses, "management",
          `${resultMove > 0 ? "In profit" : "Against you"} by ${sign}${resultPips} pips${resultR !== null ? ` (${sign}${Math.abs(resultR)}R)` : ""} from your entry ${userAt("entryPrice", entry)} to your exit ${userAt("exitPrice", exitPrice)}.`,
          `${resultMove > 0 ? "In profit" : "Against you"} (${sign}${resultPips} pips)`, { priority: 0 });
      }
      if (outcome === "loss" && nearLevel(sl)) {
        add(strengths, "management", `You exited${exitText}, close to your stop loss at ${userAt("stopLoss", sl)}, so the loss stayed close to plan.`, "Loss kept to plan", { priority: 0 });
        next.management = "Keep honouring the stop. Next trade, improve the entry location and confirmation rather than widening risk.";
      } else if (outcome === "win" && nearLevel(tp)) {
        add(strengths, "management", `You exited${exitText}, close to your take profit at ${userAt("takeProfit", tp)}, so the plan was followed through.`, "Target plan followed", { priority: 0 });
        next.management = "Keep taking profit at the planned level unless price clearly breaks and holds beyond it.";
      } else if (outcome === "loss") {
        add(weaknesses, "management", `This ${word} closed as a loss${exitText}${sl !== null ? `; your stop loss was ${userAt("stopLoss", sl)}` : ""}. Judge whether the entry was early or into a level, not just the result.`, "Loss exit to review", { priority: 0, why: WHY.loss });
        next.management = "Keep the original stop next time and wait for confirmation at the level before entering.";
      } else if (outcome === "win") {
        add(strengths, "management", `This ${word} closed as a win${exitText}${tp !== null ? `; your take profit was ${userAt("takeProfit", tp)}` : ""}.`, "Winning exit recorded", { priority: 0 });
        next.management = "Repeat the same planned exit process; do not move the target further just because price is moving.";
      } else if (outcome === "breakeven") {
        add(strengths, "management", `This ${word} closed around breakeven${exitText}, so capital was protected.`, "Breakeven exit", { priority: 0 });
        next.management = "Keep protecting capital when confirmation fades; wait for a cleaner entry next time.";
      } else {
        add(strengths, "management", `Exit recorded${exitText}, so trade management can be reviewed against your stop and target.`, "Exit recorded", { priority: 0 });
        next.management = "Compare the exit with your planned stop and target before changing the plan.";
      }
    } else if (slAtBreakeven) {
      add(
        strengths,
        "management",
        "Stop moved to breakeven, so this trade can't turn into a loss.",
        "Stop at breakeven",
        { priority: 0 }
      );
      next.management =
        "Your stop is protecting the trade. Decide where to take profit, or trail your stop behind price.";
    } else if (slLockedProfit) {
      add(
        strengths,
        "management",
        "Stop moved past your entry, so some profit is locked in.",
        "Profit locked in",
        { priority: 0 }
      );
      next.management =
        "Your stop is locking in profit. Decide where to take the rest, or trail your stop behind price.";
    } else if (current !== null) {
      const move = isSell ? entry - current : current - entry;
      if (Math.abs(move) > flatTol) {
        const dist = priceDistance(move, symbol).text;
        const multiple = riskDist ? Math.abs(move) / riskDist : null;
        if (move > 0) {
          add(
            strengths,
            "management",
            `In profit by ${approx ? "about " : ""}${dist}${multiple !== null && !approx ? ` (${multiple.toFixed(1)} times your risk)` : ""}.`,
            `In profit (${dist})`,
            { priority: 0 }
          );
          next.management =
            multiple !== null && multiple >= 1
              ? "Consider moving your stop to breakeven (your entry price) and taking some profit (a partial close)."
              : "Let it run. Once you are up about the size of your risk, move your stop to breakeven (your entry price).";
        } else {
          const usedPct =
            riskDist !== null ? Math.min(100, Math.round((Math.abs(move) / riskDist) * 100)) : null;
          add(
            weaknesses,
            "management",
            `Against you by ${approx ? "about " : ""}${dist}${usedPct !== null && !approx ? ` (${usedPct}% of the way to your stop)` : ""}.`,
            `Against you (${dist})`,
            { priority: 0, why: WHY.loss }
          );
          next.management =
            "Keep your original stop and do not move it further away. If you are wrong, accept the small loss.";
        }
      }
    }

    // Without a stop loss there is nothing to move to breakeven yet.
    if (sl === null) {
      next.management =
        "First add a stop loss (see Exit). Then, once you are up about the size of your risk, move it to breakeven (your entry price).";
    }

    // "Keep your stop where it is" next to "move your stop to breakeven" contradicted itself (EURUSD H1, 15 Dec 2026).
    if (next.management.startsWith("Consider moving your stop") && next.exit.includes("Keep your stop where it is.")) {
      next.exit = next.exit.replace("Keep your stop where it is.", "").trim() || "Your stop is beyond a key level.";
    }

    // Where the trade stands right now, in one place: entry, stop, target and
    // what the current price means for them.
    snapshot.push(`${isSell ? "Sell" : "Buy"} entered at ${approx ? at(entry, "entryPrice") : userAt("entryPrice", entry)}.`);
    if (sl === null) {
      snapshot.push("No stop loss marked.");
    } else if (slAtBreakeven) {
      snapshot.push("Stop loss is at your entry price (breakeven), so this trade can't lose.");
    } else if (slLockedProfit) {
      snapshot.push(
        approx
          ? `Stop loss at ${at(sl, "stopLoss")} is past your entry, so some profit is locked in.`
          : `Stop loss at ${userAt("stopLoss", sl)} is past your entry, so ${priceDistance(Math.abs(entry - sl), symbol).text} of profit is locked in.`
      );
    } else if (riskDist !== null) {
      snapshot.push(approx ? `Stop loss at ${at(sl, "stopLoss")}.` : `Stop loss at ${userAt("stopLoss", sl)}, ${priceDistance(riskDist, symbol).text} from your entry.`);
    }
    if (tp === null) {
      snapshot.push("No take profit marked.");
    } else if (rewardDist !== null) {
      snapshot.push(
        approx
          ? `Take profit at ${at(tp, "takeProfit")}.`
          : `Take profit at ${userAt("takeProfit", tp)}, ${priceDistance(rewardDist, symbol).text} from your entry${
              riskDist ? ` (${(rewardDist / riskDist).toFixed(1)} times your risk)` : ""
            }.`
      );
    }
    if (outcome || exitPrice !== null) {
      const resultMove = exitPrice !== null ? (isSell ? entry - exitPrice : exitPrice - entry) : null;
      const pipSize = compactSymbol(symbol).includes("JPY") ? 0.01 : 0.0001;
      const resultPips = resultMove !== null ? Math.round((resultMove / pipSize) * 10) / 10 : null;
      const resultR = resultMove !== null && riskDist ? Math.round((resultMove / riskDist) * 100) / 100 : null;
      const derived = resultMove === null ? outcome : Math.abs(resultMove) <= flatTol ? "breakeven" : resultMove > 0 ? "profit" : "loss";
      snapshot.push(`Outcome: ${derived || "recorded"}${exitPrice !== null ? `, exit at ${userAt("exitPrice", exitPrice)}` : ""}${resultPips !== null ? ` (${resultPips > 0 ? "+" : ""}${resultPips} pips${resultR !== null ? `, ${resultR > 0 ? "+" : ""}${resultR}R` : ""})` : ""}.`);
    }
    if (current !== null && !outcome && exitPrice === null) {
      const move = isSell ? entry - current : current - entry;
      if (Math.abs(move) <= flatTol) {
        snapshot.push(`Price is now ${fmtPrice(current)}, about level with your entry.`);
      } else if (move > 0) {
        snapshot.push(
          `Price is now ${fmtPrice(current)}: ${approx ? "about " : ""}${priceDistance(move, symbol).text} in profit${
            riskDist && !approx ? ` (${(move / riskDist).toFixed(1)} times your risk)` : ""
          }.`
        );
      } else {
        snapshot.push(
          `Price is now ${fmtPrice(current)}: ${approx ? "about " : ""}${priceDistance(move, symbol).text} against you${
            riskDist && !approx ? ` (${Math.min(100, Math.round((Math.abs(move) / riskDist) * 100))}% of the way to your stop)` : ""
          }.`
        );
      }
      if (sl !== null && (isSell ? sl > current : sl < current)) {
        snapshot.push(`Your stop loss is ${approx ? "about " : ""}${priceDistance(Math.abs(sl - current), symbol).text} from the current price.`);
      }
      if (tp !== null && (isSell ? tp < current : tp > current)) {
        snapshot.push(`Your take profit is ${approx ? "about " : ""}${priceDistance(Math.abs(tp - current), symbol).text} from the current price.`);
      }
    }
    if (approx) {
      snapshot.push("Your trade's prices are estimated from lines with no printed price, so check them in your trading platform.");
    }
  } else if (order) {
    // ------------------------------------------------------------ a trade is
    // visible, but no readable entry price: judge what is marked, no numbers
    if (!stopShown && !targetShown) {
      add(weaknesses, "exit", "No stop loss or take profit marked.", "No stop loss or take profit", {
        priority: 0,
        why: WHY.noStop,
      });
    } else if (stopShown && !targetShown) {
      add(weaknesses, "exit", "Stop loss marked, but no take profit.", "No take profit", {
        priority: 0,
        why: WHY.noTarget,
      });
    } else if (!stopShown && targetShown) {
      add(weaknesses, "exit", "Take profit marked, but no stop loss.", "No stop loss", {
        priority: 0,
        why: WHY.noStop,
      });
    } else {
      add(strengths, "exit", "Stop loss and take profit are both marked.", "Stop and target marked", {
        priority: 0,
      });
    }
  } else if (tradeVisible) {
    // A trade is confirmed (for example from your notes) but no order lines
    // could be read from the chart.
    if (!stopShown && !targetShown) {
      add(
        weaknesses,
        "exit",
        "No stop loss or take profit marked on the chart.",
        "No stop loss or take profit",
        { priority: 0, why: WHY.noStop }
      );
    }
  } else {
    // ----------------------------------------------------- no placed trade:
    // coach the plan instead
    const areaCenter = hasValidatedArea ? num(area?.authoritativeCenter) : null;
    const hasPlan = planned.entry !== null || planned.stop !== null || planned.target !== null;
    const preTrade = facts?.analysisType === "pre-trade";
    const current = readCurrentPrice(facts);
    if (offChart) {
      add(
        weaknesses,
        "entry",
        `The prices you entered don't look like this chart (price is about ${fmtPrice(current)}).`,
        "Planned prices don't match chart",
        { priority: 0, why: "Check the pair, timeframe and the numbers you typed." }
      );
    }
    // The trader's own entry, when typed, is where the plan is measured from. With no entry
    // area, a level worth watching stands in for it (Pre-trade only).
    const watchCenter = preTrade && !hasValidatedArea && planned.entry === null ? num(watchLevel) : null;
    const center = planned.entry !== null ? planned.entry : areaCenter !== null ? areaCenter : watchCenter;
    const fromWatch = watchCenter !== null && center === watchCenter;
    // The stop goes just beyond the nearest key level on the wrong side of the
    // entry, but never inside normal candle noise (at least one average
    // candle away) and never on the Backup entry, which is a separate trade
    // taken after this stop is hit. With no suitable key level, it sits one
    // average candle beyond the entry zone.
    const planStopInfo = center !== null ? planStopFor({ facts, area, center, levels: liveLevels, isSell }) : null;
    const planStop = planStopInfo ? planStopInfo.price : null;
    // Take profits: key levels on the way, ending at the main swing, none nearer than the stop (the trader's
    // own stop when one was typed on the risk side).
    const typedStopRisks = planned.stop !== null && center !== null && (isSell ? planned.stop > center : planned.stop < center);
    let planLadder = [];
    if (center !== null) {
      planLadder = buildTargetLadder({
        levels: liveLevels,
        origin: center,
        isSell,
        finalTarget: finalTpTarget(facts, center, isSell),
        minDistance: typedStopRisks ? Math.abs(planned.stop - center) : planStopInfo?.riskDistance ?? null,
      });
    }
    const planTarget = planLadder.length ? planLadder[planLadder.length - 1].price : null;
    // Every backup entry is its own trade, so it gets its own stop (Entry 1's stop above already sits
    // in front of it). Only when the entries come from the review: a typed entry is the trader's plan.
    const sameEntry = center !== null ? center * 0.00005 : 0;
    const backupPlans =
      dir && center !== null && planStopInfo && planned.entry === null
        ? (Array.isArray(facts?.activeEntryAreas) ? facts.activeEntryAreas : [])
            .map((a, index) => ({ area: a, center: num(a?.authoritativeCenter), order: Number(a?.rank) || index + 1 }))
            .filter((b) => b.center !== null && (isSell ? b.center > center + sameEntry : b.center < center - sameEntry))
            .sort((a, b) => Math.abs(a.center - center) - Math.abs(b.center - center))
            .slice(0, 2)
            .map((b) => ({ ...b, stopInfo: planStopFor({ facts, area: b.area, center: b.center, levels: liveLevels, isSell }) }))
        : [];
    if (dir && center !== null) {
      geometry = {
        kind: "plan",
        side: isSell ? "sell" : "buy",
        entry: center,
        entryTyped: planned.entry !== null,
        fromWatch,
        stop: planStop,
        stopTyped: planned.stop,
        targets: planLadder.map((t) => t.price),
        targetTyped: planned.target,
        ...(backupPlans.length
          ? { backups: backupPlans.map((b) => ({ order: b.order, entry: b.center, stop: b.stopInfo.price })) }
          : {}),
      };
    }
    const stopText =
      planStopInfo === null
        ? `Put your stop just beyond the level that proves you wrong (${isSell ? "above" : "below"} your entry area).`
        : planStopInfo.keyLevel
        ? `Stop loss: just ${isSell ? "above" : "below"} the key ${protectWord} at ${fmtPrice(planStopInfo.level)}${
            planStopInfo.spread > 0 ? ", with room for the spread" : ""
          }.`
        : `Stop loss: about ${fmtPrice(planStop)}, past the entry zone, normal candle moves${
            planStopInfo.spread > 0 ? " and the spread" : ""
          }.`;
    // Say when a backup is taken, but only where the stop before it is hit first. With a shared stop the
    // earlier trade would still be open when price reaches the backup, so nothing is said.
    const backupWhen = backupPlans
      .map((b, i) => ({
        order: b.order,
        entry: b.center,
        before: i === 0
          ? { order: 1, stop: planStopInfo.price }
          : { order: backupPlans[i - 1].order, stop: backupPlans[i - 1].stopInfo.price },
      }))
      .filter((b) => (isSell ? b.before.stop < b.entry : b.before.stop > b.entry))
      .map((b, i) => `Entry ${b.order} is ${i === 0 ? "your backup" : "the next backup"}: take it only if Entry ${b.before.order} is stopped out.`);
    // With a backup entry, name which entry each stop belongs to.
    const stopTextAll = backupPlans.length
      ? [
          stopText.replace(/^Stop loss:/, "Entry 1 stop loss:"),
          ...backupPlans.map((b) =>
            b.stopInfo.keyLevel
              ? `Entry ${b.order} stop loss: just ${isSell ? "above" : "below"} the key ${protectWord} at ${fmtPrice(b.stopInfo.level)}${
                  b.stopInfo.spread > 0 ? ", with room for the spread" : ""
                }.`
              : `Entry ${b.order} stop loss: about ${fmtPrice(b.stopInfo.price)}, past the entry zone.`
          ),
          ...backupWhen,
        ].join(" ")
      : stopText;
    const review = hasPlan && dir && center !== null;
    const word = isSell ? "sell" : "buy";
    const aboveWord = isSell ? "above" : "below";
    const profitWord = isSell ? "below" : "above";
    const ladderText = planLadder.length
      ? describeLadder(planLadder, isSell)
      : `Put your take profit at the next key ${targetWord}.`;

    // The trader's own stop and target, judged against the chart.
    let userRisk = null;
    let userReward = null;
    let stopTight = false;
    const exitParts = [];

    if (review) {
      const small = center * 0.00005;
      planSignals = {
        entryTyped: planned.entry !== null,
        trend: null,
        area: null,
        stop: "none",
        target: "none",
        rr: null,
        riskPct: null,
      };
      const centers = (Array.isArray(facts?.activeEntryAreas) ? facts.activeEntryAreas : [])
        .map((a) => num(a?.authoritativeCenter))
        .filter((p) => p !== null);

      // 1. Entry area: direction against the trend, and the entry against the area.
      if (plannedDir && biasDir) {
        planSignals.trend = biasDir === plannedDir ? "with" : "against";
        if (biasDir === plannedDir) {
          add(strengths, "entry", `Your planned ${word} matches the ${facts.direction} trend.`, "With the trend", {
            priority: 0,
          });
        } else {
          add(
            weaknesses,
            "entry",
            `Your planned ${word} goes against the ${facts.direction} trend.`,
            "Against the trend",
            { priority: 0, why: WHY.trend }
          );
        }
      }
      if (planned.entry !== null && areaCenter !== null) {
        // "Right at" an area means within 0.05% of the price, or half a normal
        // candle on a small timeframe, whichever is tighter.
        const candle = num(facts?.volatility?.avgRange);
        const nearBy = Math.min(areaCenter * 0.0005, candle !== null ? candle * 0.5 : Infinity);
        const near = (p) => Math.abs(planned.entry - p) <= nearBy;
        const backup = centers.find((p) => Math.abs(p - areaCenter) > areaCenter * 0.0003 && near(p));
        // Another key level the entry sits next to (an area to watch, not Entry 1).
        const nextTo = Math.min(areaCenter * 0.0015, candle !== null ? candle * 0.5 : Infinity);
        const nearLevel = levels.find((l) => Math.abs(l - areaCenter) > small && Math.abs(planned.entry - l) <= nextTo);
        const nearLevelText =
          nearLevel !== undefined ? ` It does sit next to the key level at ${fmtPrice(nearLevel)}.` : "";
        if (areaDir && plannedDir && areaDir !== plannedDir) {
          planSignals.area = "opposite";
          add(
            weaknesses,
            "entry",
            `Your planned ${word} points the opposite way to the chart's ${areaDir} area (${fmtPrice(areaCenter)}).`,
            "Opposite to the chart's area",
            { priority: 0, why: WHY.trend }
          );
        } else if (near(areaCenter)) {
          planSignals.area = "close";
          add(
            strengths,
            "entry",
            `Planned entry at ${fmtPrice(planned.entry)} is right at the Entry 1 area (${fmtPrice(areaCenter)}).`,
            "At the planned level",
            { priority: 0 }
          );
        } else if (backup !== undefined) {
          planSignals.area = "close";
          add(
            strengths,
            "entry",
            `Planned entry at ${fmtPrice(planned.entry)} is right at the Backup area (${fmtPrice(backup)}).`,
            "At the backup level",
            { priority: 0 }
          );
        } else if (isSell ? planned.entry < areaCenter : planned.entry > areaCenter) {
          planSignals.area = "early";
          add(
            weaknesses,
            "entry",
            `Planned entry at ${fmtPrice(planned.entry)} comes before price reaches the Entry 1 area (${fmtPrice(areaCenter)}).${nearLevelText}`,
            "Entry before the planned level",
            { priority: 0, why: WHY.early }
          );
        } else {
          planSignals.area = "beyond";
          add(
            weaknesses,
            "entry",
            `Planned entry at ${fmtPrice(planned.entry)} is beyond the Entry 1 area (${fmtPrice(areaCenter)}), so price may turn before it fills.${nearLevelText}`,
            "Entry may not fill",
            { priority: 0, why: "Waiting for price to reach the area gives a better price." }
          );
        }
      }

      // 2. Exit: the stop beyond a key level, and not so close that normal
      // candle movement or the spread would take it out.
      const backups = centers.filter((p) => (isSell ? p > center + small : p < center - small));
      const isBackup = (level) => backups.some((p) => Math.abs(p - level) <= small);
      const spread = typicalSpread(symbol);
      const avgRange = num(facts?.volatility?.avgRange);
      const minDist = Math.max(avgRange !== null ? avgRange : center * 0.0003, minimumStopFloor(symbol));
      const tightLimit = minDist + spread;
      // Only key levels a stop could sensibly sit behind count: not so far away
      // that the stop becomes huge (2.5 candles at most), and not past the Backup
      // entry, which is a separate trade taken after this stop is hit.
      const maxDist = avgRange !== null ? Math.max(avgRange, minimumStopFloor(symbol)) * 2.5 : Infinity;
      const nearestBackup = backups.length ? Math.min(...backups.map((p) => Math.abs(p - center))) : null;
      const roomBeforeBackup = nearestBackup !== null && nearestBackup > minDist;
      const protectLevels = liveLevels
        .filter((l) => (isSell ? l > center + small : l < center - small) && !isBackup(l))
        .filter((l) => {
          const dist = Math.abs(l - center);
          return dist <= maxDist && (!roomBeforeBackup || dist < nearestBackup - small);
        })
        .sort((a, b) => (isSell ? a - b : b - a));
      const nearestProtect = protectLevels.length ? protectLevels[0] : null;

      if (planned.stop !== null) {
        const onRiskSide = isSell ? planned.stop > center + small : planned.stop < center - small;
        if (!onRiskSide) {
          planSignals.stop = "wrong";
          add(
            weaknesses,
            "exit",
            `Planned stop at ${fmtPrice(planned.stop)} is not ${aboveWord} your entry (${fmtPrice(center)}), so it would not protect a ${word}.`,
            "Stop on the wrong side",
            { priority: 0, why: "A stop on the wrong side leaves your loss unprotected." }
          );
          // Say where the stop should go, with a price, not just which side.
          exitParts.push(`Put your stop ${aboveWord} your entry. ${stopText}`);
        } else {
          userRisk = Math.abs(planned.stop - center);
          const riskText = priceDistance(userRisk, symbol).text;
          if (userRisk < tightLimit * 0.9) {
            stopTight = true;
            planSignals.stop = "tight";
            add(
              weaknesses,
              "exit",
              `Planned stop is only ${riskText} from your entry, inside normal candle movement and the spread.`,
              "Stop too tight",
              { priority: 0, why: "Price often moves that far without meaning anything." }
            );
            exitParts.push(
              `Widen your stop to about ${fmtPrice(isSell ? center + tightLimit : center - tightLimit)} or further.`
            );
          } else if (nearestProtect !== null) {
            const beyond = isSell ? planned.stop > nearestProtect : planned.stop < nearestProtect;
            planSignals.stop = beyond ? "beyond" : "inside";
            if (beyond) {
              add(
                strengths,
                "exit",
                `Planned stop at ${fmtPrice(planned.stop)} sits ${aboveWord} the nearest key ${protectWord} (${fmtPrice(nearestProtect)}).`,
                "Stop beyond a key level",
                { priority: 0 }
              );
              exitParts.push("Keep your planned stop where it is.");
            } else {
              add(
                weaknesses,
                "exit",
                `Planned stop at ${fmtPrice(planned.stop)} sits before the nearest key ${protectWord} (${fmtPrice(nearestProtect)}).`,
                "Stop inside a key level",
                { priority: 0, why: WHY.stopInside }
              );
              exitParts.push(`Move your stop just beyond the key ${protectWord} (${fmtPrice(nearestProtect)}).`);
            }
          } else {
            planSignals.stop = "ok";
            add(
              strengths,
              "exit",
              `Planned stop at ${fmtPrice(planned.stop)} limits your loss to ${riskText}.`,
              "Stop loss planned",
              { priority: 0 }
            );
            exitParts.push("Keep your planned stop in place.");
          }
        }
      } else {
        exitParts.push(stopText);
      }

      // Exit: the take profit, judged against the main swing the same way a
      // placed trade's is.
      if (planned.target !== null) {
        const onProfitSide = isSell ? planned.target < center - small : planned.target > center + small;
        if (!onProfitSide) {
          planSignals.target = "wrong";
          add(
            weaknesses,
            "exit",
            `Planned take profit at ${fmtPrice(planned.target)} is not ${profitWord} your entry (${fmtPrice(center)}).`,
            "Target on the wrong side",
            { priority: 0, why: "A target on the wrong side can never be reached." }
          );
          exitParts.push(`Put your take profit ${profitWord} your entry. ${ladderText}`);
        } else {
          userReward = Math.abs(planned.target - center);
          const mainSwing = finalSwingTarget(facts, center, isSell);
          const nearestTarget = liveLevels
            .filter((l) => (isSell ? l < center - small : l > center + small))
            .sort((a, b) => (isSell ? b - a : a - b))[0];
          const tpLimit = mainSwing !== null ? mainSwing : nearestTarget ?? null;
          const tpLimitName = mainSwing !== null ? `main swing ${targetWord}` : `next key ${targetWord}`;
          if (tpLimit !== null) {
            const beyondLevel = isSell ? planned.target < tpLimit : planned.target > tpLimit;
            planSignals.target = beyondLevel ? "beyond" : "ok";
            if (beyondLevel) {
              add(
                weaknesses,
                "exit",
                `Planned take profit at ${fmtPrice(planned.target)} is beyond the ${tpLimitName} (${fmtPrice(tpLimit)}).`,
                "Target past a key level",
                { priority: 0, why: WHY.targetBeyond }
              );
              exitParts.push(`Consider taking some profit at the ${tpLimitName} (${fmtPrice(tpLimit)}).`);
            } else {
              add(
                strengths,
                "exit",
                `Planned take profit at ${fmtPrice(planned.target)} sits at or before the ${tpLimitName} (${fmtPrice(tpLimit)}).`,
                "Target at a key level",
                { priority: 0 }
              );
              exitParts.push("Keep your planned take profit.");
            }
          } else {
            planSignals.target = "ok";
            add(strengths, "exit", `Planned take profit marked at ${fmtPrice(planned.target)}.`, "Take profit planned", {
              priority: 0,
            });
            exitParts.push("Keep your planned take profit.");
          }
        }
      } else {
        exitParts.push(ladderText);
      }
    }

    next.exit = review
      ? exitParts.join(" ").trim()
      : dir && fromWatch
      ? `If price holds the watch level at ${fmtPrice(center)} and you decide to ${word} from it: ${stopTextAll} ${ladderText}`
      : dir
      ? `${stopTextAll} ${ladderText}`
      : "Put your stop just beyond the level that proves you wrong and your take profit at the next key support or resistance.";

    // Risk: the trader's own stop and target when typed, otherwise the
    // suggested ones above.
    const riskDist = userRisk !== null ? userRisk : planStopInfo ? planStopInfo.riskDistance : null;
    const rewardDist =
      userReward !== null ? userReward : planTarget !== null && center !== null ? Math.abs(center - planTarget) : null;
    if (riskDist !== null && rewardDist !== null) {
      const rr = rewardDist / riskDist;
      // A ratio built on a stop that normal movement would hit first says
      // nothing about the trade, so it is neither praised nor trusted.
      const verdict = stopTight
        ? "A stop this tight is likely to be hit first, so this ratio can't be trusted. Widen the stop, then check it again."
        : rr >= 10
        ? "That meets the 1.5 to 2 times rule. A ratio this high usually means a distant target, so check it is realistic."
        : rr >= 1.5
        ? "That meets the 1.5 to 2 times rule."
        : "That is under 1.5 times, so look for a further target or skip it.";
      const atFinal =
        userReward === null && (planLadder.length > 1 || planLadder[0]?.final) ? " at the final target" : "";
      // Say whose numbers these are: the trader's own plan, the suggested levels, or a mix.
      const rrFrom =
        userRisk !== null && userReward !== null
          ? "With your planned prices"
          : userRisk === null && userReward === null
          ? "With the suggested stop and targets"
          : "With your prices and the suggested levels";
      // Each backup entry has its own stop, so its own risk and reward to the same final target.
      const backupRiskText = backupPlans
        .map((b) => {
          const risk = b.stopInfo.riskDistance;
          const reward = planTarget !== null ? Math.abs(b.center - planTarget) : null;
          return risk > 0 && reward !== null
            ? ` Entry ${b.order}: you risk ${priceDistance(risk, symbol).text} to make ${priceDistance(reward, symbol).text}${atFinal} (${(reward / risk).toFixed(1)} times your risk).`
            : "";
        })
        .join("");
      // With a backup entry the first figures belong to Entry 1.
      const rrLead = backupPlans.length ? `For Entry 1, ${rrFrom.charAt(0).toLowerCase()}${rrFrom.slice(1)}` : rrFrom;
      const rrText =
        `${rrLead} you risk ${priceDistance(riskDist, symbol).text} to make ${priceDistance(rewardDist, symbol).text}${atFinal} (${rr.toFixed(1)} times your risk). ${verdict}`;
      // Only the trader's own numbers are graded; the suggestion is not.
      if (userRisk !== null && userReward !== null) {
        const rrShort = rr.toFixed(1);
        if (planSignals && !stopTight) planSignals.rr = rr;
        if (rr >= 1.5) {
          if (!stopTight) add(
            strengths,
            "risk",
            `Planned risk ${priceDistance(riskDist, symbol).text} to make ${priceDistance(rewardDist, symbol).text} (${rrShort} times your risk).`,
            `Reward is ${rrShort} times risk`,
            { priority: 0 }
          );
        } else {
          add(
            weaknesses,
            "risk",
            rr < 1
              ? `Planned risk ${priceDistance(riskDist, symbol).text} to make ${priceDistance(rewardDist, symbol).text}: more risk than reward.`
              : `Planned reward is only ${rrShort} times your risk (${priceDistance(riskDist, symbol).text} risked, ${priceDistance(rewardDist, symbol).text} to gain).`,
            rr < 1 ? "More risk than reward" : "Thin reward for the risk",
            { priority: 0, why: WHY.rewardRisk }
          );
        }
      }
      const planRisk = accountRisk({ facts, distance: riskDist, price: center });
      if (planRisk) {
        if (planSignals && userRisk !== null) planSignals.riskPct = planRisk.pct;
        const riskVerdict = describeAccountRisk(planRisk, { planned: true });
        add(
          riskVerdict.level === "ok" ? strengths : weaknesses,
          "risk",
          riskVerdict.text,
          riskVerdict.short,
          { priority: riskVerdict.priority, why: riskVerdict.why }
        );
        // Each backup entry has its own stop, so its own share of the account at risk. A sensible one
        // needs no extra bullet; one that is high is flagged, so "sensible" never covers only Entry 1.
        const backupAccount = backupPlans
          .map((b) => {
            const risk = accountRisk({ facts, distance: b.stopInfo.riskDistance, price: b.center });
            if (!risk) return null;
            const verdict = describeAccountRisk(risk, { planned: true });
            return { order: b.order, verdict, text: verdict.text.replace("At that stop,", `At Entry ${b.order}'s stop,`) };
          })
          .filter(Boolean);
        for (const item of backupAccount) {
          if (item.verdict.level === "ok") continue;
          add(
            weaknesses,
            "risk",
            item.text,
            `Entry ${item.order}: ${item.verdict.short.charAt(0).toLowerCase()}${item.verdict.short.slice(1)}`,
            { priority: item.verdict.priority, why: item.verdict.why }
          );
        }
        const backupAccountText = backupAccount.map((item) => ` ${item.text}`).join("");
        next.risk =
          `${rrText} ${riskVerdict.text} ${riskVerdict.level === "ok" ? "" : riskVerdict.advice}`.trim() +
          backupRiskText +
          backupAccountText;
      } else {
        next.risk = `${rrText} Risk only a small share of your account (many use 1%). ${riskUnknownHint(symbol)}${backupRiskText}`;
      }
    }
    if (stopShown && targetShown) {
      add(strengths, "exit", "Stop loss and take profit are both marked.", "Stop and target marked", {
        priority: 0,
      });
    }

    // The trader's own plan, laid out in one place.
    if (review) {
      snapshotTitle = "YOUR PLANNED TRADE:";
      snapshot.push(
        `Planned ${word} at ${planned.entry !== null ? (structured?.userPriceText?.entryPrice || fmtPrice(center)) : fmtPrice(center)}${planned.entry === null ? " (the Entry 1 area)" : ""}.`
      );
      if (planned.stop === null) {
        snapshot.push("No stop loss entered yet.");
      } else if (userRisk !== null) {
        snapshot.push(`Stop loss at ${structured?.userPriceText?.stopLoss || fmtPrice(planned.stop)}, ${priceDistance(userRisk, symbol).text} from your entry.`);
      } else {
        snapshot.push(`Stop loss at ${structured?.userPriceText?.stopLoss || fmtPrice(planned.stop)}, which is on the wrong side of your entry.`);
      }
      if (planned.target === null) {
        snapshot.push("No take profit entered yet.");
      } else if (userReward !== null) {
        snapshot.push(
          `Take profit at ${structured?.userPriceText?.takeProfit || fmtPrice(planned.target)}, ${priceDistance(userReward, symbol).text} from your entry${
            userRisk ? ` (${(userReward / userRisk).toFixed(1)} times your risk)` : ""
          }.`
        );
      } else {
        snapshot.push(`Take profit at ${structured?.userPriceText?.takeProfit || fmtPrice(planned.target)}, which is on the wrong side of your entry.`);
      }
      if (current !== null && Math.abs(current - center) > center * 0.0003) {
        snapshot.push(
          `Price is now ${fmtPrice(current)}, ${priceDistance(current - center, symbol).text} ${
            current > center ? "above" : "below"
          } your planned entry.`
        );
      }
      if (current !== null && planned.stop !== null && userRisk !== null && (isSell ? current >= planned.stop : current <= planned.stop)) {
        snapshot.push("Price is already beyond your planned stop, so this plan is no longer valid — do not enter it as planned.");
      } else if (current !== null && planned.target !== null && userReward !== null && (isSell ? current <= planned.target : current >= planned.target)) {
        snapshot.push("Price is already beyond your planned target, so this plan has passed — wait for a fresh setup.");
      }
    }

    // A pre-trade plan says what would make it wrong, so the trader knows when
    // to walk away, and that it is a plan, not a signal.
    if (preTrade && dir && planStopInfo) {
      const firstTarget = planLadder.length ? planLadder[0].price : null;
      // "Price reaches the first take profit before the entry fills" only makes
      // sense while price is still on the entry's side of that target. If price
      // is already past it (a sell planned above the market, with price below
      // the first target), reaching the entry means passing through it anyway.
      const targetStillAhead =
        firstTarget !== null && (current === null || (isSell ? current > firstTarget : current < firstTarget));
      // With backup entries each stop retires its own entry; the last one retires the whole idea.
      const cancelStops = [{ order: 1, price: planStopInfo.price }, ...backupPlans.map((b) => ({ order: b.order, price: b.stopInfo.price }))];
      const sameStop = cancelStops.every((stop) => fmtPrice(stop.price) === fmtPrice(planStopInfo.price));
      const cancelText = backupPlans.length && !sameStop
        ? cancelStops
            .map(
              (stop, index) =>
                `If a candle closes ${aboveWord} ${fmtPrice(stop.price)}, Entry ${stop.order} is wrong${
                  index === cancelStops.length - 1 ? ` and so is the whole ${word} idea` : ""
                }.`
            )
            .join(" ")
        : `If a candle closes ${aboveWord} ${fmtPrice(planStopInfo.price)}, this ${word} idea is wrong.`;
      next.cancel = `${cancelText}${
        targetStillAhead
          ? ` Skip it too if price reaches ${fmtPrice(firstTarget)} (your first take profit) before your entry fills.`
          : ""
      } Then stand aside and wait for a fresh setup.`;
    }
    if (preTrade && dir && center !== null) next.note = PLAN_NOTE;
  }

  // Every review speaks to the same key parts of a trade, so a trader learns what
  // each chart needs to show. When the chart (or the typed plan) gives nothing to
  // judge for one of them, say so and say why, instead of staying silent.
  {
    const covered = (pillar) =>
      strengths.some((item) => item.pillar === pillar) || weaknesses.some((item) => item.pillar === pillar);
    const preTradeMode = facts?.analysisType === "pre-trade";
    const noTradeShown = !tradeVisible && !order;
    const stopKnown = stopShown || planned.stop !== null || num(order?.stopPrice) !== null;
    const targetKnown = targetShown || planned.target !== null || num(order?.targetPrice) !== null;
    // A Pre-trade plan with no trade and no stop or take profit entered is simply not that far yet.
    // There is nothing to judge, so a missing stop, take profit, risk figure or trade management is
    // not a weakness (the suggested ones are in Next action, and unfilled boxes are never penalised).
    // A Post-trade chart, a placed trade, or a stop/take profit the trader did enter is still judged.
    const planningOnly = preTradeMode && noTradeShown && !stopKnown && !targetKnown;

    if (!covered("exit") && !stopKnown && !targetKnown && !planningOnly) {
      add(
        weaknesses,
        "exit",
        noTradeShown && !preTradeMode
          ? "No stop loss or take profit is marked, because no trade is shown on the chart, so your exit can't be checked."
          : "No stop loss or take profit is marked on the chart or typed in, so your exit can't be checked.",
        "No stop loss or take profit",
        { priority: 0, why: WHY.noStop }
      );
    }

    if (!covered("risk") && !planningOnly) {
      const inputs = readRiskInputs(facts);
      const reasons = [];
      if (!stopKnown && !targetKnown) reasons.push("there is no stop loss or take profit to measure it from");
      else if (!stopKnown) reasons.push("there is no stop loss to measure it from");
      else if (!targetKnown) reasons.push("there is no take profit to compare it with");
      if (inputs.balance === null && inputs.lots === null) reasons.push("no account balance or lot size was entered");
      else if (inputs.balance === null) reasons.push("no account balance was entered");
      else if (inputs.lots === null) reasons.push("no lot size was entered");
      if (reasons.length) {
        add(
          weaknesses,
          "risk",
          `Risk can't be checked yet: ${reasons.join(", and ")}.`,
          "Risk can't be checked yet",
          { priority: 0, why: "Aim for 1.5 to 2 times more reward than risk, and risk only a small share of your account." }
        );
      }
    }

    if (!covered("management") && !(preTradeMode && noTradeShown)) {
      add(
        weaknesses,
        "management",
        noTradeShown
          ? preTradeMode
            ? "There is no trade to manage yet. Decide in advance when you would move your stop to breakeven, take some profit or trail your stop."
            : "No trade is shown, so trade management (moving your stop to breakeven, taking partial profit, trailing your stop) can't be reviewed."
          : "Nothing on the chart shows how you managed the trade: moving the stop to breakeven, taking partial profit or trailing the stop.",
        "Trade management not shown",
        { priority: 0 }
      );
    }
  }

  // Mistakes the trader actually made on a placed trade, in the same words the
  // Mistake Detection Hub and the journal's progress tracking use, worst first.
  const mistakes = [];
  if (signals) {
    const flag = (title, severity) => mistakes.push({ title, severity });
    if (signals.stop === "none") flag("No stop loss", "HIGH RISK");
    if (signals.trend === "against") flag("Traded against the trend", "HIGH RISK");
    if (typeof signals.riskPct === "number" && signals.riskPct > 5) flag("Risk per trade too high", "HIGH RISK");
    if (signals.plan === "early") flag("Entered too early", "WARNING");
    if (signals.trigger === "missing") flag("Failed to wait for confirmation", "DISCIPLINE");
    if (signals.stop === "inside") flag("Stop inside a key level", "WARNING");
    if (signals.target === "none") flag("No take profit", "WARNING");
    if (typeof signals.rr === "number" && signals.rr < 1.5) flag("Risk-to-reward below plan", "MATH FLAW");
  }

  return { strengths, weaknesses, next, signals, planSignals, snapshot, snapshotTitle, mistakes, geometry };
}

const clamp = (value, low, high) => Math.max(low, Math.min(high, Math.round(value)));

const sentence = (lead, positives, negatives) => {
  if (positives.length && !negatives.length) return `${lead.strong}: ${positives.join(", ")}.`;
  if (!positives.length && negatives.length) return `${lead.weak}: ${negatives.join(", ")}.`;
  if (positives.length && negatives.length) {
    return `${lead.mixed}: ${positives.join(", ")}, but ${negatives.join(", ")}.`;
  }
  return null;
};

// Entry Accuracy and Risk Management for a placed trade, scored from the same
// pillar findings the bullets are written from, so the grade can never
// disagree with the feedback. Returns null when there is no readable order.
export function scoreFromSignals(signals) {
  if (!signals) return null;

  let entry = 50;
  const entryPositives = [];
  const entryNegatives = [];

  if (signals.trend === "with") {
    entry += 15;
    entryPositives.push("with the trend");
  } else if (signals.trend === "against") {
    entry -= 20;
    entryNegatives.push("against the trend");
  }

  if (signals.plan === "better" || signals.plan === "close") {
    entry += 15;
    entryPositives.push("at a good price");
  } else if (signals.plan === "early") {
    entry -= 10;
    entryNegatives.push("before price reached the planned level");
  } else if (signals.plan === "beyond") {
    entryNegatives.push("outside the planned zone");
  }

  if (signals.trigger === "found") {
    entry += 15;
    entryPositives.push("with a trigger candle");
  } else if (signals.trigger === "missing") {
    entry -= 10;
    entryNegatives.push("without a clear trigger candle");
  }

  // The trigger check reports what the chart shows at the entry level, not
  // which candle was clicked, so even a perfect entry stops short of 100.
  entry = clamp(entry, 20, 90);

  let risk = 30;
  const riskPositives = [];
  const riskNegatives = [];
  const hasStop = signals.stop && signals.stop !== "none";
  const hasTarget = signals.target && signals.target !== "none";

  if (hasStop) {
    risk += 25;
    if (signals.stop === "beyond") {
      risk += 10;
      riskPositives.push("stop placed beyond a key level");
    } else if (signals.stop === "inside") {
      risk -= 5;
      riskNegatives.push("stop placed inside a key level");
    } else if (signals.stop === "breakeven") {
      risk += 8;
      riskPositives.push("stop moved to breakeven");
    } else if (signals.stop === "locked") {
      risk += 8;
      riskPositives.push("profit locked in");
    } else {
      riskPositives.push("stop loss marked");
    }
  } else {
    riskNegatives.push("no stop loss");
  }

  if (hasTarget) {
    risk += 15;
    if (signals.target === "ok") {
      risk += 5;
      riskPositives.push("target at a key level");
    } else if (signals.target === "beyond") {
      risk -= 5;
      riskNegatives.push("target past a key level");
    } else {
      riskPositives.push("take profit marked");
    }
  } else {
    riskNegatives.push("no take profit");
  }

  if (typeof signals.rr === "number" && Number.isFinite(signals.rr)) {
    if (signals.rr >= 1.5) {
      risk += 15;
      riskPositives.push("good reward for the risk");
    } else if (signals.rr >= 1) {
      risk += 3;
      riskNegatives.push("thin reward for the risk");
    } else {
      risk -= 10;
      riskNegatives.push("more risk than reward");
    }
  }

  if (typeof signals.riskPct === "number" && Number.isFinite(signals.riskPct)) {
    const pctText = formatPercent(signals.riskPct);
    if (signals.riskPct > 10) {
      risk -= 35;
      riskNegatives.push(`risking ${pctText} of the account`);
    } else if (signals.riskPct > 5) {
      risk -= 20;
      riskNegatives.push(`risking ${pctText} of the account`);
    } else if (signals.riskPct > 2) {
      risk -= 8;
      riskNegatives.push(`risking ${pctText} of the account`);
    } else {
      risk += 5;
      riskPositives.push("sensible position size");
    }
  }

  risk = clamp(risk, 10, 95);

  return {
    entry,
    risk,
    entrySummary: sentence(
      { strong: "Strong entry", weak: "Weak entry", mixed: "Mixed entry" },
      entryPositives,
      entryNegatives
    ),
    riskSummary: sentence(
      { strong: "Solid risk plan", weak: "Weak risk plan", mixed: "Partly covered" },
      riskPositives,
      riskNegatives
    ),
  };
}

// Entry Readiness and Risk Plan scores for a plan the trader typed in Pre-trade
// mode, from the same findings the bullets are written from. Each part is null
// when the trader typed nothing it could be judged on, so the chart-only score
// stays. Unfilled boxes are never penalised.
export function scoreFromPlan(signals) {
  if (!signals) return null;

  let entry = null;
  if (signals.entryTyped && (signals.trend || signals.area)) {
    entry = 50;
    if (signals.trend === "with") entry += 15;
    else if (signals.trend === "against") entry -= 20;
    if (signals.area === "close") entry += 20;
    else if (signals.area === "early" || signals.area === "beyond") entry -= 10;
    else if (signals.area === "opposite") entry -= 20;
    entry = clamp(entry, 20, 90);
  }

  let risk = null;
  const hasStop = signals.stop && signals.stop !== "none";
  const hasTarget = signals.target && signals.target !== "none";
  if (hasStop || hasTarget) {
    risk = 45;
    if (signals.stop === "wrong") risk -= 25;
    else if (signals.stop === "tight") risk += 5;
    else if (signals.stop === "inside") risk += 10;
    else if (signals.stop === "ok") risk += 20;
    else if (signals.stop === "beyond") risk += 25;
    if (signals.target === "wrong") risk -= 15;
    else if (signals.target === "beyond") risk += 5;
    else if (signals.target === "ok") risk += 15;
    if (typeof signals.rr === "number" && Number.isFinite(signals.rr)) {
      if (signals.rr >= 1.5) risk += 15;
      else if (signals.rr >= 1) risk += 3;
      else risk -= 10;
    }
    if (typeof signals.riskPct === "number" && Number.isFinite(signals.riskPct)) {
      if (signals.riskPct > 10) risk -= 35;
      else if (signals.riskPct > 5) risk -= 20;
      else if (signals.riskPct > 2) risk -= 8;
      else risk += 5;
    }
    risk = clamp(risk, 10, 95);
  }

  return entry === null && risk === null ? null : { entry, risk };
}

// Orders pillar items (trade, entry, trigger, exit, risk, management), keeps
// at most `perPillar` per pillar, and prefixes each with its pillar label.
// Modes: default = the full one-line bullet; `withWhy` appends the short "why
// it matters" clause; `short` uses the 2-5 word headline instead.
export function compilePillarItems(
  items = [],
  { withWhy = false, short = false, perPillar = 2, limit = 6 } = {}
) {
  const rank = (pillar) => {
    const index = PILLAR_ORDER.indexOf(pillar);
    return index === -1 ? 99 : index;
  };

  const ordered = items
    .map((item, index) => ({ ...item, _index: index }))
    .sort((a, b) => {
      const byPillar = rank(a.pillar) - rank(b.pillar);
      if (byPillar !== 0) return byPillar;
      const byPriority = (a.priority ?? 1) - (b.priority ?? 1);
      if (byPriority !== 0) return byPriority;
      return a._index - b._index;
    });

  const counts = {};
  const seen = new Set();
  const out = [];

  for (const item of ordered) {
    const text = String((short && item.short) || item.text || "").trim();
    if (!text) continue;
    const key = `${item.pillar}|${text}`;
    if (seen.has(key)) continue;
    counts[item.pillar] = counts[item.pillar] || 0;
    if (counts[item.pillar] >= perPillar) continue;
    seen.add(key);
    counts[item.pillar] += 1;

    // noLabel: the item sorts with its pillar but is not about it, so no pillar name goes in front.
    const label = item.noLabel ? "" : PILLAR_LABELS[item.pillar];
    const why = withWhy && !short && item.why ? ` ${item.why}` : "";
    out.push(`${label ? `${label}: ` : ""}${text}${short ? "" : why}`);
    if (out.length >= limit) break;
  }

  return out;
}

// One bullet per pillar for the "Next action" section.
export function buildPillarNextSteps({ entryPlan = "", next = {} } = {}) {
  const steps = [];
  if (entryPlan) steps.push(`${PILLAR_LABELS.entry}: ${entryPlan}`);
  if (next.trigger) steps.push(`${PILLAR_LABELS.trigger}: ${next.trigger}`);
  if (next.exit) steps.push(`${PILLAR_LABELS.exit}: ${next.exit}`);
  if (next.risk) steps.push(`${PILLAR_LABELS.risk}: ${next.risk}`);
  if (next.management) steps.push(`${PILLAR_LABELS.management}: ${next.management}`);
  if (next.cancel) steps.push(`Cancel the idea: ${next.cancel}`);
  if (next.note) steps.push(`Remember: ${next.note}`);
  return steps;
}
