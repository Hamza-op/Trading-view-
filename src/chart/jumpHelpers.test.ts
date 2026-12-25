import test from 'node:test';
import assert from 'node:assert/strict';
import { Candle } from '../data/types';
import {
  buildCalendarMonthGrid,
  captureViewportAreaSnapshot,
  computeJumpFetchLimit,
  computeJumpVisibleRange,
  computeTimeframeSwitchFetchPlan,
  computeTimeframeSwitchLogicalRange,
  parseUtcDateAndTime,
} from './jumpHelpers';
import { calcMsnrKeyLevels } from '../indicators/priceAction';

function makeSeries(count: number, stepSec: number, basePrice: number, amp: number, zeroVol = false): Candle[] {
  const start = Date.UTC(2025, 5, 1, 0, 0, 0) / 1000;
  const out: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.35) * amp + Math.cos(i * 0.13) * amp * 0.5;
    const open = basePrice + wave;
    const close = basePrice + wave + (i % 2 === 0 ? amp * 0.18 : -amp * 0.14);
    const high = Math.max(open, close) + amp * 0.12;
    const low = Math.min(open, close) - amp * 0.12;
    out.push({
      time: start + i * stepSec,
      open,
      high,
      low,
      close,
      volume: zeroVol ? 0 : 100 + (i % 50),
    });
  }
  return out;
}

test('computeJumpFetchLimit loads 24h context plus at least 220 warmup bars for indicator maturity', () => {
  // 15m: 24h = 96 bars + 220 warmup = 316
  assert.equal(computeJumpFetchLimit('15m', 24), 316);
  // 5m: 24h = 288 bars + 220 warmup = 508
  assert.equal(computeJumpFetchLimit('5m', 24), 508);
  // 1H: 24h = 24 bars + 220 warmup = 260 min
  assert.equal(computeJumpFetchLimit('1H', 24), 260);
  // 1m: 24h = 1440 + 220 = 1660
  assert.equal(computeJumpFetchLimit('1m', 24), 1660);
});

test('computeJumpVisibleRange frames exact 24h window on 15m/1H and stays readable on 1m & 1D', () => {
  const c15m = makeSeries(320, 900, 60000, 300);
  const r15 = computeJumpVisibleRange(c15m, '15m', 24, 1000);
  // 24h of 15m = 96 bars -> from should be ~224
  assert.ok(r15.from >= 220 && r15.from <= 226, `expected 24h 15m start near 224, got ${r15.from}`);
  assert.ok(r15.to > c15m.length, 'includes clean right margin');

  // 1D: 24h is 1 bar, must enforce readable minimum (40 bars)
  const c1d = makeSeries(200, 86400, 1.08, 0.01);
  const r1d = computeJumpVisibleRange(c1d, '1D', 24, 1000);
  assert.equal(c1d.length - r1d.from, 40);

  // 1m on narrow mobile (390px): caps visible bars so candles never turn into hairlines
  const c1m = makeSeries(1600, 60, 3650, 5);
  const r1m = computeJumpVisibleRange(c1m, '1m', 24, 390);
  assert.ok(c1m.length - r1m.from <= 100 && c1m.length - r1m.from >= 72);
});

test('buildCalendarMonthGrid and parseUtcDateAndTime generate accurate UTC calendar cells', () => {
  const cells = buildCalendarMonthGrid(2026, 10); // November 2026 (Nov 1 is Sunday)
  assert.equal(cells.length, 42);
  assert.equal(cells[0].dateStr, '2026-11-01');
  assert.equal(cells[0].isWeekend, true);
  assert.equal(cells[1].dateStr, '2026-11-02');
  assert.equal(cells[1].isWeekend, false);

  const parsed = parseUtcDateAndTime('2026-11-15', '13:30');
  assert.equal(parsed, Math.floor(Date.UTC(2026, 10, 15, 13, 30, 0) / 1000));
  assert.equal(parseUtcDateAndTime('invalid', '13:30'), null);
});

test('MSNR Key Levels scale accurately across Forex (EUR/USD 5-dec) and Crypto (BTC/USDT)', () => {
  const fx = makeSeries(160, 300, 1.085, 0.0012, true); // EUR/USD with 0 feed volume
  const btc = makeSeries(160, 300, 60000, 350, false);

  const fxMsnr = calcMsnrKeyLevels(fx, { swingLength: 4, maxLevels: 8 });
  const btcMsnr = calcMsnrKeyLevels(btc, { swingLength: 4, maxLevels: 8 });
  assert.ok(fxMsnr.every((l) => Number.isFinite(l.price) && l.price > 1.0 && l.price < 1.2 && !l.used && !l.invalidated));
  assert.ok(btcMsnr.every((l) => Number.isFinite(l.price) && l.price > 50000 && l.price < 70000 && !l.used && !l.invalidated));
});

test('captureViewportAreaSnapshot distinguishes right edge, scrolled back, and historical window', () => {
  const c15m = makeSeries(300, 900, 2600, 15);
  const atEdge = captureViewportAreaSnapshot(c15m, '15m', { from: 200, to: 309 }, false);
  assert.ok(atEdge);
  assert.equal(atEdge.atRightEdge, true);
  assert.equal(atEdge.rightOffsetBars, 10);

  const scrolled = captureViewportAreaSnapshot(c15m, '15m', { from: 80, to: 180 }, false);
  assert.ok(scrolled);
  assert.equal(scrolled.atRightEdge, false);
  assert.equal(scrolled.centerTime, c15m[130].time);

  // Detached historical window must never report atRightEdge even when viewing its rightmost bar
  const histAtRight = captureViewportAreaSnapshot(c15m, '15m', { from: 200, to: 309 }, true);
  assert.ok(histAtRight);
  assert.equal(histAtRight.atRightEdge, false);
});

test('computeTimeframeSwitchLogicalRange preserves exact area across HTF <-> LTF and round-trips cleanly', () => {
  const start = Date.UTC(2025, 5, 1, 0, 0, 0) / 1000;
  // Build aligned 5m (12 days = 3456 bars), 15m (1152), 30m (576), 1H (288), 4H (72)
  const makeAligned = (stepSec: number, totalSec: number): Candle[] =>
    makeSeries(Math.floor(totalSec / stepSec), stepSec, 2600, 15);
  const totalSec = 12 * 86400;
  const c5m = makeAligned(300, totalSec);
  const c15m = makeAligned(900, totalSec);
  const c30m = makeAligned(1800, totalSec);
  const c1h = makeAligned(3600, totalSec);
  const c4h = makeAligned(14400, totalSec);

  // 1) Scrolled back on 1H -> 5m (HTF -> LTF): centers exact centerTime with readable clamped span
  const snap1h = captureViewportAreaSnapshot(c1h, '1H', { from: 60, to: 140 }, false)!;
  const r5m = computeTimeframeSwitchLogicalRange(c5m, '5m', snap1h, 1000, false);
  const expected5mCenter = (snap1h.centerTime - start) / 300;
  const actual5mCenter = (r5m.from + r5m.to) / 2;
  assert.ok(Math.abs(actual5mCenter - expected5mCenter) <= 1.5, `5m center drift: ${actual5mCenter} vs ${expected5mCenter}`);
  const span5m = r5m.to - r5m.from;
  assert.ok(span5m >= 40 && span5m <= 230, `5m span should stay readable, got ${span5m}`);

  // 2) Scrolled back on 5m -> 4H (LTF -> HTF): centers exact centerTime with readable minimum floor
  const snap5m = captureViewportAreaSnapshot(c5m, '5m', { from: 1100, to: 1200 }, false)!;
  const r4h = computeTimeframeSwitchLogicalRange(c4h, '4H', snap5m, 1000, false);
  const expected4hCenter = (snap5m.centerTime - start) / 14400;
  const actual4hCenter = (r4h.from + r4h.to) / 2;
  assert.ok(Math.abs(actual4hCenter - expected4hCenter) <= 1.5, `4H center drift: ${actual4hCenter} vs ${expected4hCenter}`);
  assert.ok(r4h.to - r4h.from >= 36, `4H span should enforce readable min, got ${r4h.to - r4h.from}`);

  // 3) Moderate ratio 15m -> 30m: preserves exact [fromTime, toTime] span
  const snap15m = captureViewportAreaSnapshot(c15m, '15m', { from: 200, to: 360 }, false)!;
  const r30m = computeTimeframeSwitchLogicalRange(c30m, '30m', snap15m, 1000, false);
  assert.ok(Math.abs(r30m.from - 100) <= 0.5 && Math.abs(r30m.to - 180) <= 0.5);

  // 4) Round-trip 4H -> 5m -> 4H keeps exact centerTime centered
  const orig4h = captureViewportAreaSnapshot(c4h, '4H', { from: 16, to: 56 }, false)!;
  const to5m = computeTimeframeSwitchLogicalRange(c5m, '5m', orig4h, 1000, false);
  const snapBack5m = captureViewportAreaSnapshot(c5m, '5m', to5m, false)!;
  const back4h = computeTimeframeSwitchLogicalRange(c4h, '4H', snapBack5m, 1000, false);
  const origCenter = (orig4h.centerTime - start) / 14400;
  assert.ok(Math.abs((back4h.from + back4h.to) / 2 - origCenter) <= 1.5);

  // 5) Right edge (Normal & Replay) preserves right-edge anchor and margin proportion
  const edge15m = captureViewportAreaSnapshot(c15m, '15m', { from: 1051, to: 1161 }, false)!;
  assert.equal(edge15m.atRightEdge, true);
  const edge5m = computeTimeframeSwitchLogicalRange(c5m, '5m', edge15m, 1000, false);
  assert.ok(edge5m.to > c5m.length - 1, 'keeps right margin on LTF');
  const edge1h = computeTimeframeSwitchLogicalRange(c1h, '1H', edge15m, 1000, true);
  assert.ok(edge1h.to > c1h.length - 1, 'keeps right margin on HTF replay');

  // 6) Replay mode scrolled back near replay edge + LTF -> HTF avoids huge future whitespace
  const nearReplayEdge5m = captureViewportAreaSnapshot(c5m, '5m', { from: 3250, to: 3350 }, false)!;
  const replay4h = computeTimeframeSwitchLogicalRange(c4h, '4H', nearReplayEdge5m, 1000, true);
  const replaySpan = replay4h.to - replay4h.from;
  const maxPad = Math.max(10, Math.round(replaySpan * 0.22));
  assert.ok(replay4h.to <= c4h.length - 1 + maxPad + 0.01);
});

test('computeTimeframeSwitchFetchPlan chooses tail vs widened tail vs historical window with zero lookahead', () => {
  const c4h = makeSeries(600, 14400, 2600, 20); // 100 days
  const tailTime = c4h[c4h.length - 1].time;

  // At right edge -> default tail fetch
  const edgeSnap = captureViewportAreaSnapshot(c4h, '4H', { from: 500, to: 609 }, false)!;
  const edgePlan = computeTimeframeSwitchFetchPlan({
    snapshot: edgeSnap,
    targetTf: '5m',
    defaultLimit: 400,
    tailLimitTime: tailTime,
    replayActive: false,
  });
  assert.equal(edgePlan.isHistoricalWindow, false);
  assert.equal(edgePlan.asOf, null);
  assert.equal(edgePlan.limit, 400);

  // Recently scrolled back (within 2400 15m bars) -> single widened tail fetch
  const recentSnap = captureViewportAreaSnapshot(c4h, '4H', { from: 540, to: 580 }, false)!;
  const recentPlan = computeTimeframeSwitchFetchPlan({
    snapshot: recentSnap,
    targetTf: '15m',
    defaultLimit: 400,
    tailLimitTime: tailTime,
    replayActive: true,
  });
  assert.equal(recentPlan.isHistoricalWindow, false);
  assert.equal(recentPlan.asOf, tailTime);
  assert.ok(recentPlan.limit > 400 && recentPlan.limit <= 3000);

  // Far historical area (30+ days back on 4H -> 5m) -> centered historical window strictly <= tailTime
  const farSnap = captureViewportAreaSnapshot(c4h, '4H', { from: 200, to: 250 }, false)!;
  const farPlan = computeTimeframeSwitchFetchPlan({
    snapshot: farSnap,
    targetTf: '5m',
    defaultLimit: 400,
    tailLimitTime: tailTime,
    replayActive: true,
  });
  assert.equal(farPlan.isHistoricalWindow, true);
  assert.ok(farPlan.asOf != null && farPlan.asOf <= tailTime);
  assert.ok(farPlan.asOf >= farSnap.centerTime);
  assert.ok(farPlan.limit >= 1200 && farPlan.limit <= 2500);
});
