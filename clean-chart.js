/**
 * Clean chart data.
 *
 * A plain candlestick picture the page draws from the market data already downloaded for the
 * review, with only the levels the review talks about: Entry 1/2/3, the level to watch, the
 * trade lines (the trader's own order, or the planned entry, stop and take profits) and the
 * current price. No indicators, grids or the trader's own drawings, so it is always easy to
 * read, and every price on it is the exact number used in the written feedback.
 *
 * The candles come from the data provider, not the trader's broker, so a price can differ by a
 * fraction of a pip to a few pips from their own platform. The page says so under the picture.
 */

import { priceDistance } from "./trade-pillars.js";
import { offsetMsFor } from "./activity-profile.js";
import { isCryptoSymbol } from "./market-data-matching.js";

export const CLEAN_CHART_VERSION = "1.0.0";
export const CLEAN_CHART_MAX_CANDLES = 150;
const MIN_CANDLES = 10;
// Fewer candles than this in the analysis window is not enough context for a picture; the longer history is used instead.
const CLEAN_CHART_MIN_CONTEXT = 60;

const num = (value) => (value === null || value === undefined || value === "" ? NaN : Number(value));
const finite = (value) => Number.isFinite(num(value));

function decimalsFor(values) {
  let best = 2;
  for (const value of values) {
    const text = String(value);
    const dot = text.indexOf(".");
    if (dot >= 0) best = Math.max(best, Math.min(5, text.length - dot - 1));
  }
  return best;
}

function timeText(datetime) {
  return String(datetime || "").replace("T", " ").replace(/Z$/, "").slice(0, 16);
}

const INTRADAY_MINUTES = { M1: 1, M5: 5, M15: 15, M30: 30, H1: 60, H4: 240 };
const DAY_MS = 86400000;

// Some feeds keep sending nearly flat candles while the market is shut (gold from Twelve Data), which the
// picture drew as a long flat line the trader's own chart does not have (XAUUSD H1, 28-29 Nov 2026). Only a
// candle lying wholly between Friday 22:00 and Sunday 21:00 UTC is left out; on D1, one dated Saturday or
// Sunday. Crypto trades all week. This changes the picture only, never the levels or the review.
function withoutClosedWeekend(candles, { instrument, timeframe, timezone }) {
  if (String(process.env.CLEAN_CHART_HIDE_WEEKEND || "on").toLowerCase() === "off") return candles;
  if (!instrument || isCryptoSymbol(instrument)) return candles;
  const tf = String(timeframe || "").toUpperCase();
  const minutes = INTRADAY_MINUTES[tf];
  if (!minutes && tf !== "D1") return candles;
  const cache = new Map();
  return candles.filter((candle) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(candle?.datetime || ""));
    if (!match) return true;
    const [, year, month, date, hour = "0", minute = "0"] = match;
    const wall = Date.UTC(Number(year), Number(month) - 1, Number(date), Number(hour), Number(minute));
    if (!minutes) return ![0, 6].includes(new Date(wall).getUTCDay());
    const start = wall - offsetMsFor(`${year}-${month}-${date}`, timezone, cache);
    // Minutes since Friday 22:00 UTC; the market is shut for the next 47 hours (until Sunday 21:00).
    const sinceClose = (((start - Date.UTC(1970, 0, 2, 22)) % (7 * DAY_MS)) + 7 * DAY_MS) % (7 * DAY_MS) / 60000;
    return sinceClose + minutes > 47 * 60;
  });
}

function sameLevel(a, b, range) {
  return Math.abs(a - b) <= Math.max(range * 0.004, Math.abs(a) * 0.00003);
}

// "974 pips" on gold, "45 pips" on the dollar index and forex pairs; "0.8 pts" on silver, crypto and other indices. Shortened for the small name tag.
// Empty when either price is missing, so a label never shows a made-up size.
export function stopDistanceText(entryPrice, stopPrice, instrument = "") {
  const a = num(entryPrice);
  const b = num(stopPrice);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0 || a === b) return "";
  return priceDistance(a - b, instrument).text.replace(/ points$/, " pts").replace(/ per coin$/, "");
}

export function buildCleanChart({
  marketReference = null,
  finalFeedback = null,
  instrument = "",
  timeframe = "",
  analysisType = "",
  dataMatchStatus = "",
  entryWord = "Entry",
  showStopDistance = true,
} = {}) {
  const open = (candles) =>
    withoutClosedWeekend(Array.isArray(candles) ? candles : [], { instrument, timeframe, timezone: marketReference?.timezone || "UTC" });
  const primary = open(marketReference?.timeframeCandles);
  // The analysis window can hold only a few candles: an H1 chart on a Monday morning has just that morning's (GBPUSD H1,
  // 04:52 UTC 23 Nov 2026: four candles, so no picture although there was no entry to draw anyway). The longer same-interval
  // history up to the same cutoff then gives the picture its context. CLEAN_CHART_LONGER_CONTEXT=off turns it off.
  const longer = open(marketReference?.impulseCandles);
  const source = primary.length < CLEAN_CHART_MIN_CONTEXT && longer.length > primary.length &&
    String(process.env.CLEAN_CHART_LONGER_CONTEXT || "on").toLowerCase() !== "off"
    ? longer
    : primary;
  const rows = source
    .map((c) => ({
      t: timeText(c?.datetime),
      o: num(c?.open),
      h: num(c?.high),
      l: num(c?.low),
      c: num(c?.close),
    }))
    .filter((r) => r.t && [r.o, r.h, r.l, r.c].every(Number.isFinite) && r.h >= r.l)
    .sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0))
    .slice(-CLEAN_CHART_MAX_CANDLES);

  if (rows.length < MIN_CANDLES) {
    return {
      version: CLEAN_CHART_VERSION,
      status: "unavailable",
      reason: "Market data for this chart was not available, so a clean chart could not be drawn.",
      candles: [],
      levels: [],
      offChart: [],
    };
  }

  const high = Math.max(...rows.map((r) => r.h));
  const low = Math.min(...rows.map((r) => r.l));
  // A price in the thousands (gold, indices, crypto) is never meaningful to five decimals: the data carries
  // them, the trader's chart shows two (gold tags read 3853.26757 beside the text's 3853.27).
  const decimals = high >= 1000 ? Math.min(2, decimalsFor(rows.flatMap((r) => [r.o, r.h, r.l, r.c]))) : decimalsFor(rows.flatMap((r) => [r.o, r.h, r.l, r.c]));
  const range = high - low || Math.abs(high) * 0.001;
  const last = rows[rows.length - 1].c;

  const geometry = finalFeedback?.chartGeometry || {};
  const trade = geometry.trade || null;
  const levels = [];
  const add = (item) => {
    const price = num(item.price);
    if (!(price > 0)) return;
    // Two labels for one price share a line instead of drawing on top of each other.
    const twin = levels.find((existing) => existing.style === item.style && sameLevel(existing.price, price, range));
    if (twin) {
      if (!twin.label.includes(item.label)) {
        twin.label += ` / ${item.label}`;
        if (item.size) twin.sizes.push(item.size);
      }
      return;
    }
    const { size, ...rest } = item;
    levels.push({ ...rest, price, sizes: size ? [size] : [] });
  };
  // "Stop 2 / Stop 3" share one line and one price, so their sizes follow the names together:
  // "Stop 2 / Stop 3 (192.3 / 116.2 pts)", with the shared price after it on the tag.
  const labelWithSizes = (level) => {
    const sizes = level.sizes || [];
    if (!sizes.length) return level.label;
    const unit = (text) => text.replace(/^[\d.,]+\s*/, "");
    // A coin's size is "$0.0028" (no number-then-unit): joined as is, an identical one shown once.
    if (sizes.some((text) => !/^[\d.,]/.test(text))) return `${level.label} (${[...new Set(sizes)].join(" / ")})`;
    const sameUnit = sizes.length > 1 && sizes.every((text) => unit(text) === unit(sizes[0]));
    const text = sameUnit ? `${sizes.map((s) => s.slice(0, s.length - unit(s).length).trim()).join(" / ")} ${unit(sizes[0])}` : sizes.join(" / ");
    return `${level.label} (${text})`;
  };

  // Entries the framework selected.
  [finalFeedback?.entry1, finalFeedback?.entry2, finalFeedback?.entry3].forEach((entry, index) => {
    if (entry && finite(entry.authoritativeCenter)) {
      add({ id: `E${index + 1}`, kind: "entry", style: "entry", label: `${entryWord} ${index + 1}`, price: entry.authoritativeCenter });
    }
  });

  // The one or two levels worth watching, as the written review names them.
  (Array.isArray(geometry.watch) ? geometry.watch : []).slice(0, 2).forEach((item) => {
    add({ id: "W", kind: "watch", style: "watch", label: "Level to watch", price: item.price });
  });

  // The size of a stop, measured from the entry it belongs to: "Stop 1 (97.42 pts)".
  const sizeOf = (entryPrice, stopPrice) => (showStopDistance ? stopDistanceText(entryPrice, stopPrice, instrument) : "");
  const firstEntryPrice = finite(trade?.entry) ? trade.entry : finalFeedback?.entry1?.authoritativeCenter;

  if (trade && trade.kind === "placed") {
    add({ id: "TE", kind: "trade", style: "yourEntry", label: "Your entry", price: trade.entry });
    if (finite(trade.stop)) add({ id: "TS", kind: "trade", style: "stop", label: "Your stop", size: sizeOf(trade.entry, trade.stop), price: trade.stop });
    (trade.targets || []).forEach((price) => add({ id: "TT", kind: "trade", style: "target", label: "Your take profit", price }));
  } else if (trade && trade.kind === "plan") {
    if (trade.entryTyped) add({ id: "TE", kind: "trade", style: "yourEntry", label: "Your entry", price: trade.entry });
    if (finite(trade.stopTyped)) add({ id: "TS", kind: "trade", style: "stop", label: "Your stop", size: sizeOf(firstEntryPrice, trade.stopTyped), price: trade.stopTyped });
    if (finite(trade.targetTyped)) add({ id: "TT", kind: "trade", style: "target", label: "Your take profit", price: trade.targetTyped });
    // The coach's suggested exits, drawn lighter than the trader's own.
    // With backup entries each entry has its own stop: "Stop 1", "Stop 2", ... instead of one "Suggested stop".
    const backups = (Array.isArray(trade.backups) ? trade.backups : []).filter((item) => finite(item?.stop));
    if (finite(trade.stop) && !(finite(trade.stopTyped) && sameLevel(trade.stop, num(trade.stopTyped), range))) {
      add({ id: "SS", kind: "plan", style: "planStop", label: backups.length ? "Stop 1" : "Suggested stop", size: sizeOf(firstEntryPrice, trade.stop), price: trade.stop });
    }
    backups.forEach((item) => {
      add({ id: `SS${item.order}`, kind: "plan", style: "planStop", label: `Stop ${item.order}`, size: sizeOf(item.entry, item.stop), price: item.stop });
    });
    const targets = Array.isArray(trade.targets) ? trade.targets : [];
    targets.forEach((price, index) => {
      if (finite(trade.targetTyped) && sameLevel(num(price), num(trade.targetTyped), range)) return;
      const isLast = index === targets.length - 1;
      add({
        id: `ST${index + 1}`,
        kind: "plan",
        style: "planTarget",
        label: targets.length === 1 ? "Suggested take profit" : isLast ? "Final TP" : `TP${index + 1}`,
        price,
      });
    });
  }

  // Keep every level whose price is near the candles. A level far outside them (for example a
  // Monday level when the picture shows only a late-week stretch) would squash the candles, so
  // it is listed under the picture instead.
  const pad = range * 0.6;
  const visible = [];
  const offChart = [];
  for (const entry of levels) {
    const { sizes, ...level } = entry;
    level.label = labelWithSizes(entry);
    if (level.price >= low - pad && level.price <= high + pad) visible.push(level);
    else offChart.push({ label: level.label, price: level.price });
  }

  return {
    version: CLEAN_CHART_VERSION,
    status: "ok",
    instrument: String(instrument || "").toUpperCase(),
    timeframe: String(timeframe || "").toUpperCase(),
    analysisType: String(analysisType || ""),
    // How well the chart's own price matched the market data. When it did not (the date or
    // candle could not be verified, which is common when the mouse pointer is on the chart),
    // the page tells the trader the review is less reliable and how to get a better one.
    dataMatch: String(dataMatchStatus || ""),
    decimals,
    last,
    candles: rows.map((r) => [r.t, r.o, r.h, r.l, r.c]),
    levels: visible,
    offChart,
    note: "Drawn from market data, not your broker's feed, so prices can differ by a few pips from your own chart.",
  };
}
