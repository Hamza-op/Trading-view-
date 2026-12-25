import test from 'node:test';
import assert from 'node:assert/strict';
import { Candle } from '../data/types';
import {
  buildCalendarMonthGrid,
  computeJumpFetchLimit,
  computeJumpVisibleRange,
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
