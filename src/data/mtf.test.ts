import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  aggregateCandlesNoLookAhead,
  getDatasetTimeBounds,
} from './realDatasetHelpers';
import {
  aggregateTestCandles,
  makeTest1mSeries,
  makeTestCandles,
} from './testFixtures';
import { calculatePositionSize, invertCandles, priceToPips } from './instruments';
import { parseHistoricalData } from './csvParser';
import { Candle, Timeframe } from './types';
import { queryAggregatedRange, queryLatestCandlesAsOf } from '../../server/marketApi';

test('strict no look-ahead MTF aggregator never leaks future highs, lows, or closes into 4H candle', () => {
  const synthetic1m: Candle[] = [
    { time: 0, open: 100, high: 102, low: 99, close: 101, volume: 10 },
    { time: 60, open: 101, high: 104, low: 100, close: 103, volume: 15 },
    { time: 120, open: 103, high: 105, low: 102, close: 104, volume: 20 },
    // Future spike AFTER replayTimestamp = 120!
    { time: 180, open: 104, high: 250, low: 50, close: 200, volume: 500 },
  ];

  const agg = aggregateCandlesNoLookAhead(synthetic1m, '4H', 120);
  assert.equal(agg.length, 1);
  assert.equal(agg[0].open, 100);
  assert.equal(agg[0].high, 105, 'Must NOT leak future high=250');
  assert.equal(agg[0].low, 99, 'Must NOT leak future low=50');
  assert.equal(agg[0].close, 104, 'Must NOT leak future close=200');
  assert.equal(agg[0].volume, 45);
});

test('switching from 5m to 4H mid-replay preserves exact close at replayTimestamp', () => {
  const base1m = makeTest1mSeries('OANDA:XAUUSD', 6000);
  const midCandle = base1m[Math.floor(base1m.length * 0.6)];
  const c5m = aggregateTestCandles(base1m, '5m', midCandle.time);
  const c4h = aggregateTestCandles(base1m, '4H', midCandle.time);
  const c1d = aggregateTestCandles(base1m, '1D', midCandle.time);

  assert.equal(c5m[c5m.length - 1].close, midCandle.close);
  assert.equal(c4h[c4h.length - 1].close, midCandle.close);
  assert.equal(c1d[c1d.length - 1].close, midCandle.close);
});

test('USD/JPY inversion swaps high/low accurately to JPY/USD', () => {
  const usdJpy: Candle[] = [{ time: 1000, open: 150.0, high: 152.0, low: 148.0, close: 151.0, volume: 100 }];
  const inv = invertCandles(usdJpy);
  assert.equal(inv[0].high, Number((1 / 148.0).toFixed(6)));
  assert.equal(inv[0].low, Number((1 / 152.0).toFixed(6)));
  assert.ok(inv[0].high > inv[0].low);
});

test('auto position size calculator matches exact XAU/USD & EUR/USD contract specs', () => {
  const xau = calculatePositionSize({
    symbol: 'OANDA:XAUUSD',
    accountBalance: 10000,
    riskMode: 'percent',
    riskValue: 1,
    entryPrice: 2650.0,
    stopLossPrice: 2648.0,
  });
  assert.equal(xau.lots, 0.5);
  assert.equal(xau.stopDistancePips, 20);

  const eur = calculatePositionSize({
    symbol: 'EURUSD',
    accountBalance: 10000,
    riskMode: 'fixed',
    riskValue: 200,
    entryPrice: 1.06,
    stopLossPrice: 1.058,
  });
  assert.equal(eur.lots, 1.0);
  assert.equal(priceToPips(0.002, 'EURUSD'), 20);
});

test('historical CSV/JSON parser handles TradingView CSV, MT4 CSV, and OANDA JSON', () => {
  const tvCsv = `time,open,high,low,close,Volume\n2026-11-20T10:00:00Z,2650,2655,2648,2653,120\n2026-11-20T10:15:00Z,2653,2658,2651,2656,150`;
  const r1 = parseHistoricalData(tvCsv);
  assert.equal(r1.candles.length, 2);
  assert.equal(r1.candles[1].close, 2656);

  const mtCsv = `2026.11.20,10:00,1.0510,1.0520,1.0505,1.0518,45\n2026.11.20,10:15,1.0518,1.0525,1.0512,1.0522,60`;
  const r2 = parseHistoricalData(mtCsv);
  assert.equal(r2.format, 'mt_csv');
  assert.equal(r2.candles.length, 2);

  const oandaJson = JSON.stringify({
    candles: [
      {
        time: '2026-11-20T10:00:00Z',
        volume: 99,
        mid: { o: '152.100', h: '152.300', l: '152.000', c: '152.250' },
      },
    ],
  });
  const r3 = parseHistoricalData(oandaJson);
  assert.equal(r3.format, 'oanda_json');
  assert.equal(r3.candles[0].close, 152.25);
});

test('all 10 timeframes (incl. 30m) maintain zero-look-ahead close consistency', () => {
  const startSec = 1735689600;
  const base1m = makeTest1mSeries('OANDA:XAUUSD', 50 * 1440, startSec);
  const bounds = getDatasetTimeBounds('OANDA:XAUUSD', base1m);
  assert.equal(bounds.maxTime - bounds.minTime, (50 * 1440 - 1) * 60);

  const tsMid = base1m[Math.floor(base1m.length * 0.75)].time;
  const allTfs: Timeframe[] = ['1m', '3m', '5m', '15m', '30m', '1H', '4H', '1D', '1W', '1M'];
  const closes = new Map<string, number>();

  for (const tf of allTfs) {
    const candles = aggregateTestCandles(base1m, tf, tsMid);
    assert.ok(candles.length >= 2, `${tf} should return populated history`);
    for (let i = 1; i < candles.length; i++) {
      assert.ok(candles[i].time > candles[i - 1].time, `${tf} timestamps must be strictly increasing`);
    }
    const last = candles[candles.length - 1];
    assert.ok(last.time <= tsMid, `${tf} last bar time must not exceed replayTimestamp`);
    closes.set(tf, last.close);
  }

  const expectedClose = closes.get('1m');
  for (const tf of allTfs) {
    assert.equal(closes.get(tf), expectedClose, `${tf} close must match 1m close at replayTimestamp`);
  }
});

test('Acceptance Tests 5 & 6: real SQLite market.db aggregation has zero look-ahead and exact UTC parity with aggregateCandlesNoLookAhead', () => {
  const dbPath = path.resolve(process.cwd(), 'data', 'market.db');
  if (!fs.existsSync(dbPath)) {
    // Allow CI without local market.db to skip DB-dependent test cleanly
    return;
  }

  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const meta = db
      .prepare('SELECT MIN(ts) AS min_ts, MAX(ts) AS max_ts, COUNT(*) AS bar_count FROM candles_1m WHERE symbol = ?')
      .get('BTCUSD') as { min_ts: number; max_ts: number; bar_count: number } | undefined;

    assert.ok(meta && meta.bar_count > 1_000_000, 'Real BTCUSD dataset should have >1M 1m bars');

    // Pick a mid-bar timestamp inside a 4H & 1D candle (13:23 UTC, NOT on a 15m/1H/4H boundary!)
    const baseDay = Math.floor((meta.max_ts - 60 * 86400) / 86400) * 86400;
    const midBarAsOf = baseDay + 13 * 3600 + 23 * 60; // 13:23:00 UTC

    // Fetch raw 1m bars for a 10-day window ending strictly at midBarAsOf
    const rangeFrom = baseDay - 9 * 86400;
    const raw1mRows = db
      .prepare(
        'SELECT ts AS time, o AS open, h AS high, l AS low, c AS close, v AS volume FROM candles_1m WHERE symbol = ? AND ts >= ? AND ts <= ? ORDER BY ts ASC'
      )
      .all('BTCUSD', rangeFrom, midBarAsOf) as Candle[];

    assert.ok(raw1mRows.length > 10_000, 'Should have >10,000 raw 1m bars in 10-day window');
    const exact1mClose = raw1mRows[raw1mRows.length - 1].close;
    assert.equal(raw1mRows[raw1mRows.length - 1].time, midBarAsOf);

    // Verify SQLite-native UTC aggregation matches pure aggregateCandlesNoLookAhead identically across timeframes
    const testTfs: Timeframe[] = ['15m', '30m', '1H', '4H', '1D', '1W', '1M'];
    for (const tf of testTfs) {
      const sqlLatest = queryLatestCandlesAsOf(db, 'BTCUSD', tf, midBarAsOf, 50, meta.min_ts);
      assert.ok(sqlLatest.length > 0, `SQL ${tf} must return bars`);
      const sqlLast = sqlLatest[sqlLatest.length - 1];

      // Zero look-ahead invariant: developing bar close MUST equal exact 1m close at midBarAsOf
      assert.equal(
        sqlLast.close,
        exact1mClose,
        `SQL ${tf} developing bar close at ${midBarAsOf} must match exact 1m close (zero look-ahead)`
      );

      // Compare range aggregation on the 10-day window for intraday/daily timeframes
      if (tf !== '1W' && tf !== '1M') {
        const sqlRange = queryAggregatedRange(db, 'BTCUSD', tf, rangeFrom, midBarAsOf);
        const jsAgg = aggregateCandlesNoLookAhead(raw1mRows, tf, midBarAsOf);
        assert.equal(sqlRange.length, jsAgg.length, `SQL vs JS bar count mismatch for ${tf}`);

        for (let i = 0; i < sqlRange.length; i++) {
          assert.equal(sqlRange[i].time, jsAgg[i].time, `${tf}[${i}] bucket timestamp mismatch`);
          assert.equal(sqlRange[i].open, jsAgg[i].open, `${tf}[${i}] open mismatch`);
          assert.equal(sqlRange[i].high, jsAgg[i].high, `${tf}[${i}] high mismatch`);
          assert.equal(sqlRange[i].low, jsAgg[i].low, `${tf}[${i}] low mismatch`);
          assert.equal(sqlRange[i].close, jsAgg[i].close, `${tf}[${i}] close mismatch`);
          assert.ok(
            Math.abs(sqlRange[i].volume - jsAgg[i].volume) < 1e-6,
            `${tf}[${i}] volume mismatch`
          );
        }
      }
    }

    // Verify developing 1H bar at 13:23 UTC does NOT include 13:24..13:59 highs/lows!
    const hourStart = baseDay + 13 * 3600;
    const prefixRows = db
      .prepare('SELECT o AS open, h AS high, l AS low, c AS close FROM candles_1m WHERE symbol = ? AND ts >= ? AND ts <= ? ORDER BY ts ASC')
      .all('BTCUSD', hourStart, midBarAsOf) as Array<{ open: number; high: number; low: number; close: number }>;
    const expectedHigh = Math.max(...prefixRows.map((r) => r.high));
    const expectedLow = Math.min(...prefixRows.map((r) => r.low));

    const sql1h = queryLatestCandlesAsOf(db, 'BTCUSD', '1H', midBarAsOf, 5, meta.min_ts);
    const dev1h = sql1h[sql1h.length - 1];
    assert.equal(dev1h.time, hourStart);
    assert.equal(dev1h.open, prefixRows[0].open);
    assert.equal(dev1h.high, expectedHigh, '1H developing high must strictly reflect 13:00..13:23');
    assert.equal(dev1h.low, expectedLow, '1H developing low must strictly reflect 13:00..13:23');
    assert.equal(dev1h.close, prefixRows[prefixRows.length - 1].close);
  } finally {
    db.close();
  }
});

test('lossless Float64Array packing round-trip', async () => {
  const { packCandles, unpackCandles } = await import('./db');
  const sample = makeTestCandles('EURUSD', '15m', 200);
  const packed = packCandles(sample);
  assert.equal(packed.byteLength, sample.length * 6 * 8);
  const unpacked = unpackCandles(packed);
  assert.deepEqual(unpacked, sample);
});

test('replayHelpers: Chart TF stepping completes exact candles with zero 1-minute stub bleed and exact incremental merge parity', async () => {
  const {
    computeNextReplayTargetTs,
    computePostGapTargetTs,
    getCandleCloseTs,
    getUtcBucketStart,
    mergeExecBarsIntoChartCandles,
    snapMarkerTimeToCandles,
  } = await import('./replayHelpers');

  // 15m candle starting at 2025-05-05T12:00:00Z ends at 12:14:00Z
  const t1200 = Math.floor(Date.UTC(2025, 4, 5, 12, 0, 0) / 1000);
  const maxTime = t1200 + 86400;
  assert.equal(getUtcBucketStart(t1200 + 7 * 60, '15m'), t1200);
  const t1214 = getCandleCloseTs(t1200, '15m');
  assert.equal(t1214, t1200 + 14 * 60);

  // Stepping Chart TF from 12:14 completes 12:15..12:29 (exact 1 full candle, zero 12:30 stub!)
  const step1 = computeNextReplayTargetTs(t1214, 'chart', '15m', maxTime);
  assert.equal(step1, t1200 + 29 * 60);
  const step2 = computeNextReplayTargetTs(step1, 'chart', '15m', maxTime);
  assert.equal(step2, t1200 + 44 * 60);

  // Mid-candle 1m stepping builds developing candle smoothly, then Chart TF finishes current candle cleanly
  const sub1 = computeNextReplayTargetTs(t1214, '1m', '15m', maxTime);
  assert.equal(sub1, t1200 + 15 * 60); // 12:15
  const sub2 = computeNextReplayTargetTs(sub1, '1m', '15m', maxTime);
  assert.equal(sub2, t1200 + 16 * 60); // 12:16
  const finishBar = computeNextReplayTargetTs(sub2, 'chart', '15m', maxTime);
  assert.equal(finishBar, t1200 + 29 * 60); // finishes 12:15..12:29 cleanly

  // Post-weekend gap target completes first open bar cleanly
  const sunOpen = Math.floor(Date.UTC(2025, 4, 4, 21, 0, 0) / 1000);
  assert.equal(computePostGapTargetTs(sunOpen, 'chart', '15m', maxTime), sunOpen + 14 * 60);

  // Incremental 1m->15m merge matches full aggregateCandlesNoLookAhead identically!
  const synthetic1m: Candle[] = [];
  for (let m = 0; m < 45; m++) {
    const ts = t1200 + m * 60;
    const base = 100 + m * 0.5;
    synthetic1m.push({
      time: ts,
      open: base,
      high: base + 1.25,
      low: base - 0.75,
      close: base + 0.4,
      volume: 10 + m,
    });
  }

  // Initial window ends at 12:14 (first 15m candle)
  let incremental = aggregateCandlesNoLookAhead(synthetic1m, '15m', t1214);
  assert.equal(incremental.length, 1);

  // Step 1m at a time through the next 30 minutes and verify exact parity on EVERY single minute!
  for (let m = 15; m < 45; m++) {
    const bar = synthetic1m[m];
    incremental = mergeExecBarsIntoChartCandles(incremental, [bar], '15m');
    const expected = aggregateCandlesNoLookAhead(synthetic1m, '15m', bar.time);
    assert.deepEqual(incremental, expected, `Incremental merge parity failed at minute +${m}`);
  }

  // Marker snapping binds intra-bar 1m trade timestamp (12:22) to its containing 15m candle (12:15)
  assert.equal(snapMarkerTimeToCandles(incremental, t1200 + 22 * 60), t1200 + 15 * 60);
  assert.equal(snapMarkerTimeToCandles(incremental, t1200 - 60), null);
});

test('applyLiveCandleTick: folds intra-minute live ticks without double-counting volume and appends new buckets cleanly', async () => {
  const { applyLiveCandleTick } = await import('./replayHelpers');
  const t1200 = Math.floor(Date.UTC(2025, 4, 5, 12, 0, 0) / 1000);
  const initial: Candle[] = [
    { time: t1200, open: 100, high: 105, low: 99, close: 103, volume: 50 },
  ];

  // First live tick at 12:04 (same 15m bucket)
  const r1 = applyLiveCandleTick(
    initial,
    { time: t1200 + 240, open: 103, high: 106, low: 102, close: 105.5, volume: 10 },
    '15m',
    null
  );
  assert.equal(r1.changed, true);
  assert.equal(r1.candles.length, 1);
  assert.equal(r1.candles[0].high, 106);
  assert.equal(r1.candles[0].close, 105.5);
  assert.equal(r1.candles[0].volume, 60);

  // Second live update for the SAME 12:04 minute (cumulative 1m volume 10 -> 14, delta +4)
  const r2 = applyLiveCandleTick(
    r1.candles,
    { time: t1200 + 240, open: 103, high: 107, low: 102, close: 106.2, volume: 14 },
    '15m',
    r1.nextLive1m
  );
  assert.equal(r2.changed, true);
  assert.equal(r2.candles[0].high, 107);
  assert.equal(r2.candles[0].close, 106.2);
  assert.equal(r2.candles[0].volume, 64); // 60 + (14 - 10), never double-counted!

  // New 15m bucket at 12:15 appends a new candle
  const r3 = applyLiveCandleTick(
    r2.candles,
    { time: t1200 + 900, open: 106.2, high: 106.8, low: 105.9, close: 106.5, volume: 7 },
    '15m',
    r2.nextLive1m
  );
  assert.equal(r3.changed, true);
  assert.equal(r3.candles.length, 2);
  assert.equal(r3.candles[1].time, t1200 + 900);
  assert.equal(r3.candles[1].volume, 7);

  // Stale older tick (11:59) is safely ignored
  const r4 = applyLiveCandleTick(
    r3.candles,
    { time: t1200 - 60, open: 98, high: 99, low: 97, close: 98.5, volume: 5 },
    '15m',
    r3.nextLive1m
  );
  assert.equal(r4.changed, false);
  assert.equal(r4.candles.length, 2);
});

test('applyLiveCandleTick reconciles finalized previous 1m and 5m bars from recentBars with zero drift', async () => {
  const { applyLiveCandleTick } = await import('./replayHelpers');
  const t1200 = 1790078400; // 12:00:00 UTC

  // 1m case: chart has 12:00 and 12:01 (stale forming close 3650.5)
  const initial1m = [
    { time: t1200, open: 3649, high: 3650, low: 3648.5, close: 3649.8, volume: 10 },
    { time: t1200 + 60, open: 3649.8, high: 3650.6, low: 3649.5, close: 3650.5, volume: 4 },
  ];
  // Next poll arrives after minute rollover: 12:01 actually closed at 3652.1 (high 3652.4), and 12:02 opened
  const recent1m = [
    { time: t1200 + 60, open: 3649.8, high: 3652.4, low: 3649.5, close: 3652.1, volume: 12 },
    { time: t1200 + 120, open: 3652.1, high: 3652.8, low: 3651.9, close: 3652.5, volume: 3 },
  ];
  const res1m = applyLiveCandleTick(initial1m, recent1m[1], '1m', null, recent1m);
  assert.equal(res1m.changed, true);
  assert.equal(res1m.candles.length, 3);
  assert.equal(res1m.candles[1].close, 3652.1);
  assert.equal(res1m.candles[1].high, 3652.4);
  assert.equal(res1m.candles[2].time, t1200 + 120);
  assert.equal(res1m.candles[2].open, 3652.1);

  // 5m case: chart has 12:00 and already opened 12:05, while 12:04 final close arrives in recentBars
  const initial5m = [
    { time: t1200, open: 3649, high: 3651, low: 3648.5, close: 3650.2, volume: 40 },
    { time: t1200 + 300, open: 3652.1, high: 3652.5, low: 3651.8, close: 3652.2, volume: 5 },
  ];
  const recentFor5m = [
    { time: t1200 + 240, open: 3650.2, high: 3652.4, low: 3650.0, close: 3652.1, volume: 11 }, // 12:04 final minute of 12:00 5m bar
    { time: t1200 + 300, open: 3652.1, high: 3653.0, low: 3651.8, close: 3652.9, volume: 8 },
  ];
  const res5m = applyLiveCandleTick(initial5m, recentFor5m[1], '5m', null, recentFor5m);
  assert.equal(res5m.changed, true);
  assert.equal(res5m.reconciledPastBar, true);
  assert.equal(res5m.candles[0].high, 3652.4);
  assert.equal(res5m.candles[0].close, 3652.1);
  assert.equal(res5m.candles[1].high, 3653.0);
  assert.equal(res5m.candles[1].close, 3652.9);

  // Authoritative tfCandles (5m / 15m) reconciles mid-bucket forming candle open/high/low/close
  const direct5m = applyLiveCandleTick(
    initial5m,
    { time: t1200 + 360, open: 3652.9, high: 3653.2, low: 3652.4, close: 3652.6, volume: 2 },
    '5m',
    null,
    undefined,
    {
      '5m': { time: t1200 + 300, open: 3651.8, high: 3653.5, low: 3651.5, close: 3652.6, volume: 0 },
    }
  );
  assert.equal(direct5m.changed, true);
  assert.equal(direct5m.candles[1].open, 3651.8);
  assert.equal(direct5m.candles[1].high, 3653.5);
  assert.equal(direct5m.candles[1].low, 3651.5);
  assert.equal(direct5m.candles[1].close, 3652.6);
  assert.equal(direct5m.candles[1].volume, 5); // Preserves existing volume when scanner sends 0
});

test('parseTvScannerResponse parses TradingView OANDA 1m..1D candles using NY-17:00 rollover', async () => {
  const { parseTvScannerResponse } = await import('./tvScanner');
  const t1m = 1795991100; // 22:25:00 UTC
  const t5m = 1795991100;
  const t15m = 1795990500;
  const t30m = 1795989600;
  const t60m = 1795989600;
  const t240m = Math.floor(Date.UTC(2026, 10, 29, 22, 0, 0) / 1000); // NY-aligned Sun 22:00 UTC
  const t1d = Math.floor(Date.UTC(2026, 10, 29, 22, 0, 0) / 1000); // Sun 22:00 UTC -> Mon Nov 30 bar

  const map = parseTvScannerResponse({
    data: [
      {
        s: 'OANDA:EURUSD',
        d: [
          1.0938, 1.09385, 1.09375, 1.09382, 12, t1m,
          1.09378, 1.09388, 1.09374, 1.09382, t5m,
          1.09384, 1.09390, 1.09374, 1.09382, t15m,
          1.09418, 1.09425, 1.09374, 1.09382, t30m,
          1.09418, 1.09425, 1.09374, 1.09382, t60m,
          1.09350, 1.09425, 1.09340, 1.09382, t240m,
          1.09324, 1.09425, 1.09310, 1.09382, 0.00058, t1d, 1.09370, 1.09394,
        ],
      },
    ],
  });

  const q = map.get('EURUSD');
  assert.ok(q);
  assert.equal(q.price, 1.09382);
  assert.equal(q.bid, 1.09370);
  assert.equal(q.ask, 1.09394);
  assert.equal(q.prevClose, 1.09324);
  assert.equal(q.tfCandles['1m']?.time, t1m);
  assert.equal(q.tfCandles['5m']?.open, 1.09378);
  assert.equal(q.tfCandles['15m']?.time, t15m);
  assert.equal(q.tfCandles['30m']?.time, t30m);
  assert.equal(q.tfCandles['1H']?.time, t60m);
  assert.equal(q.tfCandles['4H']?.time, t240m);
  assert.equal(q.tfCandles['1D']?.time, Math.floor(Date.UTC(2026, 10, 30, 0, 0, 0) / 1000));
});

test('NY 17:00 rollover aligns OANDA 4H, 1D, 1W, 1M in winter (EST) and summer (EDT) while BTCUSD stays UTC', async () => {
  const {
    aggregateCandlesByTimeframe,
    getBucketSessionRange,
    getCandleCloseTs,
    getUtcBucketStart,
  } = await import('./replayHelpers');
  const { queryAggregatedRange, queryLatestCandlesAsOf } = await import('../../server/marketApi');
  const { openMarketDb, insertBarsBatch, finalizeSymbolMetadataAndDiagnostics } = await import(
    '../../scripts/data/db'
  );

  // EST Winter (Nov 2026 -> NY 17:00 = 22:00 UTC)
  const friCloseMin = Math.floor(Date.UTC(2026, 10, 20, 21, 59, 0) / 1000);
  const sunOpenHr = Math.floor(Date.UTC(2026, 10, 22, 23, 0, 0) / 1000);
  const nov29_2300 = Math.floor(Date.UTC(2026, 10, 29, 23, 0, 0) / 1000);

  // 4H winter grid: 22:00, 02:00, 06:00, 10:00, 14:00, 18:00 UTC for OANDA vs 00/04/.../20 UTC for BTCUSD
  assert.equal(
    getUtcBucketStart(friCloseMin, '4H', 'OANDA:XAUUSD'),
    Math.floor(Date.UTC(2026, 10, 20, 18, 0, 0) / 1000)
  );
  assert.equal(
    getUtcBucketStart(nov29_2300, '4H', 'EURUSD'),
    Math.floor(Date.UTC(2026, 10, 29, 22, 0, 0) / 1000)
  );
  assert.equal(
    getUtcBucketStart(nov29_2300, '4H', 'BTCUSD'),
    Math.floor(Date.UTC(2026, 10, 29, 20, 0, 0) / 1000)
  );

  // 1D & 1W winter rollover separates Fri Nov 20 21:59 (16 Nov week) from Sun Nov 22 23:00 (23 Nov week)
  assert.equal(
    getUtcBucketStart(friCloseMin, '1W', 'OANDA:XAUUSD'),
    Math.floor(Date.UTC(2026, 10, 16, 0, 0, 0) / 1000)
  );
  assert.equal(
    getUtcBucketStart(sunOpenHr, '1W', 'OANDA:XAUUSD'),
    Math.floor(Date.UTC(2026, 10, 23, 0, 0, 0) / 1000)
  );
  assert.equal(
    getUtcBucketStart(nov29_2300, '1D', 'EURUSD'),
    Math.floor(Date.UTC(2026, 10, 30, 0, 0, 0) / 1000)
  );
  assert.equal(
    getUtcBucketStart(nov29_2300, '1W', 'EURUSD'),
    Math.floor(Date.UTC(2026, 10, 30, 0, 0, 0) / 1000)
  );
  assert.equal(
    getUtcBucketStart(nov29_2300, '1D', 'BTCUSD'),
    Math.floor(Date.UTC(2026, 10, 29, 0, 0, 0) / 1000)
  );

  // Session range and close ts for Mon Nov 30 daily bar spans Sun Nov 29 22:00 UTC .. Mon Nov 30 21:59 UTC
  const monNov30 = Math.floor(Date.UTC(2026, 10, 30, 0, 0, 0) / 1000);
  const nov30Range = getBucketSessionRange(monNov30, '1D', 'OANDA:XAUUSD');
  assert.equal(nov30Range.startTs, Math.floor(Date.UTC(2026, 10, 29, 22, 0, 0) / 1000));
  assert.equal(nov30Range.endExclusiveTs, Math.floor(Date.UTC(2026, 10, 30, 22, 0, 0) / 1000));
  assert.equal(
    getCandleCloseTs(monNov30, '1D', 'OANDA:XAUUSD'),
    Math.floor(Date.UTC(2026, 10, 30, 21, 59, 0) / 1000)
  );

  // EDT Summer (July 2026 -> NY 17:00 = 21:00 UTC)
  const jul14_2115 = Math.floor(Date.UTC(2026, 6, 14, 21, 15, 0) / 1000);
  assert.equal(
    getUtcBucketStart(jul14_2115, '4H', 'EURUSD'),
    Math.floor(Date.UTC(2026, 6, 14, 21, 0, 0) / 1000)
  );
  assert.equal(
    getUtcBucketStart(jul14_2115, '1D', 'EURUSD'),
    Math.floor(Date.UTC(2026, 6, 15, 0, 0, 0) / 1000)
  );

  // Month boundary: Sun May 31 2026 22:00 UTC (EDT: 18:00 NY) rolls into June
  const may31_2200 = Math.floor(Date.UTC(2026, 4, 31, 22, 0, 0) / 1000);
  assert.equal(
    getUtcBucketStart(may31_2200, '1M', 'OANDA:XAUUSD'),
    Math.floor(Date.UTC(2026, 5, 1, 0, 0, 0) / 1000)
  );

  // SQLite queryAggregatedRange & queryLatestCandlesAsOf match NY-17:00 JS aggregation cleanly
  const dbPath = ':memory:';
  const db = openMarketDb({ dbPath });
  try {
    const sample1m = [
      { ts: Math.floor(Date.UTC(2026, 10, 20, 21, 0, 0) / 1000), o: 3525.85, h: 3544.27, l: 3513.9, c: 3538.52, v: 10 },
      { ts: Math.floor(Date.UTC(2026, 10, 22, 23, 0, 0) / 1000), o: 3568.67, h: 3588.06, l: 3553.28, c: 3584.42, v: 12 },
      { ts: Math.floor(Date.UTC(2026, 10, 22, 23, 30, 0) / 1000), o: 3584.42, h: 3585.0, l: 3570.0, c: 3579.1, v: 8 },
    ];
    insertBarsBatch(db, 'OANDA:XAUUSD', sample1m);
    finalizeSymbolMetadataAndDiagnostics(db, 'OANDA:XAUUSD');

    const jsWeeks = aggregateCandlesByTimeframe(
      sample1m.map((b) => ({ time: b.ts, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v })),
      '1W',
      'OANDA:XAUUSD'
    );
    const sqlWeeks = queryLatestCandlesAsOf(db, 'OANDA:XAUUSD', '1W', sample1m[2].ts, 10, sample1m[0].ts);
    const rangeWeeks = queryAggregatedRange(db, 'OANDA:XAUUSD', '1W', sample1m[0].ts, sample1m[2].ts, 10);

    assert.equal(jsWeeks.length, 2);
    assert.equal(jsWeeks[0].close, 3538.52); // Fri Nov 20 close preserved in 16 Nov week!
    assert.equal(jsWeeks[1].open, 3568.67); // Sun Nov 22 opens 23 Nov week!
    assert.deepEqual(sqlWeeks, jsWeeks);
    assert.deepEqual(rangeWeeks, jsWeeks);
  } finally {
    db.close();
  }
});

test('applyLiveCandleTick heals intermediate gaps and protects wicks from flat scanner ticks', async () => {
  const { applyLiveCandleTick } = await import('./replayHelpers');
  const { parseDukascopyRawRows, combineDukascopyBidAskToMid } = await import('./dukascopyBrowser');
  const t0 = 1796035320; // 10:42:00 UTC

  // 1m chart has a gap: 10:42 then 10:46 (missing 10:43, 10:44, 10:45)
  const gapped1m: Candle[] = [
    { time: t0, open: 3655.0, high: 3656.0, low: 3654.5, close: 3655.4, volume: 10 },
    { time: t0 + 240, open: 3660.0, high: 3661.2, low: 3659.8, close: 3660.9, volume: 8 },
  ];
  const backfill1m: Candle[] = [
    { time: t0 + 60, open: 3655.4, high: 3657.0, low: 3655.1, close: 3656.8, volume: 12 },
    { time: t0 + 120, open: 3656.8, high: 3658.5, low: 3656.6, close: 3658.2, volume: 11 },
    { time: t0 + 180, open: 3658.2, high: 3660.1, low: 3658.0, close: 3660.0, volume: 9 },
    // Flat tick for 10:46 must NOT erase existing 10:46 wicks (3661.2 / 3659.8)
    { time: t0 + 240, open: 3660.9, high: 3660.9, low: 3660.9, close: 3660.9, volume: 0 },
  ];

  const healed = applyLiveCandleTick(gapped1m, backfill1m[3], '1m', null, backfill1m);
  assert.equal(healed.changed, true);
  assert.equal(healed.reconciledPastBar, true);
  assert.equal(healed.candles.length, 5);
  assert.deepEqual(
    healed.candles.map((c) => c.time),
    [t0, t0 + 60, t0 + 120, t0 + 180, t0 + 240]
  );
  // Existing 10:46 wicks and open preserved despite flat tick
  assert.equal(healed.candles[4].open, 3660.0);
  assert.equal(healed.candles[4].high, 3661.2);
  assert.equal(healed.candles[4].low, 3659.8);
  assert.equal(healed.candles[4].volume, 8);

  // Browser Dukascopy row parser & Bid+Ask -> MID combiner
  const bid = parseDukascopyRawRows([
    [t0 * 1000 + 60_000, 3656.0, 3657.0, 3655.5, 3656.5, 1.2],
    [t0 * 1000, 3655.0, 3656.0, 3654.5, 3655.5, 1.0],
  ]);
  const ask = parseDukascopyRawRows([
    [t0 * 1000 + 60_000, 3656.4, 3657.4, 3655.9, 3656.9, 1.4],
    [t0 * 1000, 3655.4, 3656.4, 3654.9, 3655.9, 1.0],
  ]);
  const mid = combineDukascopyBidAskToMid(bid, ask, 2);
  assert.equal(mid.length, 2);
  assert.equal(mid[0].time, t0);
  assert.equal(mid[0].open, 3655.2);
  assert.equal(mid[0].close, 3655.7);
  assert.equal(mid[1].time, t0 + 60);
  assert.equal(mid[1].high, 3657.2);
});

test('replayHelpers: no-op ticks/merges preserve array reference and recentBars never double-counts volume', async () => {
  const { applyLiveCandleTick, mergeExecBarsIntoChartCandles } = await import('./replayHelpers');
  const t1200 = Math.floor(Date.UTC(2025, 4, 5, 12, 0, 0) / 1000);

  // Older exec bars do NOT clone existing array
  const existing: Candle[] = [
    { time: t1200, open: 100, high: 105, low: 99, close: 103, volume: 50 },
    { time: t1200 + 300, open: 103, high: 106, low: 102, close: 105, volume: 20 },
  ];
  const mergedNoop = mergeExecBarsIntoChartCandles(
    existing,
    [{ time: t1200 - 60, open: 98, high: 99, low: 97, close: 98.5, volume: 10 }],
    '5m'
  );
  assert.equal(mergedNoop, existing, 'mergeExecBarsIntoChartCandles must avoid cloning on no-op');

  // Unchanged 1m recentBars returns exact same reference
  const r1mNoop = applyLiveCandleTick(
    existing,
    existing[1],
    '1m',
    { time: existing[1].time, volume: existing[1].volume },
    [existing[1]]
  );
  assert.equal(r1mNoop.changed, false);
  assert.equal(r1mNoop.candles, existing);

  // Regression: recentBars containing an earlier minute (12:06) while prevLive1m is already at 12:07
  // must NOT move prevLive1m backwards and double-count 12:07's volume!
  const htf: Candle[] = [
    { time: t1200 + 300, open: 103, high: 106, low: 102, close: 105, volume: 100 },
  ];
  const res = applyLiveCandleTick(
    htf,
    { time: t1200 + 420, open: 104, high: 106, low: 103, close: 105, volume: 30 },
    '5m',
    { time: t1200 + 420, volume: 30 },
    [
      { time: t1200 + 360, open: 103, high: 104, low: 102.5, close: 104, volume: 15 },
      { time: t1200 + 420, open: 104, high: 106, low: 103, close: 105, volume: 30 },
    ]
  );
  assert.equal(res.candles[0].volume, 100, 'Must NOT double-count 12:07 volume when 12:06 precedes it in recentBars');
  assert.equal(res.nextLive1m.time, t1200 + 420);
  assert.equal(res.nextLive1m.volume, 30);
});

test('realDatasetHelpers: binary search handles unsorted inputs and strict (from, to] ranges accurately', async () => {
  const {
    aggregateCandlesNoLookAhead,
    getDatasetTimeBounds,
    getImportedChartCandles,
    getImportedReplayExecutionBars,
    snapTimestampToAvailableData,
  } = await import('./realDatasetHelpers');

  const t0 = 1700000100; // exact 5m UTC boundary
  const unsorted: Candle[] = [
    { time: t0 + 180, open: 103, high: 104, low: 102, close: 103.5, volume: 4 },
    { time: t0, open: 100, high: 101, low: 99, close: 100.5, volume: 1 },
    { time: t0 + 120, open: 102, high: 103, low: 101, close: 102.5, volume: 3 },
    { time: t0 + 60, open: 101, high: 102, low: 100, close: 101.5, volume: 2 },
  ];

  assert.deepEqual(getDatasetTimeBounds('BTCUSD', unsorted), {
    minTime: t0,
    maxTime: t0 + 180,
  });

  const exec = getImportedReplayExecutionBars(t0, t0 + 120, unsorted);
  assert.deepEqual(
    exec.map((b) => b.time),
    [t0 + 60, t0 + 120]
  );

  const imported = getImportedChartCandles('BTCUSD', '1m', t0 + 120, unsorted, 2);
  assert.deepEqual(
    imported.map((b) => b.time),
    [t0 + 60, t0 + 120]
  );

  const agg = aggregateCandlesNoLookAhead(unsorted, '5m', t0 + 120);
  assert.equal(agg.length, 1);
  assert.equal(agg[0].close, 102.5);
  assert.equal(agg[0].volume, 6);

  assert.equal(snapTimestampToAvailableData('BTCUSD', t0 + 90, unsorted), t0 + 60);
});

test('db.unpackCandles guards corrupt or misaligned ArrayBuffers safely', async () => {
  const { unpackCandles } = await import('./db');
  assert.deepEqual(unpackCandles(new ArrayBuffer(0)), []);
  assert.deepEqual(unpackCandles(new ArrayBuffer(7)), []); // Not 8-byte aligned
  assert.deepEqual(unpackCandles(new ArrayBuffer(13)), []);
});

test('parseTvScannerResponse parses OANDA and SAXO quotes simultaneously with candidate CFD resolution and zero collision', async () => {
  const { parseTvScannerResponse } = await import('./tvScanner');
  const t1m = 1795991100; // 22:25:00 UTC
  const t5m = 1795991100;
  const t15m = 1795990500;
  const t30m = 1795989600;
  const t60m = 1795989600;
  const t240m = Math.floor(Date.UTC(2026, 10, 29, 22, 0, 0) / 1000);
  const t1d = Math.floor(Date.UTC(2026, 10, 29, 22, 0, 0) / 1000);

  const mkRow = (px: number, bid: number, ask: number, prevDelta: number) => [
    px - 0.1, px + 0.2, px - 0.3, px, 15, t1m,
    px - 0.2, px + 0.3, px - 0.4, px, t5m,
    px - 0.3, px + 0.4, px - 0.5, px, t15m,
    px - 0.4, px + 0.5, px - 0.6, px, t30m,
    px - 0.5, px + 0.6, px - 0.7, px, t60m,
    px - 0.6, px + 0.7, px - 0.8, px, t240m,
    px - prevDelta, px + 1.0, px - 1.0, px, prevDelta, t1d, bid, ask,
  ];

  const map = parseTvScannerResponse({
    data: [
      { s: 'OANDA:XAUUSD', d: mkRow(3654.2, 3654.05, 3654.35, 12.2) },
      { s: 'SAXO:XAUUSD', d: mkRow(3654.55, 3654.45, 3654.65, 12.55) },
      { s: 'SAXO:GBPUSD', d: mkRow(1.2764, 1.27635, 1.27645, 0.0024) },
      { s: 'SAXO:US500.I', d: mkRow(6012.5, 6012.25, 6012.75, 22.5) },
    ],
  });

  const oandaGold = map.get('OANDA:XAUUSD');
  const saxoGold = map.get('SAXO:XAUUSD');
  const saxoGbp = map.get('SAXO:GBPUSD');
  const saxoSp = map.get('SAXO:US500');

  assert.ok(oandaGold && saxoGold && saxoGbp && saxoSp);
  // Distinct broker prices & spreads must remain completely isolated
  assert.equal(oandaGold.price, 3654.2);
  assert.equal(saxoGold.price, 3654.55);
  assert.equal(saxoGold.bid, 3654.45);
  assert.equal(saxoGold.ask, 3654.65);
  assert.equal(saxoGbp.price, 1.2764);
  assert.equal(saxoSp.price, 6012.5);
  assert.equal(saxoSp.tvTicker, 'SAXO:US500.I');
  // NY-17:00 rollover maps Sun 22:00 UTC to Monday 00:00 UTC daily bucket for Saxo FX/Metals/CFDs
  const expectedDay = Math.floor(Date.UTC(2026, 10, 30, 0, 0, 0) / 1000);
  assert.equal(saxoGold.tfCandles['1D']?.time, expectedDay);
  assert.equal(saxoGbp.tfCandles['1D']?.time, expectedDay);
});

test('SAXO charts maintain zero-lookahead replay stitching, NY-17:00 rollovers, and accurate replay order pricing', async () => {
  const { aggregateCandlesByTimeframe, getUtcBucketStart } = await import('./replayHelpers');
  const { aggregateCandlesNoLookAhead } = await import('./realDatasetHelpers');
  const { getDefaultFriction, createMarketPosition, processBarForBroker } = await import('../backtest/broker');
  const { stitchHistoricalPartialCandle } = await import('../../server/feedPricing');

  // 1. NY-17:00 rollover parity for SAXO:XAUUSD, SAXO:GBPUSD, SAXO:USDJPY, SAXO:NAS100
  const sunNov29_2300 = Math.floor(Date.UTC(2026, 10, 29, 23, 0, 0) / 1000);
  const expected4h = Math.floor(Date.UTC(2026, 10, 29, 22, 0, 0) / 1000);
  const expected1d = Math.floor(Date.UTC(2026, 10, 30, 0, 0, 0) / 1000);
  for (const sym of ['SAXO:XAUUSD', 'SAXO:GBPUSD', 'SAXO:USDJPY', 'SAXO:NAS100'] as const) {
    assert.equal(getUtcBucketStart(sunNov29_2300, '4H', sym), expected4h);
    assert.equal(getUtcBucketStart(sunNov29_2300, '1D', sym), expected1d);
  }

  // 2. Zero-lookahead replay stitching on SAXO:GBPUSD mid-15m candle
  const tStart = Math.floor(Date.UTC(2026, 10, 30, 13, 0, 0) / 1000);
  const oneMinBars: Candle[] = [
    { time: tStart, open: 1.2700, high: 1.2708, low: 1.2695, close: 1.2705, volume: 10 },
    { time: tStart + 60, open: 1.2705, high: 1.2715, low: 1.2702, close: 1.2712, volume: 12 },
    { time: tStart + 120, open: 1.2712, high: 1.2720, low: 1.2710, close: 1.2718, volume: 14 },
    // Future bar AFTER replay asOf (must NEVER leak into forming 15m candle)
    { time: tStart + 180, open: 1.2718, high: 1.2899, low: 1.2501, close: 1.2850, volume: 99 },
  ];
  const asOf = tStart + 120;
  const replay15m = aggregateCandlesNoLookAhead(oneMinBars, '15m', asOf, 'SAXO:GBPUSD');
  assert.equal(replay15m.length, 1);
  assert.equal(replay15m[0].time, tStart);
  assert.equal(replay15m[0].open, 1.2700);
  assert.equal(replay15m[0].high, 1.2720);
  assert.equal(replay15m[0].low, 1.2695);
  assert.equal(replay15m[0].close, 1.2718);
  assert.equal(replay15m[0].volume, 36);

  // Server stitchHistoricalPartialCandle matches identically
  const stitched = stitchHistoricalPartialCandle([], oneMinBars, tStart, asOf, 100, tStart);
  assert.equal(stitched.length, 1);
  assert.equal(stitched[0].high, 1.2720);
  assert.equal(stitched[0].low, 1.2695);
  assert.equal(stitched[0].close, 1.2718);

  // Full aggregation sanity across 1H
  const h1 = aggregateCandlesByTimeframe(oneMinBars.slice(0, 3), '1H', 'SAXO:GBPUSD');
  assert.equal(h1.length, 1);
  assert.equal(h1[0].close, 1.2718);

  // 3. Replay market order fill + TP execution pricing on SAXO:XAUUSD and SAXO:GBPUSD
  const goldFriction = getDefaultFriction('SAXO:XAUUSD');
  const goldPos = createMarketPosition({
    symbol: 'SAXO:XAUUSD',
    side: 'buy',
    lots: 0.5,
    midPrice: 3650.0,
    time: tStart,
    stopLoss: 3640.0,
    takeProfit: 3660.0,
    timeframe: '15m',
    friction: goldFriction,
    notes: 'Saxo replay check',
  });
  // Buy entry = mid + halfSpread (2.0 pips = $0.20 -> +$0.10) + slippage (0.5 pips = $0.05) = 3650.15
  assert.ok(Math.abs(goldPos.entryPrice - 3650.15) < 1e-6);

  const stepRes = processBarForBroker({
    bar: { time: tStart + 60, open: 3651, high: 3662, low: 3649, close: 3661, volume: 20 },
    symbol: 'SAXO:XAUUSD',
    positions: [goldPos],
    pendingOrders: [],
    friction: goldFriction,
  });
  assert.equal(stepRes.newlyClosed.length, 1);
  assert.equal(stepRes.newlyClosed[0].exitReason, 'tp');
  assert.equal(stepRes.newlyClosed[0].exitPrice, 3660.0);
  // Gross = (3660 - 3650.15) * 100 * 0.5 = $492.50, commission = 3.5 * 0.5 = $1.75 => net pnlUsd = $490.75
  assert.ok(Math.abs(stepRes.newlyClosed[0].commissionUsd - 1.75) < 1e-6);
  assert.ok(Math.abs(stepRes.newlyClosed[0].pnlUsd - 490.75) < 1e-6);

  // Verify SAXO:GBPUSD sell fill + TP execution pricing as well
  const gbpFriction = getDefaultFriction('SAXO:GBPUSD');
  const gbpPos = createMarketPosition({
    symbol: 'SAXO:GBPUSD',
    side: 'sell',
    lots: 1.0,
    midPrice: 1.2750,
    time: tStart,
    stopLoss: 1.2780,
    takeProfit: 1.2700,
    timeframe: '15m',
    friction: gbpFriction,
  });
  // Sell entry = round5(1.2750 - 0.000045 - 0.00002) = 1.27493
  assert.equal(gbpPos.entryPrice, 1.27493);
  const gbpStep = processBarForBroker({
    bar: { time: tStart + 60, open: 1.2745, high: 1.2752, low: 1.2695, close: 1.2702, volume: 20 },
    symbol: 'SAXO:GBPUSD',
    positions: [gbpPos],
    pendingOrders: [],
    friction: gbpFriction,
  });
  assert.equal(gbpStep.newlyClosed.length, 1);
  assert.equal(gbpStep.newlyClosed[0].exitReason, 'tp');
  assert.equal(gbpStep.newlyClosed[0].exitPrice, 1.2700);
  // Gross = (1.27493 - 1.2700) * 100,000 * 1.0 = $493.00, commission = $3.50 => net = $489.50
  assert.ok(Math.abs(gbpStep.newlyClosed[0].commissionUsd - 3.5) < 1e-6);
  assert.ok(Math.abs(gbpStep.newlyClosed[0].pnlUsd - 489.5) < 0.01);
});

