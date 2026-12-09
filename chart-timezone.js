import { normalizeFrameworkTimeframe } from "./framework-calendar.js";
// The timezone a chart prints beside its clock ("UTC", "UTC+1", "UTC-5:30").
export function parseChartTimezoneLabel(value) {
  const text = String(value ?? "").trim().toUpperCase().replace(/\s+/g, "");
  const match = /^(?:UTC|GMT)(?:([+-])(\d{1,2})(?::?(\d{2}))?)?$/.exec(text);
  if (!match) return null;
  const hours = Number(match[2] || 0);
  const minutes = Number(match[3] || 0);
  if (hours > 14 || minutes > 59) return null;
  const sign = match[1] === "-" ? -1 : 1;
  const offsetMinutes = sign * (hours * 60 + minutes);
  const label = offsetMinutes === 0
    ? "UTC"
    : `UTC${sign < 0 ? "-" : "+"}${hours}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""}`;
  return { label, offsetMinutes };
}

// "YYYY-MM-DD HH:mm:ss" read on a clock that is `fromOffsetMinutes` from UTC,
// written as the same instant on the wall clock of `timezone`.
export function wallClockInTimezone(text, fromOffsetMinutes, timezone) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(String(text || "").trim());
  if (!match) return null;
  const instant =
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6])) -
    fromOffsetMinutes * 60000;
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(instant));
    const part = (type) => parts.find((item) => item.type === type)?.value;
    return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}:${part("second")}`;
  } catch {
    return null;
  }
}

// A final-visible cutoff (the printed clock, or the end of the chart's last
// day) is in the chart's timezone, not the device's. A UTC chart makes UTC the
// provider timezone (so days and candles line up with the chart); any other
// printed offset keeps the device timezone and moves the cutoff to the same
// instant.
export function alignCutoffToChartTimezone({ chartCutoff, chartTimezone, deviceTimezone }) {
  const unchanged = { timezone: deviceTimezone, endDateTime: chartCutoff?.endDateTime || null, applied: false };
  const chart = parseChartTimezoneLabel(chartTimezone);
  if (!chart || chartCutoff?.mode !== "final_visible" || !["exact-visible", "day"].includes(chartCutoff?.precision)) return unchanged;
  if (chart.offsetMinutes === 0) return { ...unchanged, timezone: "UTC", applied: true, chartTimezone: chart.label };
  const moved = wallClockInTimezone(chartCutoff.endDateTime, chart.offsetMinutes, deviceTimezone);
  return moved ? { ...unchanged, endDateTime: moved, applied: true, chartTimezone: chart.label } : unchanged;
}

// The clock time (HH:MM) the screenshot was taken at. The chart's own clock, read as printed ("20:11:58
// UTC"), is preferred: the older latestVisibleTime field is a guess at the last candle's time and
// sometimes holds only the minutes and seconds of the clock ("11:58"). A clock read as printed counts as a
// confident read; the older field must be medium or high, and "00:00" there is treated as a placeholder.
export function chartClockTime(chartDetection) {
  const clock = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(String(chartDetection?.chartClock || "").trim());
  if (clock) return { time: `${clock[1]}:${clock[2]}`, fromClock: true };
  const time = String(chartDetection?.latestVisibleTime || "").trim();
  const confidence = String(chartDetection?.latestVisibleTimeConfidence || "").toLowerCase();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || time === "00:00" || !["high", "medium"].includes(confidence)) return null;
  return { time, fromClock: false };
}

// How many minutes ago the chart's printed clock was, or null when the clock
// cannot be trusted (no printed timezone, a placeholder or low-confidence time,
// or a date other than the one being reviewed).
export function chartClockAgeMinutes({ chartDetection, chartTimezone, nowMs, resolvedDate } = {}) {
  const chart = parseChartTimezoneLabel(chartTimezone);
  const date = String(chartDetection?.latestVisibleDate || "").trim();
  const clock = chartClockTime(chartDetection);
  if (!chart || !clock || !Number.isFinite(nowMs) || date !== resolvedDate) return null;
  const time = clock.time;
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!parts) return null;
  const instant =
    Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]), Number(time.slice(0, 2)), Number(time.slice(3, 5)), 59) -
    chart.offsetMinutes * 60000;
  return (nowMs - instant) / 60000;
}

// A screenshot analysed long after it was taken falls back to "end of the
// chart's day", which pulls in every candle printed since. When the chart
// prints its timezone and a readable clock, that clock is the better cutoff for
// such a stale screenshot. Fresh screenshots keep the end-of-day fallback.
export function staleClockCutoff({ chartCutoff, chartDetection, chartTimezone, nowMs, staleMinutes = 45 } = {}) {
  if (chartCutoff?.mode !== "final_visible" || chartCutoff?.source !== "chart-final-visible-day-fallback") return null;
  const age = chartClockAgeMinutes({ chartDetection, chartTimezone, nowMs, resolvedDate: chartCutoff.resolvedDate });
  if (age === null || age < staleMinutes) return null;
  return { endDateTime: `${chartDetection.latestVisibleDate} ${chartClockTime(chartDetection).time}:59`, ageMinutes: Math.round(age) };
}

// WEEKENDS. Currency, index and metal markets are shut from Friday evening to Sunday evening (about 21:00 to
// 22:00 UTC), so a weekend date means the week that has just closed and the review runs to the end of its Friday.
// Crypto trades all week and is left alone.
const DAY_MS = 86400000;
const isoDate = (ms) => new Date(ms).toISOString().slice(0, 10);

// The Friday to review instead of a Saturday, or of a Sunday before the market has reopened; otherwise null.
export function weekendReviewDate({ date, nowMs, tradesOnWeekends = false } = {}) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || "").trim());
  if (tradesOnWeekends || !parts || !Number.isFinite(nowMs)) return null;
  const midnight = Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  const day = new Date(midnight).getUTCDay();
  if (day === 6) return isoDate(midnight - DAY_MS);
  if (day === 0 && nowMs < midnight + 21 * 3600000) return isoDate(midnight - 2 * DAY_MS);
  return null;
}

// While the market is shut for the weekend, the Friday that has just closed; otherwise null.
export function closedWeekendFriday(nowMs) {
  if (!Number.isFinite(nowMs)) return null;
  const now = new Date(nowMs);
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const day = now.getUTCDay();
  if (day === 6) return isoDate(midnight - DAY_MS);
  if (day === 0 && now.getUTCHours() < 21) return isoDate(midnight - 2 * DAY_MS);
  if (day === 5 && now.getUTCHours() >= 22) return isoDate(midnight);
  return null;
}

// The chart prints the time it was captured, not a date, so over the weekend that time must not be put on
// Friday (USDCAD H1, Saturday 28 Nov 2026 14:08: the review was cut off at Friday 14:08). "ignore": the clock
// matches the time now, so the screenshot was just taken. "check_price": an earlier time, which may be Friday's
// or earlier the same weekend, so the chart's price decides. null: the clock can be used as usual.
export function weekendClockRule({ chartDetection, chartTimezone, nowMs, resolvedDate, tradesOnWeekends = false } = {}) {
  const friday = closedWeekendFriday(nowMs);
  if (tradesOnWeekends || !friday || resolvedDate !== friday) return null;
  const chart = parseChartTimezoneLabel(chartTimezone);
  const clock = chartClockTime(chartDetection);
  if (!chart || !clock || !clock.fromClock) return null;
  // Friday evening itself: the clock is today's and already belongs to the reviewed day.
  if (isoDate(nowMs + chart.offsetMinutes * 60000) === friday) return null;
  const clockUtc = Number(clock.time.slice(0, 2)) * 60 + Number(clock.time.slice(3, 5)) - chart.offsetMinutes;
  const nowUtc = Math.floor(nowMs / 60000) % 1440;
  const since = (((nowUtc - clockUtc) % 1440) + 1440) % 1440;
  return since <= 45 || since >= 1430 ? "ignore" : "check_price";
}

// Does the chart's price sit on the week's closing price?
export function matchesWeekClose({ price, close, tolerance = 0 } = {}) {
  const p = Number(price);
  const c = Number(close);
  if (!(p > 0) || !(c > 0)) return false;
  return Math.abs(p - c) <= Math.max(Number(tolerance) * 3 || 0, c * 0.0005);
}

// True when the chart's clock is recent: the feed's candle that is still
// forming right now is then the screenshot's own final candle.
export function isFreshChartClock({ chartDetection, chartTimezone, nowMs, resolvedDate, freshMinutes = 45, futureMinutes = 10 } = {}) {
  const age = chartClockAgeMinutes({ chartDetection, chartTimezone, nowMs, resolvedDate });
  return age !== null && age >= -futureMinutes && age < freshMinutes;
}

// A printed clock that matches the server's own clock means the screenshot was taken minutes ago, so its
// last candle is TODAY's, whatever date the chart reader guessed from month labels. A reader that sees
// only "Nov" on a daily chart can be days out: at 02:47 UTC on 17 Nov a dollar-index chart was read as
// 16 Nov and USDCHF as 14 Nov, which cut the review off a day or three early, left the feed unmatched
// and gave no entries. Returns { date, readDate, ageMinutes } when the reader's date is replaced by
// today's date in the chart's timezone, or null (reader's date already right, evidence explicit, no
// trustworthy clock or timezone, a clock that is not fresh, or a weekend where the last candle is Friday's).
const EXPLICIT_DATE_EVIDENCE = ["explicit_final_candle_timestamp", "verified_axis_bar_count", "verified_single_anchor_pixel_count", "verified_multi_anchor_axis_count"];
// confirmed: true asks the opposite question: the reader's date is ALREADY today's date by the live clock
// (for example the typed date that replaced a date in the future), so the clock proves it. Returns the same
// shape, or null when the date differs or any of the conditions above fails.
export function liveClockDate({ chartDetection, chartTimezone, nowMs, freshMinutes = 45, futureMinutes = 10, confirmed = false } = {}) {
  const chart = parseChartTimezoneLabel(chartTimezone);
  const clock = chartClockTime(chartDetection);
  if (!chart || !clock || !clock.fromClock || !Number.isFinite(nowMs)) return null;
  if (EXPLICIT_DATE_EVIDENCE.includes(String(chartDetection?.latestVisibleDateEvidence || ""))) return null;
  const readDate = String(chartDetection?.latestVisibleDate || "").trim();
  const hour = Number(clock.time.slice(0, 2));
  const minute = Number(clock.time.slice(3, 5));
  // Today's date in the chart's own timezone, then the neighbours (a clock just either side of midnight).
  const chartNow = new Date(nowMs + chart.offsetMinutes * 60000);
  const base = Date.UTC(chartNow.getUTCFullYear(), chartNow.getUTCMonth(), chartNow.getUTCDate());
  for (const dayShift of [0, -1, 1]) {
    const day = new Date(base + dayShift * 86400000);
    const instant = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour, minute, 59) - chart.offsetMinutes * 60000;
    const age = (nowMs - instant) / 60000;
    if (age < -futureMinutes || age >= freshMinutes) continue;
    // Saturday and Sunday: markets are shut, the last candle is Friday's, so today's date is not the candle's date.
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) return null;
    const date = day.toISOString().slice(0, 10);
    if ((date === readDate) !== confirmed) return null;
    return { date, readDate: readDate || null, ageMinutes: Math.round(age) || 0 };
  }
  return null;
}

export function liveClockConfirmsDate(args = {}) {
  return liveClockDate({ ...args, confirmed: true });
}

// A screenshot's clock cannot be later than now. When the date read plus the printed clock is still ahead of the
// server, the screenshot was taken at that clock time on an EARLIER day, so the day before is used (EURUSD H1:
// ending Wed 2 Dec 2026 23:53, run again at 03:50 on Thursday and read as the 3rd from the axis, which pulled in
// three hours of later candles and changed the entries). The future-date guard cannot see this: it compares the
// date at the last candle's time, usually unread, so at 00:00. Needs a printed timezone and a clock with seconds
// (the chart's own clock, not an axis time label), and the clock must be ahead in the device's timezone too, in
// case the printed one was misread. An explicit date is never replaced. A Sunday is only used from 21:00 UTC,
// when session markets have reopened. Returns { date, readDate, clock } or null.
export function dateBeforeFutureClock({ chartDetection, chartTimezone, nowMs, deviceOffsetMinutes = null, tradesOnWeekends = false, graceMinutes = 10 } = {}) {
  const chart = parseChartTimezoneLabel(chartTimezone);
  const clock = /^([01]\d|2[0-3]):([0-5]\d):([0-5]\d)$/.exec(String(chartDetection?.chartClock || "").trim());
  const readDate = String(chartDetection?.latestVisibleDate || "").trim();
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(readDate);
  if (!chart || !clock || !parts || !Number.isFinite(nowMs)) return null;
  if (EXPLICIT_DATE_EVIDENCE.includes(String(chartDetection?.latestVisibleDateEvidence || ""))) return null;
  const offset = Number.isFinite(deviceOffsetMinutes) ? Math.max(chart.offsetMinutes, deviceOffsetMinutes) : chart.offsetMinutes;
  const wall = Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]), Number(clock[1]), Number(clock[2]), Number(clock[3]));
  if (wall - offset * 60000 <= nowMs + graceMinutes * 60000) return null;
  const before = wall - DAY_MS;
  // Still ahead a day earlier: the date is further out than this rule explains.
  if (before - offset * 60000 > nowMs + graceMinutes * 60000) return null;
  const midnight = before - (before % DAY_MS);
  if (!tradesOnWeekends && new Date(midnight).getUTCDay() === 0 && before - chart.offsetMinutes * 60000 < midnight + 21 * 3600000) return null;
  return { date: isoDate(before), readDate, clock: clock[0] };
}

// True when the chart's printed clock (not the last candle's time) matches the server's own clock in the chart's
// timezone: the screenshot was taken minutes ago, on today or a day either side of midnight.
function printedClockMatchesNow({ chartDetection, chartTimezone, nowMs, freshMinutes = 45, futureMinutes = 10 } = {}) {
  const chart = parseChartTimezoneLabel(chartTimezone);
  const clock = chartClockTime(chartDetection);
  if (!chart || !clock || !clock.fromClock || !Number.isFinite(nowMs)) return false;
  const hour = Number(clock.time.slice(0, 2));
  const minute = Number(clock.time.slice(3, 5));
  const chartNow = new Date(nowMs + chart.offsetMinutes * 60000);
  const base = Date.UTC(chartNow.getUTCFullYear(), chartNow.getUTCMonth(), chartNow.getUTCDate());
  return [0, -1, 1].some((dayShift) => {
    const day = new Date(base + dayShift * 86400000);
    const instant = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour, minute, 59) - chart.offsetMinutes * 60000;
    const age = (nowMs - instant) / 60000;
    return age >= -futureMinutes && age < freshMinutes;
  });
}

// YEAR SLIP. A TradingView axis prints "Nov" and day numbers but no year, so the chart reader fills the year in from
// habit. A dollar-index chart taken at 22:43 UTC on Sunday 22 Nov 2026 was read as 22 Nov 2024 although 2026-11-22 was
// typed: the review ran on 2024 data, the feed never matched (103.87 against 107.5) and a price search then settled on
// 2023. When the reader's date was only inferred, its year differs from the typed date's year, its month and day sit
// within maxDayGap days of the typed date moved into the reader's year, and the chart's printed clock matches the
// server's clock (so the screenshot is from now, not from an old chart of the same time of year), the reader's month
// and day are kept and the typed date's year is used. Returns { date, readDate, typedDate } or null.
export function correctChartDateYear({ chartDetection, chartTimezone, nowMs, selectedDateText, maxDayGap = 3 } = {}) {
  if (EXPLICIT_DATE_EVIDENCE.includes(String(chartDetection?.latestVisibleDateEvidence || ""))) return null;
  const read = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(chartDetection?.latestVisibleDate || "").trim());
  const typed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(selectedDateText || "").trim());
  if (!read || !typed || !Number.isFinite(nowMs)) return null;
  const typedYear = Number(typed[1]);
  if (Number(read[1]) === typedYear) return null;
  const moved = Date.UTC(typedYear, Number(read[2]) - 1, Number(read[3]));
  const date = new Date(moved).toISOString().slice(0, 10);
  if (date.slice(5) !== `${read[2]}-${read[3]}`) return null; // 29 Feb in a year without one
  const typedMs = Date.UTC(typedYear, Number(typed[2]) - 1, Number(typed[3]));
  if (Math.abs(moved - typedMs) > maxDayGap * 86400000) return null;
  if (moved > nowMs + 86400000) return null; // a date in the future is not a fix
  if (!printedClockMatchesNow({ chartDetection, chartTimezone, nowMs })) return null;
  return { date, readDate: String(chartDetection.latestVisibleDate).trim(), typedDate: String(selectedDateText).trim() };
}

// A screenshot cannot be from the future. True when the chart's date (and clock, when readable) lies
// ahead of the server's now. Without a printed timezone the furthest-ahead timezone (UTC+14) is allowed.
export function chartDateIsInFuture({ chartDetection, chartTimezone, nowMs, graceMinutes = 10, unprintedMaxOffsetMinutes = 14 * 60 } = {}) {
  const date = String(chartDetection?.latestVisibleDate || "").trim();
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!parts || !Number.isFinite(nowMs)) return false;
  const time = String(chartDetection?.latestVisibleTime || "").trim();
  const hasTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  const chart = parseChartTimezoneLabel(chartTimezone);
  // With no printed timezone, a readable clock may be at most unprintedMaxOffsetMinutes ahead of UTC (MT4 servers sit at
  // UTC+2/+3, so the caller passes about +5h). A date with no clock keeps the wide UTC+14 allowance: it cannot be judged closely.
  const offsetMinutes = chart ? chart.offsetMinutes : hasTime ? unprintedMaxOffsetMinutes : 14 * 60;
  const instant =
    Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]), hasTime ? Number(time.slice(0, 2)) : 0, hasTime ? Number(time.slice(3, 5)) : 0, 0) -
    offsetMinutes * 60000;
  return instant > nowMs + graceMinutes * 60000;
}

// When the chart reader's date is in the future (the empty axis space to the right of the last candle
// can read as tomorrow), the typed date replaces it if that date is possible. Null when the date is fine.
export function rescueFutureChartDate({ chartDetection, chartTimezone, nowMs, selectedDateText, unprintedMaxOffsetMinutes } = {}) {
  if (!chartDateIsInFuture({ chartDetection, chartTimezone, nowMs, unprintedMaxOffsetMinutes })) return null;
  const typed = /^\d{4}-\d{2}-\d{2}$/.test(String(selectedDateText || "")) ? String(selectedDateText) : null;
  const usable = typed !== null && !chartDateIsInFuture({ chartDetection: { ...chartDetection, latestVisibleDate: typed }, chartTimezone, nowMs, unprintedMaxOffsetMinutes });
  return { rejectedDate: chartDetection.latestVisibleDate, date: usable ? typed : null };
}

// The UTC offset (minutes) of an IANA timezone at a given instant, or null when it cannot be worked out.
export function timezoneOffsetMinutesAt(timezone, nowMs) {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(new Date(nowMs));
    const get = (type) => Number(parts.find((p) => p.type === type)?.value);
    const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
    if (!Number.isFinite(wall)) return null;
    return Math.round((wall - Math.floor(nowMs / 60000) * 60000) / 60000);
  } catch {
    return null;
  }
}

// When the chart reader returned no timezone, the printed clock can still give it away: a screenshot taken
// minutes ago shows a clock within a few minutes of the server's own clock, at a whole-hour offset from UTC.
// Only UTC and the device's own timezone are considered (TradingView prints one of those), so an old
// screenshot whose age happens to be a whole number of hours is not mistaken for another timezone. The
// printed date must agree too. Returns a label such as "UTC+1", or null when there is no single clear answer.
export function inferChartTimezoneFromLiveClock({ chartDetection, nowMs, deviceTimezone, windowMinutes = 6 } = {}) {
  if (parseChartTimezoneLabel(chartDetection?.chartTimezone)) return null;
  const date = String(chartDetection?.latestVisibleDate || "").trim();
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const clock = chartClockTime(chartDetection);
  if (!parts || !clock || !Number.isFinite(nowMs)) return null;
  const time = clock.time;
  const deviceOffset = deviceTimezone ? timezoneOffsetMinutesAt(deviceTimezone, nowMs) : null;
  const candidates = [0];
  if (deviceOffset !== null && deviceOffset % 60 === 0 && deviceOffset !== 0) candidates.push(deviceOffset);
  const printedLocal = Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]), Number(time.slice(0, 2)), Number(time.slice(3, 5)), 0);
  const fits = candidates.filter((offset) => {
    const ageMinutes = (nowMs - (printedLocal - offset * 60000)) / 60000;
    return ageMinutes >= -windowMinutes && ageMinutes <= windowMinutes;
  });
  if (fits.length !== 1) return null;
  const offset = fits[0];
  if (offset === 0) return "UTC";
  const sign = offset < 0 ? "-" : "+";
  return `UTC${sign}${Math.abs(offset) / 60}`;
}

const INTRADAY_MINUTES = { M1: 1, M5: 5, M15: 15, M30: 30, H1: 60 };

// The open time (HH:MM, on the provider's clock) of the candle that was forming when the screenshot was
// taken: the chart's clock rounded down to the timeframe. A feed candle is labelled by its open time, so
// this is the time the feed check must find on the live candle (a clock of 17:19 is the 17:00 H1 candle).
// Null for timeframes above H1 or when the clock, its timezone or the date is missing.
export function liveCandleOpenTime({ chartDetection, chartTimezone, timeframe, providerTimezone } = {}) {
  const minutes = INTRADAY_MINUTES[String(timeframe || "").toUpperCase()];
  const chart = parseChartTimezoneLabel(chartTimezone);
  const clock = chartClockTime(chartDetection);
  const date = String(chartDetection?.latestVisibleDate || "").trim();
  if (!minutes || !chart || !clock || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const wall = wallClockInTimezone(`${date} ${clock.time}:00`, chart.offsetMinutes, providerTimezone || "UTC");
  if (!wall) return null;
  const floored = Math.floor((Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16))) / minutes) * minutes;
  return `${String(Math.floor(floored / 60)).padStart(2, "0")}:${String(floored % 60).padStart(2, "0")}`;
}

// The first hour of a trading day (the first candle of the chart's size, for example 00:00-00:59 on H1): the
// day's first candle is still forming, so the feed holds no finished candle for today and the review has no
// row for today's period. Without that row the week's Fibonacci frame cannot be verified and no entry is
// found (DXY 2026-11-12 00:49 UTC). The earlier days are complete and unchanged, so the review is taken
// as of the end of the previous day instead: { endDateTime, resolvedDate } or null when it does not apply.
// Applies only to day-based frameworks (M1-H1) on Tuesday to Friday for session markets: Monday's first hour
// belongs to the Sunday-evening open, and crypto trades every day. `candles` are the feed's finished candles.
export function firstCandleOfDayGap({ endDateTime, timeframe, candles = [], tradesOnWeekends = false } = {}) {
  if (tradesOnWeekends) return null;
  const minutes = { M1: 1, M5: 5, M15: 15, M30: 30, H1: 60 }[normalizeFrameworkTimeframe(timeframe)];
  const end = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/.exec(String(endDateTime || ""));
  if (!minutes || !end) return null;
  if (Number(end[2]) * 60 + Number(end[3]) >= minutes) return null;
  const today = new Date(`${end[1]}T00:00:00Z`);
  const weekday = today.getUTCDay();
  if (!Number.isFinite(weekday) || weekday < 2 || weekday > 5) return null;
  const latest = (Array.isArray(candles) ? candles : [])
    .map((candle) => String(candle?.datetime || "").slice(0, 10))
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
    .sort()
    .at(-1);
  if (!latest) return null;
  today.setUTCDate(today.getUTCDate() - 1);
  const previous = today.toISOString().slice(0, 10);
  // Only when the feed stops exactly at the end of yesterday: today already has a candle, or the feed is
  // missing more than today's first candle, and neither is this case.
  if (latest !== previous) return null;
  return { endDateTime: `${previous} 23:59:59`, resolvedDate: previous };
}
