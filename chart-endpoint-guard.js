// A TradingView screenshot taken with the mouse over the chart shows the OHLC of
// the HOVERED candle in the top-left header, not the last candle. If the header
// values match an older candle of the provider's own data, the screenshot did not
// disagree with the data: the header was just reading a different candle.

const finite = (value) => Number.isFinite(Number(value)) && Number(value) > 0;

// Returns { datetime, index } of an older provider candle whose open/high/low/close
// match the header (at least `minMatches` of the 4 within `tolerance`), or null.
// The last `excludeLast` candles are never reported: a header that matches the
// final candles is a normal reading, not a hover.
export function findHoveredCandleMatch({
  candles = [],
  header = {},
  tolerance = 0,
  excludeLast = 3,
  minMatches = 4,
} = {}) {
  const fields = ["open", "high", "low", "close"];
  const given = fields.filter((field) => finite(header?.[field]));
  if (given.length < minMatches || !(tolerance > 0)) return null;
  const rows = Array.isArray(candles) ? candles : [];
  const limit = rows.length - Math.max(0, excludeLast);
  let best = null;
  for (let index = 0; index < limit; index += 1) {
    const candle = rows[index];
    if (!candle) continue;
    const matches = given.filter(
      (field) => finite(candle[field]) && Math.abs(Number(candle[field]) - Number(header[field])) <= tolerance
    ).length;
    if (matches >= minMatches && (!best || matches > best.matches)) {
      best = { index, datetime: candle.datetime || null, matches };
    }
  }
  return best;
}

// The header candle, when it comes AFTER the point the review was cut at. That candle is on the screenshot, so the
// chart runs at least to it and the end time was misread (AUDUSD H1, 14 Dec 2026: the chart ended about 15:00, was
// read as 05:00, and the true price was then taken for a hovered candle). All four header values must match, within a
// tight tolerance. The best match wins; null when there is none.
export function findLaterHeaderCandle({ candles = [], header = {}, after = "", tolerance = 0 } = {}) {
  const fields = ["open", "high", "low", "close"];
  if (!after || !(tolerance > 0) || !fields.every((field) => finite(header?.[field]))) return null;
  const afterKey = String(after).replace("T", " ");
  let best = null;
  for (const candle of Array.isArray(candles) ? candles : []) {
    const datetime = String(candle?.datetime || "").replace("T", " ");
    if (!datetime || datetime <= afterKey || !fields.every((field) => finite(candle[field]))) continue;
    const gaps = fields.map((field) => Math.abs(Number(candle[field]) - Number(header[field])));
    if (gaps.some((gap) => gap > tolerance)) continue;
    const total = gaps.reduce((sum, gap) => sum + gap, 0);
    if (!best || total < best.total) best = { datetime: candle.datetime, close: Number(candle.close), total };
  }
  return best;
}

// Close of the newest provider candle, used as the chart's endpoint price once a
// hovered header has proved the provider data is the chart's own dataset.
export function providerFinalClose(candles = []) {
  const rows = (Array.isArray(candles) ? candles : [])
    .filter((c) => c?.datetime && finite(c?.close))
    .sort((a, b) => String(a.datetime).localeCompare(String(b.datetime)));
  return rows.length ? Number(rows[rows.length - 1].close) : null;
}
