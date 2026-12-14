// MetaTrader draws an order's entry, stop and target as lines with a ticket label ("#489524900 sl") and no price.
// Read by eye, such a line gets the nearest number printed on the chart (3011.PNG, 2026-12-14: stop read 0.70170 and
// target 0.70635, both axis numbers, and entry 0.70231, the current price; the lines sit at about 0.70160, 0.70622
// and 0.70244). Here each line's pixel row is found and turned into a price with the chart's own price scale.
import { decodePng8, priceAtCalibratedY, yAtCalibratedPrice } from "./chart-raster-reader.js";

const TICKET_LINE = /^\s*#(\d+)\s+(buy|sell|sl|tp)\b/i;
// The order lines' dash-dot pen: 9 pixels on, 6 off, 3 on, 6 off.
const DASH_DOT = [[8, 10], [5, 7], [2, 4], [5, 7]];
const MIN_REPEATS = 5;

const positive = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};

const colourAt = (image, x, y) => {
  const index = (y * image.width + x) * 4;
  return (image.pixels[index] << 16) | (image.pixels[index + 1] << 8) | image.pixels[index + 2];
};

function backgroundColour(image, right, bottom) {
  const counts = new Map();
  for (let y = 0; y < bottom; y += 5) {
    for (let x = 0; x < right; x += 5) {
      const colour = colourAt(image, x, y);
      counts.set(colour, (counts.get(colour) || 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

// How many times the dash-dot pattern of one colour appears along a row.
function dashDotRepeats(image, y, colour, right) {
  const runs = [];
  for (let x = 0; x < right; x += 1) {
    const on = colourAt(image, x, y) === colour;
    const last = runs[runs.length - 1];
    if (last && last.on === on) last.length += 1;
    else runs.push({ on, length: 1 });
  }
  let repeats = 0;
  for (let index = 0; index + DASH_DOT.length <= runs.length; index += 1) {
    if (!runs[index].on) continue;
    const matches = DASH_DOT.every(([low, high], step) => runs[index + step].length >= low && runs[index + step].length <= high);
    if (matches) repeats += 1;
  }
  return repeats;
}

// The rows of the plot that hold a dash-dot line, top first.
export function findDashDotRows(image, { right, bottom }) {
  const background = backgroundColour(image, right, bottom);
  const found = [];
  for (let y = 1; y < bottom - 1; y += 1) {
    const counts = new Map();
    for (let x = 0; x < right; x += 1) {
      const colour = colourAt(image, x, y);
      if (colour !== background) counts.set(colour, (counts.get(colour) || 0) + 1);
    }
    for (const [colour, count] of counts) {
      // Five repeats of the pattern alone need sixty pixels of the colour.
      if (count < MIN_REPEATS * 12) continue;
      if (dashDotRepeats(image, y, colour, right) < MIN_REPEATS) continue;
      const previous = found[found.length - 1];
      // A line drawn two pixels thick is one line.
      if (previous && previous.colour === colour && y - previous.last <= 1) {
        previous.last = y;
        previous.y = (previous.first + y) / 2;
      } else {
        found.push({ y, first: y, last: y, colour });
      }
      break;
    }
  }
  return found.map(({ y, colour }) => ({ y, colour }));
}

// A line right across the plot within two rows of where the scale puts the current price. This is the check that the
// scale was read correctly: one label out, or a line hidden or missed, and the price lands on empty background.
function currentPriceLineFound(image, expectedY, right, bottom) {
  const background = backgroundColour(image, right, bottom);
  for (let y = Math.max(0, Math.round(expectedY) - 2); y <= Math.min(bottom - 1, Math.round(expectedY) + 2); y += 1) {
    let count = 0;
    for (let x = 0; x < right; x += 1) if (colourAt(image, x, y) !== background) count += 1;
    if (count >= right * 0.9) return true;
  }
  return false;
}

// Highest first, as the lines read. Where two reads are the same number, the order a trade normally has.
function orderedByPrice(lines) {
  const sell = lines.some((line) => line.kind === "sell");
  const rank = (kind) => (kind === "sl" ? (sell ? 2 : 0) : kind === "tp" ? (sell ? 0 : 2) : 1);
  return [...lines].sort((a, b) => b.price - a.price || rank(b.kind) - rank(a.kind));
}

// The places a price of this size is quoted to: 0.70231 and 1.10290, 150.123, 3853.27.
const quoteDecimals = (price) => (price < 10 ? 5 : price < 1000 ? 3 : 2);

// orderLines: [{ ticket, kind, price }] as read. Returns the same lines with `price` measured, or why it could not.
export function measureOrderLines({ imageBase64, calibration, currentPrice, orderLines = [] } = {}) {
  const current = positive(currentPrice);
  if (!orderLines.length) return { ok: false, reason: "no order lines" };
  if (calibration?.source !== "price_axis_tick_marks" || current === null) return { ok: false, reason: "no price scale" };
  let image;
  try {
    image = decodePng8(Buffer.from(String(imageBase64 || ""), "base64"));
  } catch {
    image = null;
  }
  if (!image || image.width !== calibration.imageWidth || image.height !== calibration.imageHeight) {
    return { ok: false, reason: "image not readable" };
  }
  const frame = { right: calibration.plotRight, bottom: calibration.plotBottom };
  const expectedY = yAtCalibratedPrice(calibration, current);
  if (expectedY === null || !currentPriceLineFound(image, expectedY, frame.right, frame.bottom)) {
    return { ok: false, reason: "price scale not confirmed by the current-price line" };
  }
  const rows = findDashDotRows(image, frame);
  if (rows.length !== orderLines.length) {
    return { ok: false, reason: `${rows.length} dash-dot line(s) for ${orderLines.length} order line(s)` };
  }
  const anchors = calibration.anchors || [];
  const labelStep = anchors.length > 1 ? Math.abs(anchors[0].price - anchors[1].price) : 0;
  const decimals = quoteDecimals(current);
  const ordered = orderedByPrice(orderLines);
  const lines = ordered.map((line, index) => ({
    ...line,
    read: line.price,
    price: Number(priceAtCalibratedY(calibration, rows[index].y).toFixed(decimals)),
  }));
  // A read is at most one printed step from its line; further than that and the lines were paired wrongly.
  if (!(labelStep > 0) || lines.some((line) => Math.abs(line.price - line.read) > labelStep)) {
    return { ok: false, reason: "a measured line is too far from what was read" };
  }
  return { ok: true, lines };
}

// Adds `measuredPrice` to every copy of each order line in the review. The price that was read stays as it was, so
// nothing to do with the trader's drawn levels changes.
export function measureReviewOrderLines(visualReview, { imageBase64, calibration, currentPrice } = {}) {
  const keys = ["visibleMarkedLevels", "visibleHorizontalLines"];
  const idOf = (level) => {
    const match = String(level?.platformLabel || "").match(TICKET_LINE);
    return match ? { id: `${match[1]}:${match[2].toLowerCase()}`, ticket: match[1], kind: match[2].toLowerCase() } : null;
  };
  const unique = new Map();
  for (const key of keys) {
    for (const level of Array.isArray(visualReview?.[key]) ? visualReview[key] : []) {
      const found = idOf(level);
      const price = positive(level?.displayedPrice) ?? positive(level?.approximatePrice);
      if (found && price !== null && !unique.has(found.id)) unique.set(found.id, { ...found, price });
    }
  }
  if (!unique.size) return { visualReview, result: null };
  const result = measureOrderLines({ imageBase64, calibration, currentPrice, orderLines: [...unique.values()] });
  if (!result.ok) return { visualReview, result };
  const measured = new Map(result.lines.map((line) => [line.id, line.price]));
  const next = { ...visualReview };
  for (const key of keys) {
    if (!Array.isArray(next[key])) continue;
    next[key] = next[key].map((level) => {
      const found = idOf(level);
      return found && measured.has(found.id) ? { ...level, measuredPrice: measured.get(found.id) } : level;
    });
  }
  return { visualReview: next, result };
}
