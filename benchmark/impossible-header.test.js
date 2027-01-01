import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dropImpossibleHeader, replaceMisreadClose, replaceFarHeaderRead } from "../candle-alignment.js";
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
// The staging re-run of the same screenshot read the close and the price label as 1.30795 (really 1.30395).
const wrongClose = {
  ...misread, latestVisiblePrice: 1.30795, latestVisibleClose: 1.30795,
  latestVisibleHigh: 1.30455, latestVisibleLow: 1.30357,
};
const fix = (read, options = {}) => replaceMisreadClose({
  detection: dropImpossibleHeader(read).detection, alignmentCandle: live, candles: [live], tolerance: 0.00027, ...options,
});

test("a misread close is replaced by the market price when open, high and low match", () => {
  const detection = fix(wrongClose);
  assert.equal(detection.latestVisiblePrice, 1.30394);
  assert.equal(detection.latestVisibleClose, 1.30394);
  assert.equal(detection.latestVisibleHigh, 1.30455);
  assert.equal(detection.latestVisibleLow, 1.30357);
  assert.deepEqual(detection.misreadCloseReplaced, { read: 1.30795, used: 1.30394, candle: live.datetime });
  // The same result as a correct read of this chart (its last candle is still forming).
  const correct = { ...wrongClose, latestVisiblePrice: 1.30395, latestVisibleClose: 1.30395 };
  assert.equal(match(detection).status, match(correct).status);
  assert.equal(match(detection).status, "partial_reference");
});
test("it works from the candle list when there is no separate live candle", () => {
  const older = { datetime: "2026-12-10 00:00:00", open: 1.305, high: 1.3051, low: 1.304, close: 1.3043 };
  assert.equal(fix(wrongClose, { alignmentCandle: null, candles: [live, older] }).latestVisiblePrice, 1.30394);
});
test("the close is left alone when the market candle does not match the header", () => {
  assert.equal(fix(wrongClose, { alignmentCandle: { ...live, high: 1.3079 }, candles: [] }), null);
  assert.equal(fix(wrongClose, { alignmentCandle: null, candles: [] }), null);
});
test("when the low was the misread value, the close is left alone", () => {
  assert.equal(fix(misread), null);
});
test("a header that was never impossible is not touched", () => {
  assert.equal(fix({ ...wrongClose, latestVisiblePrice: 1.30395, latestVisibleClose: 1.30395 }), null);
});

test("the server blanks the header before it is compared with market data", () => {
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const at = server.indexOf("dropImpossibleHeader(chartDetection)");
  assert.ok(at > 0);
  assert.ok(at < server.indexOf("chartDataMatch = assessChartDataMatch({"));
  const replaced = server.indexOf("replaceMisreadClose({", at);
  assert.ok(replaced > at && replaced < server.indexOf("chartDataMatch = assessChartDataMatch({"));
  assert.match(server, /process\.env\.MISREAD_CLOSE/);
});

// GBPUSD H1, 1 Jan 2027: 1.2691 read for 1.26669, with open, high and low that do not contradict it.
const far = { latestVisibleClose: 1.2691, latestVisiblePrice: 1.2691, latestVisiblePriceConfidence: "high" };
const again = { open: 1.26674, high: 1.26692, low: 1.26656, close: 1.26669 };

test("a second read that agrees with market data replaces a far price", () => {
  const out = replaceFarHeaderRead({ detection: far, header: again, providerClose: 1.26628, tolerance: 0.0018 });
  assert.equal(out.latestVisibleClose, 1.26669);
  assert.equal(out.latestVisiblePrice, 1.26669);
  assert.equal(out.latestVisibleHigh, 1.26692);
  assert.deepEqual(out.farHeaderReplaced, { read: 1.2691, used: 1.26669, market: 1.26628 });
  assert.equal(far.latestVisibleClose, 1.2691);
});

test("the first read stays when the second is no better, inconsistent or missing", () => {
  const args = { detection: far, providerClose: 1.26628, tolerance: 0.0018 };
  assert.equal(replaceFarHeaderRead({ ...args, header: { ...again, high: 1.2695, close: 1.2691 } }), null);
  assert.equal(replaceFarHeaderRead({ ...args, header: { ...again, high: 1.2665 } }), null);
  assert.equal(replaceFarHeaderRead({ ...args, header: null }), null);
  assert.equal(replaceFarHeaderRead({ ...args, header: again, detection: { latestVisibleClose: 1.2665 } }), null);
});

test("the server takes the second read only for a far price with no price line or older candle behind it", () => {
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  assert.match(server, /headerFarFromProvider && !headerOnPriceLine && !hoveredCandle[\s\S]{0,900}SECOND_PRICE_READ[\s\S]{0,300}replaceFarHeaderRead\(/);
});
