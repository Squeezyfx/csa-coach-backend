import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dropImpossibleHeader } from "../candle-alignment.js";
import { assessChartDataMatch } from "../market-data-matching.js";

// GBPUSD H1, 10 Dec 2026: the reader's low (1.30397) sat above its close (1.30395).
const misread = {
  latestVisibleDate: "2026-12-10", latestVisibleDateEvidence: "explicit_final_candle_timestamp", dateConfidence: "high",
  latestVisibleTime: "01:00", latestVisibleTimeConfidence: "high",
  latestVisiblePrice: 1.30395, latestVisibleClose: 1.30395, latestVisiblePriceConfidence: "high",
  latestVisibleOpen: 1.3043, latestVisibleHigh: 1.30495, latestVisibleLow: 1.30397,
};
const live = { datetime: "2026-12-10 01:00:00", open: 1.3043, high: 1.30454, low: 1.30357, close: 1.30394 };
const match = (detection, candle = live) => assessChartDataMatch({
  candles: [candle], alignmentCandle: candle, detection, cutoff: "2026-12-10 01:28:59",
  timeframe: "H1", symbol: "GBP/USD", source: "OANDA", tolerance: 0.0002,
});

test("the misread header is what made the live review a mismatch", () => {
  assert.equal(match(misread).status, "mismatch");
});
test("with the impossible values blanked, the close alone matches market data", () => {
  const { detection, dropped } = dropImpossibleHeader(misread);
  assert.deepEqual(dropped, { open: 1.3043, high: 1.30495, low: 1.30397, close: 1.30395 });
  assert.equal(detection.latestVisibleOpen, null);
  assert.equal(detection.latestVisibleHigh, null);
  assert.equal(detection.latestVisibleLow, null);
  assert.equal(detection.latestVisiblePrice, 1.30395);
  assert.equal(match(detection).status, "matched_reference");
});
test("a chart whose price is really different is still not matched", () => {
  const other = dropImpossibleHeader({ ...misread, latestVisiblePrice: 1.2511, latestVisibleClose: 1.2511 }).detection;
  assert.notEqual(match(other).status, "matched_reference");
});
test("a possible header is left exactly as read", () => {
  for (const detection of [
    { ...misread, latestVisibleHigh: 1.30454, latestVisibleLow: 1.30357 },
    { latestVisibleOpen: 1.1, latestVisibleHigh: 1.1, latestVisibleLow: 1.1, latestVisiblePrice: 1.1 },
    { latestVisiblePrice: 1.30395, latestVisibleOpen: null, latestVisibleHigh: null, latestVisibleLow: null },
    {},
  ]) {
    const result = dropImpossibleHeader(detection);
    assert.equal(result.dropped, null);
    assert.equal(result.detection, detection);
  }
});
test("a high below the close is caught too", () => {
  assert.ok(dropImpossibleHeader({ ...misread, latestVisibleHigh: 1.3039, latestVisibleLow: 1.30357 }).dropped);
});
test("the server blanks the header before it is compared with market data", () => {
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const at = server.indexOf("dropImpossibleHeader(chartDetection)");
  assert.ok(at > 0);
  assert.ok(at < server.indexOf("chartDataMatch = assessChartDataMatch({"));
});
