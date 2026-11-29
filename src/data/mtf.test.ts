import test from 'node:test';
import assert from 'node:assert/strict';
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
import { Candle } from './types';

test('strict no look-ahead MTF aggregator never leaks future highs, lows, or closes into 4H candle', () => {
  // Construct 4 one-hour-span 1m candles inside a single 4H bucket [0..14400)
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
  // XAU/USD: 1 lot = 100 oz, $1 move = $100/lot. Risking $100 with $2.00 stop (20 pips) => 0.50 lots
  const xau = calculatePositionSize({
    symbol: 'OANDA:XAUUSD',
    accountBalance: 10000,
    riskMode: 'percent',
    riskValue: 1, // $100
    entryPrice: 2650.0,
    stopLossPrice: 2648.0,
  });
  assert.equal(xau.lots, 0.5);
  assert.equal(xau.stopDistancePips, 20);

  // EUR/USD: 1 lot = 100,000 units, 1 pip (0.0001) = $10/lot. Risking $200 with 20 pip stop => 1.00 lot
  const eur = calculatePositionSize({
    symbol: 'EURUSD',
    accountBalance: 10000,
    riskMode: 'fixed',
    riskValue: 200,
    entryPrice: 1.06000,
    stopLossPrice: 1.05800,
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
      { time: '2026-11-20T10:00:00Z', volume: 99, mid: { o: '152.100', h: '152.300', l: '152.000', c: '152.250' } },
    ],
  });
  const r3 = parseHistoricalData(oandaJson);
  assert.equal(r3.format, 'oanda_json');
  assert.equal(r3.candles[0].close, 152.25);
});

test('3-year Bar Replay supports all 9 timeframes at -2.5Y and -3Y with exact MTF no-look-ahead consistency', () => {
  const bounds = getDatasetTimeBounds('OANDA:XAUUSD');
  assert.equal(bounds.maxTime - bounds.minTime, 3 * 365 * 86400, 'Span must cover exact 3 full years (1,095 days)');

  // Test at -2.5 years (2024-05-14 14:37:00 UTC) across ALL 9 timeframes
  const ts25y = Math.floor(Date.UTC(2024, 4, 14, 14, 37, 0) / 1000);
  const allTfs = ['1m', '3m', '5m', '15m', '1H', '4H', '1D', '1W', '1M'] as const;
  const closes = new Map<string, number>();

  for (const tf of allTfs) {
    const candles = getChartCandles('OANDA:XAUUSD', tf, ts25y);
    assert.ok(candles.length >= 6, `${tf} should return populated history at -2.5Y (got ${candles.length})`);
    for (let i = 1; i < candles.length; i++) {
      assert.ok(candles[i].time > candles[i - 1].time, `${tf} timestamps must be strictly increasing`);
    }
    const last = candles[candles.length - 1];
    assert.ok(last.time <= ts25y, `${tf} last bar time must not exceed replayTimestamp`);
    closes.set(tf, last.close);
  }

  // Every single timeframe MUST have the exact same developing close at replayTimestamp (zero look-ahead)
  const expectedClose = closes.get('1m');
  for (const tf of allTfs) {
    assert.equal(closes.get(tf), expectedClose, `${tf} close must match 1m close at -2.5Y replayTimestamp`);
  }

  // Test exact -3Y start boundary (DATASET_START_TIME) still has warmup history & valid 1m/1D bars
  const at3y1m = getChartCandles('BTCUSD', '1m', DATASET_START_TIME);
  const at3y1d = getChartCandles('BTCUSD', '1D', DATASET_START_TIME);
  assert.ok(at3y1m.length > 1000, '1m at -3Y should include multi-day warmup window');
  assert.ok(at3y1d.length >= 50, '1D at -3Y should include warmup history for indicators');
  assert.equal(at3y1m[at3y1m.length - 1].close, at3y1d[at3y1d.length - 1].close);

  // Test execution bars across 15m step 2.5 years ago
  const execBars = getReplayExecutionBars('OANDA:XAUUSD', ts25y, ts25y + 900);
  assert.equal(execBars.length, 15, '15m step must return exact 15 one-minute execution bars');
  assert.equal(execBars[execBars.length - 1].time, ts25y + 900);

  // Live final bar anchors cleanly to DATASET_END_TIME & basePrice
  const live1d = getChartCandles('OANDA:XAUUSD', '1D');
  assert.ok(live1d.length >= 1150, '1D full history must exceed 3 full years');
  assert.equal(live1d[live1d.length - 1].close, 3668.5);
  assert.ok(DATASET_END_TIME > DATASET_START_TIME);
});

test('HistoricalDataGenerator supports all 6 instruments across 1m-1M with strict memory budget & lossless IDB packing', async () => {
  const {
    MAX_VIEWPORT_BARS,
    historicalDataGenerator,
  } = await import('./historicalGenerator');
  const { packCandles, unpackCandles } = await import('./db');
  const { INSTRUMENT_LIST } = await import('./instruments');
  const allTfs = ['1m', '3m', '5m', '15m', '1H', '4H', '1D', '1W', '1M'] as const;

  historicalDataGenerator.clearMemory();

  // Verify all 6 instruments across all 9 timeframes at a 2-year historical timestamp
  const ts2y = DATASET_END_TIME - 2 * 365 * 86400;
  for (const inst of INSTRUMENT_LIST) {
    const c1m = historicalDataGenerator.getCandles(inst.id, '1m', ts2y);
    assert.ok(c1m.length >= 1000, `${inst.id} 1m should have rich intraday bars at -2Y`);
    const expectedClose = c1m[c1m.length - 1].close;

    for (const tf of allTfs) {
      const bars = historicalDataGenerator.getCandles(inst.id, tf, ts2y);
      assert.ok(bars.length > 0, `${inst.id} ${tf} must return bars`);
      assert.ok(bars.length <= MAX_VIEWPORT_BARS, `${inst.id} ${tf} must respect MAX_VIEWPORT_BARS`);
      assert.equal(bars[bars.length - 1].close, expectedClose, `${inst.id} ${tf} close must equal 1m close`);
    }
  }

  // Verify strict RAM ceiling is respected across all 6 instruments
  const statsBefore = historicalDataGenerator.getMemoryStats();
  assert.ok(statsBefore.estimatedBytes <= statsBefore.maxBudgetBytes, 'Cache bytes must stay within budget');
  assert.equal(statsBefore.masterSymbolsLoaded, 6, 'All 6 master 1D skeletons loaded');

  historicalDataGenerator.pruneMemory(0.25);
  const statsPruned = historicalDataGenerator.getMemoryStats();
  assert.ok(statsPruned.estimatedBytes <= statsBefore.estimatedBytes, 'Prune must reduce or maintain memory');

  // Verify dynamic lookback expansion & sliding window on 1m
  const default1m = historicalDataGenerator.getCandles('EURUSD', '1m', null, undefined, { lookbackDays: 3 });
  const expanded1m = historicalDataGenerator.getCandles('EURUSD', '1m', null, undefined, { lookbackDays: 8 });
  assert.ok(expanded1m.length > default1m.length, 'Expanding lookbackDays should prepend older bars');
  assert.ok(expanded1m[0].time < default1m[0].time, 'Expanded window should start earlier in history');
  assert.equal(
    expanded1m[expanded1m.length - 1].time,
    default1m[default1m.length - 1].time,
    'Expanded window preserves exact latest bar'
  );

  // Verify compact Float64Array packing for IndexedDB is 100% lossless
  const sample = default1m.slice(0, 250);
  const packed = packCandles(sample);
  assert.equal(packed.byteLength, sample.length * 6 * 8, 'Compact buffer must be exactly 48 bytes per candle');
  const unpacked = unpackCandles(packed);
  assert.deepEqual(unpacked, sample, 'packCandles/unpackCandles round-trip must be lossless');
});

test('correlated Brownian bridge produces realistic smooth candles without flat clamped ceilings or barcode spikes', () => {
  // Check EUR/USD 15m around Nov 19, 2025 (exact date from user screenshot!)
  const nov2025 = Math.floor(Date.UTC(2025, 10, 19, 6, 15, 0) / 1000);
  const bars = getChartCandles('EURUSD', '15m', nov2025);
  assert.ok(bars.length >= 100, 'Should return rich 15m history for EURUSD Nov 2025');

  // Verify no flat artificial ceiling (never > 4 bars sharing exact max high in a 40-bar window)
  const tail = bars.slice(-60);
  const maxHigh = Math.max(...tail.map((b) => b.high));
  const atMaxCount = tail.filter((b) => Math.abs(b.high - maxHigh) < 1e-6).length;
  assert.ok(atMaxCount <= 4, `Should not clamp many candles at exact ceiling (found ${atMaxCount})`);

  // Verify consecutive candle continuity (next open == prev close) & realistic bar range (no 10x whipsaws)
  const ranges = tail.map((b) => b.high - b.low);
  const avgRange = ranges.reduce((a, b) => a + b, 0) / ranges.length;
  assert.ok(avgRange > 0, 'Average bar range must be positive');
  for (let i = 1; i < tail.length; i++) {
    assert.equal(tail[i].open, tail[i - 1].close, 'Consecutive 15m candles must be price-continuous');
    assert.ok(tail[i].high >= Math.max(tail[i].open, tail[i].close), 'OHLC high invariant');
    assert.ok(tail[i].low <= Math.min(tail[i].open, tail[i].close), 'OHLC low invariant');
  }
});

test('registerRealMarketData reconciles real 1D/1H bars with zero-look-ahead MTF parity & weekend snapping', async () => {
  const {
    historicalDataGenerator,
    registerRealMarketData,
    snapTimestampToAvailableData,
  } = await import('./historicalGenerator');

  // Construct synthetic "real" 5-day Mon-Fri market daily + hourly feed for EURUSD
  const monStart = Math.floor(Date.UTC(2025, 0, 6, 0, 0, 0) / 1000); // Monday Jan 6, 2025
  const daily: Candle[] = [];
  const hourly: Candle[] = [];
  let price = 1.08000;
  for (let d = 0; d < 12; d++) {
    const dayTime = monStart + d * 86400;
    const dow = new Date(dayTime * 1000).getUTCDay();
    if (dow === 0 || dow === 6) continue; // Skip Sat/Sun just like real FX/equities!
    const dayOpen = price;
    let dayHigh = dayOpen;
    let dayLow = dayOpen;
    for (let h = 0; h < 24; h++) {
      const hOpen = price;
      const delta = ((d * 24 + h) % 5 === 0 ? -0.0004 : 0.0003);
      const hClose = Number((hOpen + delta).toFixed(5));
      const hHigh = Number((Math.max(hOpen, hClose) + 0.0002).toFixed(5));
      const hLow = Number((Math.min(hOpen, hClose) - 0.0002).toFixed(5));
      hourly.push({ time: dayTime + h * 3600, open: hOpen, high: hHigh, low: hLow, close: hClose, volume: 1000 });
      dayHigh = Math.max(dayHigh, hHigh);
      dayLow = Math.min(dayLow, hLow);
      price = hClose;
    }
    daily.push({ time: dayTime, open: dayOpen, high: dayHigh, low: dayLow, close: price, volume: 24000 });
  }

  const meta = registerRealMarketData('EURUSD', daily, hourly, 'yahoo');
  assert.ok(meta, 'registerRealMarketData should return metadata');
  assert.equal(meta.dailyCount, daily.length);
  assert.equal(meta.hourlyCount, hourly.length);

  // Pick Wednesday 14:30 UTC -> verify 1m, 15m, 1H, 4H, 1D closes match 100% (no look-ahead)
  const wedTs = Math.floor(Date.UTC(2025, 0, 8, 14, 30, 0) / 1000);
  const c1m = getChartCandles('EURUSD', '1m', wedTs);
  const c15m = getChartCandles('EURUSD', '15m', wedTs);
  const c1h = getChartCandles('EURUSD', '1H', wedTs);
  const c4h = getChartCandles('EURUSD', '4H', wedTs);
  const c1d = getChartCandles('EURUSD', '1D', wedTs);

  const expectedClose = c1m[c1m.length - 1].close;
  assert.equal(c15m[c15m.length - 1].close, expectedClose);
  assert.equal(c1h[c1h.length - 1].close, expectedClose);
  assert.equal(c4h[c4h.length - 1].close, expectedClose);
  assert.equal(c1d[c1d.length - 1].close, expectedClose);

  // Pick Saturday Jan 11 12:00 UTC -> should snap cleanly to Friday Jan 10 last bar!
  const satTs = Math.floor(Date.UTC(2025, 0, 11, 12, 0, 0) / 1000);
  const snapped = snapTimestampToAvailableData('EURUSD', satTs);
  assert.ok(snapped < satTs, 'Saturday timestamp must snap back to prior Friday trading session');
  assert.equal(new Date(snapped * 1000).getUTCDay(), 5, 'Snapped day should be Friday');

  // Clean up test state so other tests remain isolated
  historicalDataGenerator.clearMemory();
});



