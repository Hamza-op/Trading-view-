import test from 'node:test';
import assert from 'node:assert/strict';
import {
  combineBidAskToMidCandles,
  computeDailyPrevClose,
  parseDukascopyJsonpBars,
  stitchHistoricalPartialCandle,
} from './feedPricing.ts';

test('parseDukascopyJsonpBars parses newest-first JSONP arrays, skips null/invalid rows, and sorts ascending', () => {
  const payload =
    'cb([[1795803300000, 3654.0, 3655.0, 3653.5, 3654.5, 12.4], [1795802400000, 3652.0, 3654.2, 3651.8, 3654.0, 9.1], null])';
  const bars = parseDukascopyJsonpBars(payload);
  assert.equal(bars.length, 2);
  assert.equal(bars[0].time, 1795802400);
  assert.equal(bars[0].close, 3654.0);
  assert.equal(bars[1].time, 1795803300);
  assert.equal(bars[1].close, 3654.5);

  assert.deepEqual(parseDukascopyJsonpBars('cb([null]);'), []);
  assert.deepEqual(parseDukascopyJsonpBars('Bot blocked'), []);
});

test('combineBidAskToMidCandles produces exact TradingView-style MID OHLC bars across FX & Metals', () => {
  const bid = [
    { time: 1795816800, open: 159.573, high: 159.582, low: 159.534, close: 159.534, volume: 42 },
  ];
  const ask = [
    { time: 1795816800, open: 159.587, high: 159.595, low: 159.551, close: 159.576, volume: 38 },
  ];

  const mid = combineBidAskToMidCandles(bid, ask, 3);
  assert.equal(mid.length, 1);
  assert.equal(mid[0].open, 159.58);
  assert.equal(mid[0].close, 159.555);
  assert.ok(mid[0].high >= Math.max(mid[0].open, mid[0].close));
  assert.ok(mid[0].low <= Math.min(mid[0].open, mid[0].close));
  assert.equal(mid[0].volume, 42);

  // Graceful fallback when one side is missing
  const bidOnly = combineBidAskToMidCandles(bid, [], 3);
  assert.equal(bidOnly.length, 1);
  assert.equal(bidOnly[0].close, 159.534);
});

test('computeDailyPrevClose selects previous completed trading day close', () => {
  const daily = [
    { time: 1795564800, open: 3551, high: 3591, low: 3426, close: 3576.035, volume: 100 },
    { time: 1795651200, open: 3576, high: 3607, low: 3551, close: 3567.795, volume: 90 },
    { time: 1795737600, open: 3567.86, high: 3685.195, low: 3557.41, close: 3654.185, volume: 80 },
  ];

  // Intraday bar on 2026-11-27 (day start 1795737600) -> previous close is 2026-11-26 close (3567.795)
  assert.equal(computeDailyPrevClose(daily, 1795737600 + 19 * 3600), 3567.795);
});

test('stitchHistoricalPartialCandle builds exact zero-look-ahead HTF candle at mid-bucket asOf', () => {
  const bucketStart = 1788183000; // 13:30:00
  const asOf = bucketStart + 9 * 60; // 13:39:00
  const completed15m = [
    { time: bucketStart - 900, open: 4440, high: 4445, low: 4438, close: 4442, volume: 10 },
    // Simulate a look-ahead leaked full 13:30-13:45 bar that MUST be discarded:
    { time: bucketStart, open: 4442, high: 4499, low: 4400, close: 4495, volume: 99 },
  ];
  const sub1m = [
    { time: bucketStart, open: 4442, high: 4444, low: 4441, close: 4443, volume: 2 },
    { time: bucketStart + 300, open: 4443, high: 4447, low: 4442, close: 4446, volume: 3 },
    { time: asOf, open: 4446, high: 4448, low: 4445, close: 4446.5, volume: 2 },
    // Future 1m bar AFTER asOf MUST be ignored:
    { time: asOf + 60, open: 4446.5, high: 4499, low: 4400, close: 4495, volume: 50 },
  ];

  const result = stitchHistoricalPartialCandle(completed15m, sub1m, bucketStart, asOf, 100);
  assert.equal(result.length, 2);
  assert.equal(result[1].time, bucketStart);
  assert.equal(result[1].open, 4442);
  assert.equal(result[1].high, 4448); // Never leaks 4499!
  assert.equal(result[1].low, 4441); // Never leaks 4400!
  assert.equal(result[1].close, 4446.5); // Exact 13:39 spot close!
  assert.equal(result[1].volume, 7);

  // NY-17:00 rollover case: Sunday 22:00 UTC .. 23:41 UTC belongs to Monday 00:00 UTC 1D/1W bucket
  const monLabel = Math.floor(Date.UTC(2026, 10, 30, 0, 0, 0) / 1000);
  const sunSessionStart = Math.floor(Date.UTC(2026, 10, 29, 22, 0, 0) / 1000);
  const sunAsOf = Math.floor(Date.UTC(2026, 10, 29, 23, 41, 0) / 1000);
  const nyResult = stitchHistoricalPartialCandle(
    [{ time: monLabel - 7 * 86400, open: 3568, high: 3690, low: 3426, close: 3654, volume: 100 }],
    [{ time: sunSessionStart + 3600, open: 3656.44, high: 3703.38, low: 3655.7, close: 3695.02, volume: 15 }],
    monLabel,
    sunAsOf,
    100,
    sunSessionStart
  );
  assert.equal(nyResult.length, 2);
  assert.equal(nyResult[1].time, monLabel);
  assert.equal(nyResult[1].open, 3656.44);
  assert.equal(nyResult[1].close, 3695.02);
});
