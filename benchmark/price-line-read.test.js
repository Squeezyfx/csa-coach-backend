import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lineReadsNearPrice, withoutPriceLineReads, requireLineEvidenceForMarked } from "../marked-lines.js";

// GBPUSD H1, 1 Jan 2027: price read as 1.26609, TradingView's price line at 1.26669 read as a drawn line.
const review = { chartMarkingStatus: "marked", visibleMarkedLevels: [{ displayedPrice: 1.26669 }] };

test("a line beside the read price asks for a second read", () => {
  assert.equal(lineReadsNearPrice(review, { lastPrices: [1.26609], marketPrice: 1.26628 }), true);
  // Also when the price was read further out: the market price still finds it.
  assert.equal(lineReadsNearPrice(review, { lastPrices: [1.2681], marketPrice: 1.26628 }), true);
  const listed = { chartNativeEntryFallback: { candidates: [{ price: 1.26669, exactVisiblePrice: true, structuralEvidence: "horizontal line" }] } };
  assert.equal(lineReadsNearPrice(listed, { lastPrices: [1.26609], marketPrice: 1.26628 }), true);
});

test("no second read for a line on the read price or far from it", () => {
  assert.equal(lineReadsNearPrice(review, { lastPrices: [1.26669], marketPrice: 1.26628 }), false);
  assert.equal(lineReadsNearPrice({ visibleMarkedLevels: [{ displayedPrice: 1.27256 }] }, { lastPrices: [1.26669], marketPrice: 1.26628 }), false);
  assert.equal(lineReadsNearPrice({}, { lastPrices: [1.26669], marketPrice: 1.26628 }), false);
});

test("the price line is removed and a real line nearby stays", () => {
  const out = withoutPriceLineReads(review, 1.26669);
  assert.deepEqual(out.visibleMarkedLevels, []);
  assert.equal(out.priceLineReadsRemoved, 1);
  assert.equal(requireLineEvidenceForMarked(out, { lastPrice: 1.26609 }).chartMarkingStatus, "unclear");
  const both = withoutPriceLineReads({ visibleHorizontalLines: [{ displayedPrice: 1.26669 }, { displayedPrice: 1.26750 }] }, 1.26669);
  assert.deepEqual(both.visibleHorizontalLines, [{ displayedPrice: 1.26750 }]);
  assert.equal(withoutPriceLineReads(review, null), review);
  assert.equal(withoutPriceLineReads(review, 1.2700), review);
});

test("the server removes it before lines are matched or counted", () => {
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  assert.match(server, /lineReadsNearPrice\([\s\S]{0,700}withoutPriceLineReads\([\s\S]{0,2500}matchLinesToCompletedExtremes\(/);
});
