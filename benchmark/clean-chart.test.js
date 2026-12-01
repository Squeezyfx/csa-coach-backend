import test from "node:test";
import assert from "node:assert/strict";
import { buildCleanChart, CLEAN_CHART_MAX_CANDLES } from "../clean-chart.js";

function candles(count, start = 1.12, step = 0.0004) {
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const base = start + Math.sin(i / 5) * step * 6;
    const day = String(19 + Math.floor(i / 24)).padStart(2, "0");
    const hour = String(i % 24).padStart(2, "0");
    rows.push({
      datetime: `2026-10-${day} ${hour}:00:00`,
      open: Number(base.toFixed(5)),
      high: Number((base + step).toFixed(5)),
      low: Number((base - step).toFixed(5)),
      close: Number((base + step / 3).toFixed(5)),
    });
  }
  return rows;
}

const marketReference = { timeframeCandles: candles(72) };

test("too few candles means no picture, with a reason", () => {
  const chart = buildCleanChart({ marketReference: { timeframeCandles: candles(4) } });
  assert.equal(chart.status, "unavailable");
  assert.ok(chart.reason);
  assert.deepEqual(chart.candles, []);
});

test("candles are compact rows, in time order, and capped", () => {
  const many = candles(CLEAN_CHART_MAX_CANDLES + 40);
  const chart = buildCleanChart({ marketReference: { timeframeCandles: [...many].reverse() } });
  assert.equal(chart.status, "ok");
  assert.equal(chart.candles.length, CLEAN_CHART_MAX_CANDLES);
  assert.equal(chart.candles[0].length, 5);
  assert.ok(chart.candles[0][0] < chart.candles[1][0]);
  assert.equal(chart.last, chart.candles[chart.candles.length - 1][4]);
  assert.equal(chart.decimals, 5);
});

test("entries and the level to watch are drawn with the review's own numbers", () => {
  const chart = buildCleanChart({
    marketReference,
    finalFeedback: {
      entry1: { authoritativeCenter: 1.1205 },
      entry2: { authoritativeCenter: 1.1185 },
      chartGeometry: { watch: [{ price: 1.1235, areaType: "support" }] },
    },
  });
  const byLabel = Object.fromEntries(chart.levels.map((l) => [l.label, l.price]));
  assert.equal(byLabel["Entry 1"], 1.1205);
  assert.equal(byLabel["Entry 2"], 1.1185);
  assert.equal(byLabel["Level to watch"], 1.1235);
});

test("a planned trade shows the trader's own lines and lighter suggested exits", () => {
  const chart = buildCleanChart({
    marketReference,
    finalFeedback: {
      entry1: { authoritativeCenter: 1.1205 },
      chartGeometry: {
        trade: {
          kind: "plan",
          side: "buy",
          entry: 1.1205,
          entryTyped: false,
          stop: 1.1185,
          stopTyped: 1.1190,
          targets: [1.1225, 1.1245],
          targetTyped: null,
        },
      },
    },
  });
  // Stop tags now carry their size, "Suggested stop (20 pips)"; the name is what this test is about.
  const styles = Object.fromEntries(chart.levels.map((l) => [l.label.replace(/ \([^)]*\)$/, ""), l.style]));
  assert.equal(styles["Your stop"], "stop");
  assert.equal(styles["Suggested stop"], "planStop");
  assert.equal(styles["TP1"], "planTarget");
  assert.equal(styles["Final TP"], "planTarget");
});

test("a placed trade shows entry, stop and take profit as the trader's own", () => {
  const chart = buildCleanChart({
    marketReference,
    finalFeedback: {
      chartGeometry: { trade: { kind: "placed", side: "sell", entry: 1.1215, stop: 1.1235, targets: [1.1175] } },
    },
  });
  const labels = chart.levels.map((l) => l.label);
  assert.ok(labels.includes("Your entry"));
  assert.ok(labels.some((label) => /^Your stop( \([^)]*\))?$/.test(label)));
  assert.ok(labels.includes("Your take profit"));
});

test("two labels at one price share a line", () => {
  const chart = buildCleanChart({
    marketReference,
    finalFeedback: {
      entry1: { authoritativeCenter: 1.1205 },
      chartGeometry: { watch: [{ price: 1.12051 }] },
    },
  });
  const entry = chart.levels.filter((l) => l.style === "entry");
  assert.equal(entry.length, 1);
  const watch = chart.levels.filter((l) => l.style === "watch");
  assert.equal(watch.length, 1);
});

test("a level far from the candles is listed under the picture instead of squashing them", () => {
  const chart = buildCleanChart({
    marketReference,
    finalFeedback: { entry1: { authoritativeCenter: 1.3 } },
  });
  assert.equal(chart.levels.length, 0);
  assert.equal(chart.offChart.length, 1);
  assert.equal(chart.offChart[0].price, 1.3);
});

test("the data-match status is carried so the page can warn about a lower-confidence review", () => {
  const weak = buildCleanChart({ marketReference, dataMatchStatus: "date_unverified" });
  assert.equal(weak.dataMatch, "date_unverified");
  const none = buildCleanChart({ marketReference });
  assert.equal(none.dataMatch, "");
});

// GBPUSD H1, Monday 23 Nov 2026 04:52 UTC: the analysis window held four candles (this morning's), so there was no picture
// even though the data was fine and there was no entry to draw anyway. The longer history up to the same cutoff is used then.
test("a short analysis window falls back to the longer same-interval history, so there is still a picture without an entry", () => {
  const chart = buildCleanChart({ marketReference: { timeframeCandles: candles(4), impulseCandles: candles(120) } });
  assert.notEqual(chart.status, "unavailable");
  assert.ok(chart.candles.length >= 100, `expected the longer history, got ${chart.candles.length}`);
});

test("a window with enough candles of its own is not replaced, and with no longer history it is still unavailable", () => {
  const own = buildCleanChart({ marketReference: { timeframeCandles: candles(72), impulseCandles: candles(120) } });
  assert.equal(own.candles.length, 72);
  const none = buildCleanChart({ marketReference: { timeframeCandles: candles(4), impulseCandles: [] } });
  assert.equal(none.status, "unavailable");
});

// XLMUSD H4, 2026-11-23: the tags read "(0.0028 pts)" on a 13-cent coin. A coin's stop size is a dollar amount, and two stops
// that share a price and a size show the size once.
test("a coin's stop tags show dollars, and two identical sizes are shown once", () => {
  const chart = buildCleanChart({
    marketReference: { timeframeCandles: candles(72, 1.305, 0.001) },
    instrument: "XLMUSD",
    finalFeedback: {
      entry1: { authoritativeCenter: 1.3 },
      chartGeometry: {
        trade: {
          kind: "plan",
          entry: 1.3,
          stop: 1.3028,
          backups: [{ order: 2, entry: 1.3, stop: 1.3028 }, { order: 3, entry: 1.31, stop: 1.3151 }],
          targets: [],
        },
      },
    },
  });
  const labels = chart.levels.map((level) => level.label);
  assert.ok(labels.includes("Stop 1 / Stop 2 ($0.0028)"), labels.join(" | "));
  assert.ok(labels.includes("Stop 3 ($0.0051)"), labels.join(" | "));
  assert.ok(!labels.some((label) => /pts|pips|points/.test(label)));
});

// XAUUSD H1, 1 Dec 2026: the gold feed sends flat candles while the market is shut, drawn as a long flat line.
// Friday 27 Nov 2026 12:00 UTC to Monday 30 Nov 12:00 UTC, every hour, written in the given offset from UTC.
function acrossWeekend(offsetHours = 0, stepHours = 1, from = "2026-11-27T12:00:00Z", to = "2026-11-30T12:00:00Z") {
  const rows = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += stepHours * 3600000) {
    const wall = new Date(t + offsetHours * 3600000).toISOString();
    rows.push({ datetime: `${wall.slice(0, 10)} ${wall.slice(11, 19)}`, open: 3650, high: 3655, low: 3645, close: 3651 });
  }
  return rows;
}
const picture = (rows, extra = {}) =>
  buildCleanChart({ marketReference: { timeframeCandles: rows, ...extra.reference }, instrument: "XAUUSD", timeframe: "H1", ...extra });
const times = (chart) => chart.candles.map((row) => row[0]);

test("the picture leaves out the candles of a closed weekend", () => {
  const shown = times(picture(acrossWeekend()));
  // last candle before the close and first one after the reopen
  assert.ok(shown.includes("2026-11-27 21:00"));
  assert.ok(shown.includes("2026-11-29 21:00"));
  for (const gone of ["2026-11-27 22:00", "2026-11-28 12:00", "2026-11-29 20:00"]) assert.ok(!shown.includes(gone), gone);
  assert.equal(shown.length, acrossWeekend().length - 47);
});

test("the weekend is judged in UTC, whatever timezone the data is written in", () => {
  const lagos = times(picture(acrossWeekend(1), { reference: { timezone: "Africa/Lagos" } }));
  assert.ok(lagos.includes("2026-11-27 22:00"));
  assert.ok(!lagos.includes("2026-11-27 23:00"));
  assert.equal(lagos.length, acrossWeekend().length - 47);
});

test("a candle that reaches into trading hours stays", () => {
  const shown = times(picture(acrossWeekend(0, 4, "2026-11-26T00:00:00Z", "2026-12-01T00:00:00Z"), { timeframe: "H4" }));
  // 20:00 Friday and 20:00 Sunday each include an hour of trading
  assert.ok(shown.includes("2026-11-27 20:00"));
  assert.ok(shown.includes("2026-11-29 20:00"));
  assert.ok(!shown.includes("2026-11-28 00:00"));
});

test("a daily picture has no Saturday or Sunday candle", () => {
  const rows = [];
  for (let day = 10; day <= 30; day += 1) rows.push({ datetime: `2026-11-${day}`, open: 3650, high: 3660, low: 3640, close: 3652 });
  const shown = times(picture(rows, { timeframe: "D1" }));
  assert.ok(!shown.includes("2026-11-28") && !shown.includes("2026-11-29"));
  assert.ok(shown.includes("2026-11-27") && shown.includes("2026-11-30"));
});

test("crypto keeps its weekend, and the switch brings it back for everything else", () => {
  const rows = acrossWeekend();
  assert.equal(picture(rows, { instrument: "BTCUSD" }).candles.length, rows.length);
  process.env.CLEAN_CHART_HIDE_WEEKEND = "off";
  try {
    assert.equal(picture(rows).candles.length, rows.length);
  } finally {
    delete process.env.CLEAN_CHART_HIDE_WEEKEND;
  }
});
