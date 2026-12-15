import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { priceLineAt } from "../chart-raster-reader.js";
import { findEarlierHeaderCandidates, headerClearlyElsewhere } from "../chart-endpoint-guard.js";

// A light picture with a plot 520 wide and 320 high, and one line drawn across row `lineY` with the given runs.
const WIDTH = 600;
const HEIGHT = 340;
function chart(lineY, pattern = [520]) {
  const raw = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT);
  const period = pattern.reduce((sum, run) => sum + run, 0);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      let offset = x % period;
      let index = 0;
      while (offset >= pattern[index]) { offset -= pattern[index]; index += 1; }
      const value = y === lineY && x < 520 && index % 2 === 0 ? 128 : 192;
      for (let channel = 0; channel < 3; channel += 1) raw[y * (WIDTH * 3 + 1) + 1 + x * 3 + channel] = value;
    }
  }
  const chunk = (type, data) => {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4);
    data.forEach((value, index) => { out[8 + index] = value; });
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
}

// 1.10500 at row 45, 0.00100 every 50 rows, so 1.10290 is on row 150.
const scale = {
  source: "price_axis_tick_marks", plotRight: 520, plotBottom: 320, imageWidth: WIDTH, imageHeight: HEIGHT,
  firstY: 45, lastY: 295, firstPrice: 1.105, lastPrice: 1.1,
};

test("a price on the chart's solid price line is recognised", () => {
  assert.equal(priceLineAt({ imageBase64: chart(150), calibration: scale, price: 1.1029 }), true);
});

test("a price away from the line, or on a dotted or dash-dot line, is not", () => {
  assert.equal(priceLineAt({ imageBase64: chart(150), calibration: scale, price: 1.1035 }), false);
  assert.equal(priceLineAt({ imageBase64: chart(150, [2, 2]), calibration: scale, price: 1.1029 }), false);
  assert.equal(priceLineAt({ imageBase64: chart(150, [9, 6, 3, 6]), calibration: scale, price: 1.1029 }), false);
});

test("without a tick-mark price scale nothing is claimed", () => {
  const image = chart(150);
  assert.equal(priceLineAt({ imageBase64: image, calibration: null, price: 1.1029 }), false);
  assert.equal(priceLineAt({ imageBase64: image, calibration: { ...scale, source: "interpolated_price_axis_labels" }, price: 1.1029 }), false);
  assert.equal(priceLineAt({ imageBase64: image, calibration: { ...scale, imageWidth: 900 }, price: 1.1029 }), false);
  assert.equal(priceLineAt({ imageBase64: "not a picture", calibration: scale, price: 1.1029 }), false);
});

test("the header candle is looked for in the hours before an end time read too late", () => {
  const header = { open: 0.82862, high: 0.82961, low: 0.82829, close: 0.82855 };
  const candle = (datetime) => ({ datetime, open: 0.82861, high: 0.8299, low: 0.828, close: 0.827 });
  const found = findEarlierHeaderCandidates({
    candles: [candle("2026-10-28 09:00:00"), candle("2026-10-29 14:00:00"), candle("2026-10-29 16:00:00")],
    header,
    until: "2026-10-29 15:00:59",
    tolerance: 0.00017,
  });
  assert.deepEqual(found.map((c) => c.datetime), ["2026-10-29 14:00:00"]);
  assert.deepEqual(findEarlierHeaderCandidates({ candles: [candle("2026-10-29 14:00:00")], header, until: "", tolerance: 0.00017 }), []);
});

test("a header on the price line is never replaced as a hovered candle", () => {
  const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  assert.match(source, /const hoveredCandle = headerFarFromProvider && !headerOnPriceLine\s*\?/);
  assert.ok(source.indexOf("const headerOnPriceLine =") < source.indexOf("const lookEarlier = headerOnPriceLine"));
});

test("only a clear gap sends the review looking back for an earlier candle", () => {
  assert.equal(headerClearlyElsewhere(0.82855, 0.82658), true); // 3010
  assert.equal(headerClearlyElsewhere(0.80608, 0.80539), false); // 2912, ordinary broker difference
  assert.equal(headerClearlyElsewhere(1.62539, 1.6245), false); // 2918
  assert.equal(headerClearlyElsewhere(0.857, 0.85719), false); // 2915
  assert.equal(headerClearlyElsewhere(0.857, null), false);
});
