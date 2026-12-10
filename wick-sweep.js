// A one-candle run through an area to the far end of the week spends that area.
//
// GBPUSD and EURUSD H1, Wednesday 9 Dec 2026: one candle ran from above the week's levels straight down to the
// week's low (GBPUSD made a new one, EURUSD stopped 0.3 pip short) and closed high again. Price has already been
// back through those levels, so they are no longer places to wait for it. The trader's rule (10 Dec 2026):
//   - one candle, judged on hourly candles so that M1 to H1 reviews of the same week agree;
//   - it starts above the area, goes through it, and reaches the week's low so far, or stops a few pips short
//     (the other way round for sells);
//   - it is a wick: the candle closes back on the side it came from (a close beyond the area is a break, which
//     the zone and support/resistance rules judge);
//   - it is a long run, at least half of the week's range so far, so that a small poke under the week's low
//     cancels nothing;
//   - areas made on that day or later are not affected.

export const WICK_REACH_SHARE = 0.00025; // "a few pips": about 2.7 on EURUSD, about $0.95 on gold
export const WICK_RUN_SHARE = 0.5; // of the week's range so far; the two charts above ran about 90%

const positive = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};
const dayOf = (value) => String(value || "").slice(0, 10);

// Chart candles (M1 to H1) gathered into one candle per hour, oldest first.
export function hourlyCandles(candles = []) {
  const rows = (Array.isArray(candles) ? candles : [])
    .map((candle) => ({
      datetime: String(candle?.datetime || ""),
      open: positive(candle?.open),
      high: positive(candle?.high),
      low: positive(candle?.low),
      close: positive(candle?.close),
    }))
    .filter((row) => row.datetime && row.open && row.high && row.low && row.close)
    .sort((a, b) => a.datetime.localeCompare(b.datetime));
  const hours = new Map();
  for (const row of rows) {
    const key = row.datetime.slice(0, 13);
    const hour = hours.get(key);
    if (!hour) {
      hours.set(key, { ...row, date: dayOf(row.datetime) });
      continue;
    }
    hour.high = Math.max(hour.high, row.high);
    hour.low = Math.min(hour.low, row.low);
    hour.close = row.close;
  }
  return [...hours.values()];
}

// The hourly candles that made a long run to the far end of the week as it stood before them. `periods` are the
// days' highs and lows: the completed ones include the Sunday session, which the intraday candles may not.
export function findWickSweeps({ direction, candles = [], periods = [], reachShare = WICK_REACH_SHARE } = {}) {
  if (direction !== "bullish" && direction !== "bearish") return [];
  const buying = direction === "bullish";
  const days = (Array.isArray(periods) ? periods : [])
    .map((period) => ({ date: dayOf(period?.date ?? period?.key), high: positive(period?.high), low: positive(period?.low) }))
    .filter((period) => period.date && period.high !== null && period.low !== null);
  const weekStart = days.map((period) => period.date).sort()[0];
  if (!weekStart) return [];
  const further = (a, b) => (buying ? Math.min(a, b) : Math.max(a, b)); // towards the week's low for buys
  const nearer = (a, b) => (buying ? Math.max(a, b) : Math.min(a, b));
  const farOf = (row) => (buying ? row.low : row.high);
  const nearOf = (row) => (buying ? row.high : row.low);
  const rows = hourlyCandles(candles).filter((row) => row.date >= weekStart);
  const sweeps = [];
  const seen = []; // the candles before the one being judged
  rows.forEach((row) => {
    const previousClose = seen.at(-1)?.close ?? null;
    const before = [...days.filter((period) => period.date < row.date), ...seen];
    if (before.length) {
      const farEnd = before.map(farOf).reduce(further);
      const nearEnd = [...before.map(nearOf), row.open].reduce(nearer);
      const end = farOf(row);
      const reached = buying ? end <= farEnd * (1 + reachShare) : end >= farEnd * (1 - reachShare);
      // The candle's own travel from its open: a gap between candles is not a run.
      const longRun = Math.abs(row.open - end) >= WICK_RUN_SHARE * Math.abs(nearEnd - farEnd);
      if (reached && longRun) sweeps.push({ ...row, previousClose });
    }
    seen.push(row);
  });
  return sweeps;
}

// The first of those candles that went through an area made on an earlier day, or null.
export function wickThatSpent({ direction, price, formedDate, sweeps = [] } = {}) {
  const level = positive(price);
  const formed = dayOf(formedDate);
  if (level === null || !formed) return null;
  return sweeps.find((candle) => {
    if (!(candle.date > formed)) return false;
    const before = candle.previousClose;
    if (direction === "bullish")
      return (candle.open > level || (before !== null && before > level)) && candle.low < level && candle.close > level;
    if (direction === "bearish")
      return (candle.open < level || (before !== null && before < level)) && candle.high > level && candle.close < level;
    return false;
  }) || null;
}
