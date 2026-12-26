import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { markIntradayOrder, resolveFrameworkBias, resolveDeepRetracementDirectionOverride, standingFirstMoveLevel } from '../framework-calendar.js';
import { evaluateFrameworkCandidate, selectFrameworkEntries } from '../shared-analysis-engine.js';
import * as policy from '../csa-entry-policy.js';
import * as markedLines from '../marked-lines.js';
import { auditPeriodInventory, isUnverifiedPeriodCandidate, normalizePeriodDateForCompare } from '../period-accuracy.js';
import { isSyntheticInstrument } from '../oanda-data.js';
import { chooseLegFrame } from '../leg-frame.js';

const day = (date, high, low, extra = {}) => ({ date, key: date, high, low, ...extra });
const bar = (datetime, high, low, close) => ({ datetime, high, low, close });

// USDCHF H1, 23 Dec 2026: Monday's high down to Tuesday's low, then Wednesday back to Tuesday's high.
const week = [
  day('2026-12-21', 0.86943, 0.86481),
  day('2026-12-22', 0.86733, 0.86256),
  day('2026-12-23', 0.86741, 0.86419),
];
const bars = [
  bar('2026-12-21 03:00:00', 0.86943, 0.86800, 0.86820), bar('2026-12-21 18:00:00', 0.86700, 0.86481, 0.86520),
  bar('2026-12-22 03:00:00', 0.86733, 0.86600, 0.86620), bar('2026-12-22 18:00:00', 0.86400, 0.86256, 0.86290),
  bar('2026-12-23 04:00:00', 0.86620, 0.86419, 0.86603), bar('2026-12-23 14:00:00', 0.86741, 0.86600, 0.86650),
  bar('2026-12-23 23:00:00', 0.86600, 0.86520, 0.86547),
];
const marked = (rows = week, candles = bars) => markIntradayOrder({ timeframe: 'H1', periodInventory: rows, candles });
const input = (rows, candles, currentPrice = 0.86547) => ({ periods: marked(rows, candles), currentPrice });

test("the candles say whether a day's high was broken: two closes in a row", () => {
  const [, tuesday] = marked();
  assert.equal(tuesday.highBroken, false); // Wednesday's wick above it closed back under
  assert.equal(tuesday.extremeOrder, 'high_first');
  assert.equal(marked(week, bars.map(({ close, ...rest }) => rest))[1].highBroken, null);
});

test("USDCHF: Tuesday's high has not failed, so the week stays bearish", () => {
  assert.equal(resolveDeepRetracementDirectionOverride(input()), null);
  assert.deepEqual(standingFirstMoveLevel(input()), { direction: 'bearish', prices: [0.86733] });
  assert.equal(resolveFrameworkBias({ periodInventory: marked(), periodOpen: 0.86831, periodClose: 0.86547 }).direction, 'bearish');
});

test('two closes above it and the first move is neglected', () => {
  const broken = [...bars.slice(0, 5), bar('2026-12-23 14:00:00', 0.86741, 0.86600, 0.86738),
    bar('2026-12-23 15:00:00', 0.86740, 0.86700, 0.86736), bars[6]];
  assert.equal(resolveDeepRetracementDirectionOverride(input(week, broken)).direction, 'bullish');
  assert.equal(standingFirstMoveLevel(input(week, broken)), null);
});

test('a high made after the low of the turn day is part of the bounce, not a level of the fall', () => {
  const lowFirst = bars.map((c) => c.datetime === '2026-12-22 03:00:00' ? bar(c.datetime, 0.86400, 0.86256, 0.86290)
    : c.datetime === '2026-12-22 18:00:00' ? bar(c.datetime, 0.86733, 0.86400, 0.86620) : c);
  assert.equal(resolveDeepRetracementDirectionOverride(input(week, lowFirst)).direction, 'bullish');
});

test('the bullish case is the mirror image', () => {
  const flip = (value) => Number((1.732 - value).toFixed(5));
  const rows = week.map((r) => ({ ...r, high: flip(r.low), low: flip(r.high) }));
  const candles = bars.map((c) => bar(c.datetime, flip(c.low), flip(c.high), flip(c.close)));
  assert.equal(resolveDeepRetracementDirectionOverride(input(rows, candles, flip(0.86547))), null);
  assert.deepEqual(standingFirstMoveLevel(input(rows, candles, flip(0.86547))), { direction: 'bullish', prices: [flip(0.86733)] });
});

test('the switch turns it off', () => {
  const before = globalThis.process;
  globalThis.process = { env: { STANDING_LEVEL: 'off' } };
  try { assert.equal(resolveDeepRetracementDirectionOverride(input()).direction, 'bullish'); }
  finally { globalThis.process = before; }
});

const select = (heldLevel) => {
  const server = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const context = vm.createContext({ auditPeriodInventory, isSyntheticInstrument, ...policy, ...markedLines, DRAWN_LINE_SUPERSEDES_FRACTION: 0.0005, evaluateFrameworkCandidate, selectFrameworkEntries, isUnverifiedPeriodCandidate,
    chooseLegFrame, normalizePeriodDateForCompare, process: { env: {} }, zoneFailureClosesSetting: () => 2,
    asPositiveNumber: (value) => Number(value) > 0 ? Number(value) : null,
    getCleanBreakTolerance: () => 0.0002, getApprovedPriceTolerance: () => 0.0003,
    getSupportedCsaTimeframeProfile: () => ({}),
    formatPrice: (value) => Number(value).toFixed(5), safeUserText: (value) => String(value || ''),
    compareHighWithTolerance: (value, prior) => ({ cleanBreak: value > prior }),
    compareLowWithTolerance: (value, prior) => ({ cleanBreak: value < prior }),
    CSA_SELECTOR_VERSION: 'test', CSA_BUILD_ID: 'test', console: { log() {} },
  });
  for (const name of ['buildCsaAreas', 'buildPeriodInventoryStructuralCandidates', 'rankChartNativeFallbackAreas']) {
    const start = server.indexOf(`function ${name}(`);
    vm.runInContext(server.slice(start, server.indexOf('\n}\n', start) + 2), context);
  }
  const labels = ['Monday', 'Tuesday', 'Wednesday'];
  return context.rankChartNativeFallbackAreas({
    timeframe: 'H1', symbol: 'USDCHF', direction: 'bearish', currentPrice: 0.86547, heldLevel,
    visualReview: { chartNativeEntryFallback: {
      usable: true, direction: 'bearish', currentWeekHigh: 0.86943, currentWeekLow: 0.86256,
      currentPeriodFrameVerified: true, inventoryAuthority: 'provider_framework_candles',
      periodInventory: week.map((row, i) => ({ ...row, periodLabel: labels[i] })),
    } },
  });
};

test("USDCHF: the entry selector gives Sell 1 at Tuesday's and Wednesday's highs", () => {
  const centres = select(standingFirstMoveLevel(input())).areas.map((a) => Number((a.authoritativeCenter).toFixed(5)));
  assert.deepEqual(centres, [0.86737]);
  // without the held level, that high is 1.8 pips outside the usual allowance
  assert.deepEqual(select(null).areas.map((a) => a.authoritativeCenter), []);
});
