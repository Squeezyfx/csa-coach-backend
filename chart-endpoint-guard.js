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

// The chart's end time is sometimes read too early. The header prices are then on a LATER candle (AUDUSD H1,
// 14 Dec 2026: the chart ended during the 13:00 candle but was read as 05:00, and the true price was taken for a
// hovered candle). The screenshot catches that candle part-formed, so it is found in two steps.
const OHLC = ["open", "high", "low", "close"];
const sameShape = (row) => OHLC.every((field) => finite(row?.[field]));
const stamp = (value) => String(value || "").replace("T", " ");

// Step 1: candles after `after` that could have looked like the header at some moment: the same open, and the header
// high, low and close all inside the finished candle. Closest open first.
export function findHeaderCandleCandidates({ candles = [], header = {}, after = "", tolerance = 0, limit = 4 } = {}) {
  if (!after || !(tolerance > 0) || !sameShape(header)) return [];
  const [open, high, low, close] = OHLC.map((field) => Number(header[field]));
  return (Array.isArray(candles) ? candles : [])
    .filter((c) => sameShape(c) && stamp(c.datetime) > stamp(after) &&
      Math.abs(Number(c.open) - open) <= tolerance &&
      high <= Number(c.high) + tolerance && low >= Number(c.low) - tolerance &&
      close <= Number(c.high) + tolerance && close >= Number(c.low) - tolerance)
    .sort((a, b) => Math.abs(a.open - open) - Math.abs(b.open - open) || stamp(a.datetime).localeCompare(stamp(b.datetime)))
    .slice(0, limit);
}

// The end time can also be read too late: a broker clock ahead of the trader's own (USDCHF H1, 14 Dec 2026: the
// header's candle was an hour before the end time read). Step 1 for the candles in the `hours` up to that time.
export function findEarlierHeaderCandidates({ candles = [], header = {}, until = "", hours = 12, tolerance = 0, limit = 4 } = {}) {
  const text = stamp(until);
  const end = Date.parse(text.length > 10 ? `${text.replace(" ", "T")}Z` : `${text}T00:00:00Z`);
  if (!Number.isFinite(end)) return [];
  const from = new Date(end - hours * 3600000).toISOString().slice(0, 19).replace("T", " ");
  return findHeaderCandleCandidates({
    candles: (Array.isArray(candles) ? candles : []).filter((c) => stamp(c?.datetime) <= stamp(until)),
    header,
    after: from,
    tolerance,
    limit,
  });
}

// Looking back is only for a header that plainly belongs to another candle. A broker's price and the market data's
// differ by up to 0.09% on the same candle (16 benchmark charts), and a quiet earlier candle can then match all four
// header values by chance: 2915 and 2918 were cut 3 and 11 hours short (15 Dec 2026). The real case, 3010, was 0.24%.
export const headerClearlyElsewhere = (headerClose, reviewedClose) =>
  Number(headerClose) > 0 && Number(reviewedClose) > 0 &&
  Math.abs(Number(headerClose) - Number(reviewedClose)) > Number(headerClose) * 0.0012;

// Step 2: the minute at which the candle, built up from its finer candles, showed all four header values. That is
// the proof: a candle that only happens to contain these prices has no such minute. Returns the candle as it stood
// then, or null.
export function findHeaderMoment({ fineCandles = [], header = {}, tolerance = 0 } = {}) {
  if (!(tolerance > 0) || !sameShape(header)) return null;
  const rows = (Array.isArray(fineCandles) ? fineCandles : [])
    .filter(sameShape)
    .sort((a, b) => stamp(a.datetime).localeCompare(stamp(b.datetime)));
  let high = -Infinity, low = Infinity, best = null;
  for (const row of rows) {
    high = Math.max(high, Number(row.high));
    low = Math.min(low, Number(row.low));
    const candle = { open: Number(rows[0].open), high, low, close: Number(row.close) };
    const gaps = OHLC.map((field) => Math.abs(candle[field] - Number(header[field])));
    if (gaps.some((gap) => gap > tolerance)) continue;
    const total = gaps.reduce((sum, gap) => sum + gap, 0);
    if (!best || total < best.total) best = { at: row.datetime, ...candle, total };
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
