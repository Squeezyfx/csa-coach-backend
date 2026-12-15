import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { readMt4PriceAxisCalibration } from "../chart-raster-reader.js";
import { measureOrderLines, measureReviewOrderLines } from "../order-line-reader.js";

// A small MetaTrader-like picture: light background, the price axis at x=520 with a tick every 50 rows from 45
// (1.10500 at the top, 0.00100 a tick), the current price as a solid line and the order as dash-dot lines.
const WIDTH = 600;
const HEIGHT = 340;
const GREY = [192, 192, 192];
const BLACK = [0, 0, 0];
const PRICE_LINE = [128, 128, 128];
const GREEN = [0, 128, 0];
const RED = [255, 69, 0];
const TICKS = [1.105, 1.104, 1.103, 1.102, 1.101, 1.1];
const priceAt = (y) => 1.105 - ((y - 45) / 50) * 0.001;

function chart({ currentY = 150, dashDot = [[70, RED], [134, GREEN], [182, RED]], dashed = [] } = {}) {
  const rows = [];
  for (let y = 0; y < HEIGHT; y += 1) rows.push(Array.from({ length: WIDTH }, () => GREY));
  for (let y = 0; y < 320; y += 1) rows[y][520] = BLACK;
  for (let x = 0; x <= 520; x += 1) rows[320][x] = BLACK;
  for (let y = 45; y < 320; y += 50) { rows[y][521] = BLACK; rows[y][522] = BLACK; }
  const draw = (y, colour, pattern) => {
    const period = pattern.reduce((sum, run) => sum + run, 0);
    for (let x = 0; x < 520; x += 1) {
      let offset = x % period;
      let index = 0;
      while (offset >= pattern[index]) { offset -= pattern[index]; index += 1; }
      if (index % 2 === 0) rows[y][x] = colour;
    }
  };
  if (currentY !== null) draw(currentY, PRICE_LINE, [520]);
  for (const [y, colour] of dashDot) draw(y, colour, [9, 6, 3, 6]);
  for (const [y, colour] of dashed) draw(y, colour, [9, 6]);

  const raw = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT);
  rows.forEach((row, y) => row.forEach((rgb, x) => rgb.forEach((value, channel) => {
    raw[y * (WIDTH * 3 + 1) + 1 + x * 3 + channel] = value;
  })));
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

// The reads as the line reader gives them: the nearest number printed on the chart.
const reads = [
  { ticket: "1", kind: "tp", price: 1.104 },
  { ticket: "1", kind: "buy", price: 1.1029 },
  { ticket: "1", kind: "sl", price: 1.102 },
];
const measure = (picture, orderLines = reads, currentPrice = priceAt(150)) => measureOrderLines({
  imageBase64: picture,
  calibration: readMt4PriceAxisCalibration({ imageBase64: picture, priceAxisTicks: TICKS }),
  currentPrice: Number(currentPrice.toFixed(5)),
  orderLines,
});

test("each order line's price comes from where the line sits on the chart", () => {
  const result = measure(chart());
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.lines.map((line) => [line.kind, line.price]), [["tp", 1.1045], ["buy", 1.10322], ["sl", 1.10226]]);
});

test("a line the trader drew with another pattern is not taken for an order line", () => {
  const result = measure(chart({ dashed: [[100, RED]] }));
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.lines.length, 3);
});

test("nothing is measured when the lines or the price scale do not add up", () => {
  assert.equal(measure(chart({ dashDot: [[70, RED], [134, GREEN]] })).ok, false);
  assert.equal(measure(chart({ currentY: null })).ok, false);
  assert.equal(measure(chart(), reads, priceAt(250)).ok, false);
  assert.equal(measureOrderLines({ imageBase64: chart(), calibration: null, currentPrice: 1.103, orderLines: reads }).ok, false);
});

test("the measured price is added beside the read price, on order lines only", () => {
  const picture = chart();
  const review = {
    visibleMarkedLevels: [
      { displayedPrice: 1.104, platformLabel: "#1 tp" },
      { displayedPrice: 1.1029, platformLabel: "#1 buy 0.01" },
      { displayedPrice: 1.102, platformLabel: "#1 sl" },
      { displayedPrice: 1.101, platformLabel: "1.10100" },
    ],
  };
  const { visualReview } = measureReviewOrderLines(review, {
    imageBase64: picture,
    calibration: readMt4PriceAxisCalibration({ imageBase64: picture, priceAxisTicks: TICKS }),
    currentPrice: Number(priceAt(150).toFixed(5)),
  });
  assert.deepEqual(visualReview.visibleMarkedLevels.map((level) => level.measuredPrice), [1.1045, 1.10322, 1.10226, undefined]);
  assert.deepEqual(visualReview.visibleMarkedLevels.map((level) => level.displayedPrice), [1.104, 1.1029, 1.102, 1.101]);
});

test("the server measures after the line list is rebuilt and before the trade is read from it", () => {
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const measureAt = server.indexOf("const measurement = measureReviewOrderLines(visualReview");
  assert.ok(measureAt > server.indexOf("visualReview = sanitizeVisualReviewMarketPrices({"));
  assert.ok(measureAt > server.indexOf("visualReview = enrichVisualReviewForFinalFeedback({"));
  assert.ok(measureAt < server.indexOf("const finalTicketOrder = detectTicketOrderMarkup(["));
});
