import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  DATASET_END_TIME,
  DATASET_START_TIME,
  aggregateCandlesNoLookAhead,
  getBase1mCandles,
  getChartCandles,
  getDatasetTimeBounds,
  getReplayExecutionBars,
} from './historicalGenerator';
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
  const base1m = getBase1mCandles('OANDA:XAUUSD');
  const midCandle = base1m[Math.floor(base1m.length * 0.6)];
  const c5m = getChartCandles('OANDA:XAUUSD', '5m', midCandle.time);
  const c4h = getChartCandles('OANDA:XAUUSD', '4H', midCandle.time);
  const c1d = getChartCandles('OANDA:XAUUSD', '1D', midCandle.time);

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

test('synthetic demo generator supports all 10 timeframes (incl. 30m) with zero-look-ahead consistency', () => {
  const bounds = getDatasetTimeBounds('OANDA:XAUUSD');
  assert.equal(bounds.maxTime - bounds.minTime, 3 * 365 * 86400, 'Span must cover exact 3 full years (1,095 days)');

  const ts25y = DATASET_END_TIME - Math.floor(2.5 * 365 * 86400);
  const allTfs: Timeframe[] = ['1m', '3m', '5m', '15m', '30m', '1H', '4H', '1D', '1W', '1M'];
  const closes = new Map<string, number>();

  for (const tf of allTfs) {
    const candles = getChartCandles('OANDA:XAUUSD', tf, ts25y);
    assert.ok(candles.length >= 6, `${tf} should return populated history at -2.5Y`);
    for (let i = 1; i < candles.length; i++) {
      assert.ok(candles[i].time > candles[i - 1].time, `${tf} timestamps must be strictly increasing`);
    }
    const last = candles[candles.length - 1];
    assert.ok(last.time <= ts25y, `${tf} last bar time must not exceed replayTimestamp`);
    closes.set(tf, last.close);
  }

  const expectedClose = closes.get('1m');
  for (const tf of allTfs) {
    assert.equal(closes.get(tf), expectedClose, `${tf} close must match 1m close at replayTimestamp`);
  }

  const execBars = getReplayExecutionBars('OANDA:XAUUSD', ts25y, ts25y + 900);
  assert.equal(execBars.length, 15);
  assert.ok(DATASET_END_TIME > DATASET_START_TIME);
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
  const sample = getChartCandles('EURUSD', '15m').slice(0, 200);
  const packed = packCandles(sample);
  assert.equal(packed.byteLength, sample.length * 6 * 8);
  const unpacked = unpackCandles(packed);
  assert.deepEqual(unpacked, sample);
});
