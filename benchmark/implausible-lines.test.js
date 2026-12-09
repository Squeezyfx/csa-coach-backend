import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dropImplausibleLines, farLineLimit, isFarFromMarket } from "../implausible-lines.js";

const server = readFileSync(new URL("../server.js", import.meta.url), "utf8").replace(/\r/g, "");

// EURUSD H1, 9 Dec 2026 05:36 UTC: market 1.08655, average range 0.00084, lines read from an unreadable axis.
const MARKET = 1.08655;
const ATR = 0.00084;

test("the lines read from the unreadable axis are dropped", () => {
  const review = {
    visibleMarkedLevels: [
      { displayedPrice: 1.03, extractionSource: "independent_horizontal_line_reader_exact" },
      { displayedPrice: 1.0265, extractionSource: "independent_horizontal_line_reader_exact" },
    ],
    visibleHorizontalLines: [{ displayedPrice: 1.03 }],
  };
  const { visualReview, dropped } = dropImplausibleLines(review, { marketPrice: MARKET, atr: ATR });
  assert.deepEqual(dropped, [1.03, 1.0265, 1.03]);
  assert.equal(visualReview.visibleMarkedLevels.length, 0);
  assert.equal(visualReview.visibleHorizontalLines.length, 0);
});

test("a line near the market, a line a few pips from the stop area and the previous week's levels stay", () => {
  const review = {
    visibleMarkedLevels: [
      { displayedPrice: 1.08355 },
      { displayedPrice: 1.0842 },
      { displayedPrice: 1.07888 },
      { displayedPrice: null, approximatePrice: 1.0877 },
      { displayedPrice: null, approximatePrice: null },
    ],
  };
  const { visualReview, dropped } = dropImplausibleLines(review, { marketPrice: MARKET, atr: ATR });
  assert.deepEqual(dropped, []);
  assert.equal(visualReview, review);
});

test("an approximate price is judged too", () => {
  assert.equal(isFarFromMarket({ approximatePrice: 1.03 }, MARKET, ATR), true);
});

test("the limit is the larger of 3% of price and 40 average ranges", () => {
  assert.ok(Math.abs(farLineLimit(1.08655, 0.00084) - 0.0336) < 1e-9);
  assert.ok(Math.abs(farLineLimit(1.08655, 0.0001) - 1.08655 * 0.03) < 1e-9);
  // bitcoin on H4: a line 10% away is on the chart
  assert.equal(isFarFromMarket({ displayedPrice: 90000 }, 100000, 1200), false);
  assert.equal(isFarFromMarket({ displayedPrice: 40000 }, 100000, 1200), true);
});

test("without a market price nothing is dropped", () => {
  const review = { visibleMarkedLevels: [{ displayedPrice: 1.03 }] };
  assert.equal(dropImplausibleLines(review, { marketPrice: null, atr: ATR }).visualReview, review);
  assert.equal(dropImplausibleLines(null, { marketPrice: MARKET }).visualReview, null);
});

test("server wiring: runs right after the line reader is merged, with an off switch", () => {
  assert.match(server, /import \{ dropImplausibleLines \} from "\.\/implausible-lines\.js";/);
  assert.match(server, /process\.env\.IMPLAUSIBLE_LINES \|\| "on"/);
  const merge = server.indexOf("mergeDedicatedFrameworkPriceMapIntoVisualReview({\n        visualReview,\n        priceMap: dedicatedFrameworkPriceMap");
  const drop = server.indexOf("dropImplausibleLines(visualReview");
  assert.ok(merge > 0 && drop > merge && drop - merge < 2000);
});
