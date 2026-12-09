/**
 * A line read from the picture that is nowhere near the market is a misread, not a level.
 *
 * EURUSD H1, 9 Dec 2026: the picture was too small to read its price axis, which came back as 1.012 to 1.024
 * (the pair was at 1.0866). Two "drawn lines" were then read from that scale, 1.03 and 1.0265, and ended up in
 * the coach text ("the support around 1.03000 is a level to break below") and as "Level to watch 1.03000".
 *
 * A line further from the market's own price than the larger of 3% of the price and 40 average candle ranges
 * cannot be on the chart being reviewed (a few days of EURUSD H1 span about 1%), so it is set aside.
 */
export const FAR_LINE_SHARE = 0.03;
export const FAR_LINE_RANGES = 40;

export function farLineLimit(price, atr) {
  const p = Number(price);
  if (!(p > 0)) return null;
  const range = Number(atr);
  return Math.max(p * FAR_LINE_SHARE, Number.isFinite(range) && range > 0 ? range * FAR_LINE_RANGES : 0);
}

function linePrice(line) {
  const exact = Number(line?.displayedPrice);
  if (Number.isFinite(exact) && exact > 0) return exact;
  const approximate = Number(line?.approximatePrice);
  return Number.isFinite(approximate) && approximate > 0 ? approximate : null;
}

// A line with no price is kept: there is nothing to judge it by.
export function isFarFromMarket(line, marketPrice, atr) {
  const limit = farLineLimit(marketPrice, atr);
  const price = linePrice(line);
  if (limit === null || price === null) return false;
  return Math.abs(price - Number(marketPrice)) > limit;
}

export function dropImplausibleLines(visualReview, { marketPrice, atr } = {}) {
  if (!visualReview || !(Number(marketPrice) > 0)) return { visualReview, dropped: [] };
  const dropped = [];
  const keep = (lines) => {
    if (!Array.isArray(lines)) return lines;
    return lines.filter((line) => {
      if (!isFarFromMarket(line, marketPrice, atr)) return true;
      dropped.push(linePrice(line));
      return false;
    });
  };
  const result = {
    ...visualReview,
    visibleMarkedLevels: keep(visualReview.visibleMarkedLevels),
    visibleHorizontalLines: keep(visualReview.visibleHorizontalLines),
  };
  return { visualReview: dropped.length ? result : visualReview, dropped };
}
