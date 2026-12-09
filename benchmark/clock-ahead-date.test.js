import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dateBeforeFutureClock, staleClockCutoff, chartDateIsInFuture, liveClockDate } from "../chart-timezone.js";

const at = (iso) => Date.parse(iso);
// EURUSD H1, run 2026-12-03 03:50:57 UTC on a screenshot that ended Wed 2 Dec 23:53:04, read as the 3rd from the axis.
const eurusd = (extra = {}) => ({
  latestVisibleDate: "2026-12-03",
  latestVisibleDateEvidence: "inferred_axis",
  dateConfidence: "medium",
  chartClock: "23:53:04",
  latestVisibleTime: null,
  ...extra,
});
const NOW = at("2026-12-03T03:50:57Z");
const run = (extra = {}, args = {}) =>
  dateBeforeFutureClock({ chartDetection: eurusd(extra), chartTimezone: "UTC", nowMs: NOW, deviceOffsetMinutes: 60, ...args });

test("a clock that has not happened yet on the date read moves the date back a day", () => {
  assert.deepEqual(run(), { date: "2026-12-02", readDate: "2026-12-03", clock: "23:53:04" });
});

test("the other date rules do not catch this case", () => {
  assert.equal(chartDateIsInFuture({ chartDetection: eurusd(), chartTimezone: "UTC", nowMs: NOW }), false);
  assert.equal(liveClockDate({ chartDetection: eurusd(), chartTimezone: "UTC", nowMs: NOW }), null);
});

test("with the corrected date the data is cut at the chart clock", () => {
  const cutoff = { mode: "final_visible", source: "chart-final-visible-day-fallback", resolvedDate: "2026-12-02" };
  const result = staleClockCutoff({ chartCutoff: cutoff, chartDetection: eurusd({ latestVisibleDate: "2026-12-02" }), chartTimezone: "UTC", nowMs: NOW, staleMinutes: -10 });
  assert.equal(result.endDateTime, "2026-12-02 23:53:59");
});

test("a typed today that replaced a future reading is moved back too", () => {
  assert.equal(run({ latestVisibleDateEvidence: "typed_date_after_future_rejection" }).date, "2026-12-02");
});

test("a clock that has already passed is left alone", () => {
  assert.equal(run({ chartClock: "03:15:00" }), null);
  assert.equal(run({ latestVisibleDate: "2026-12-02" }), null);
  // a few minutes ahead of the server is still a fresh screenshot
  assert.equal(run({ chartClock: "03:55:00" }), null);
});

test("needs the printed clock with seconds and a timezone, and never replaces an explicit date", () => {
  assert.equal(run({ chartClock: "23:00" }), null);
  assert.equal(run({ chartClock: null, latestVisibleTime: "23:53", latestVisibleTimeConfidence: "high" }), null);
  assert.equal(run({}, { chartTimezone: null }), null);
  assert.equal(run({ latestVisibleDateEvidence: "explicit_final_candle_timestamp" }), null);
});

test("a misread timezone: if the clock fits the device's own timezone, nothing moves", () => {
  // chart really UTC+3 (clock 06:50), read as UTC, run at 03:50 UTC from a UTC+3 device
  assert.equal(run({ chartClock: "06:50:30" }, { deviceOffsetMinutes: 180 }), null);
});

test("a date more than a day out is not this rule's case", () => {
  assert.equal(run({ latestVisibleDate: "2026-12-05" }), null);
});

test("Sunday is used only once the market has reopened, except for coins", () => {
  const monday = at("2026-12-07T03:50:00Z");
  const base = { latestVisibleDate: "2026-12-07" };
  assert.equal(run(base, { nowMs: monday }).date, "2026-12-06");
  assert.equal(run({ ...base, chartClock: "14:00:00" }, { nowMs: monday }), null);
  assert.equal(run({ ...base, chartClock: "14:00:00" }, { nowMs: monday, tradesOnWeekends: true }).date, "2026-12-06");
});

test("server wiring: Final visible mode only, after the live clock rules, before the date decision, with an off switch", () => {
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const live = server.indexOf("const clockDate = liveClockDate(");
  const earlier = server.indexOf("const earlier = dateBeforeFutureClock(");
  const fallback = server.indexOf("// FINAL VISIBLE date fallback.");
  assert.ok(live > 0 && earlier > live && fallback > earlier);
  assert.match(server, /process\.env\.DATE_BEFORE_FUTURE_CLOCK \|\| "on"\)\.toLowerCase\(\) !== "off" && normalizedRequestedCutoffMode === "final_visible"/);
});
