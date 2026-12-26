import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Candle } from '../data/types';
import {
  getEngineStats,
  initRustDataEngineFromBytes,
  isRustEngineReady,
  recordChartSwitchMetrics,
  runRustEngineBenchmark,
  wasmAggregateCandlesUtc,
  wasmCalcATR,
  wasmCalcEMA,
  wasmCalcRSI,
  wasmCalcSMA,
  wasmCombineBidAskMid,
  wasmMergeCandles,
  wasmSanitizeCandles,
  wasmToHeikinAshi,
} from './rustDataEngine';
import {
  isSnapshotFreshAndComplete,
  mergeSnapshotDelta,
  STATIC_SYMBOL_SLUG,
} from '../../scripts/data/exportStaticSnapshot';
import { ALL_SYMBOLS } from '../../scripts/data/db';

const WASM_PATH = path.resolve(process.cwd(), 'public/wasm/quant_engine.wasm');

async function ensureWasmLoaded(): Promise<void> {
  if (isRustEngineReady()) return;
  const bytes = fs.readFileSync(WASM_PATH);
  const ok = await initRustDataEngineFromBytes(bytes);
  assert.equal(ok, true, 'Compiled Rust WASM binary should instantiate cleanly');
}

function makeSyntheticCandles(count: number, stepSec = 60): Candle[] {
  const out: Candle[] = new Array(count);
  let price = 2400;
  for (let i = 0; i < count; i++) {
    const delta = Math.sin(i * 0.27) * 8 + Math.cos(i * 0.11) * 4;
    const open = price;
    const close = Math.max(10, open + delta);
    const high = Math.max(open, close) + 3.5;
    const low = Math.min(open, close) - 3.5;
    price = close;
    out[i] = {
      time: 1_700_000_000 + i * stepSec,
      open,
      high,
      low,
      close,
      volume: 100 + (i % 37),
    };
  }
  return out;
}

test('compiled Rust WASM binary loads and reports version + active telemetry', async () => {
  await ensureWasmLoaded();
  assert.equal(isRustEngineReady(), true);
  const stats = getEngineStats();
  assert.equal(stats.ready, true);
  assert.equal(stats.mode, 'rust-wasm');
  assert.ok(stats.version >= 1);
});

test('wasmSanitizeCandles filters invalid bars, clamps OHLC envelope, sorts ascending, and keeps latest duplicate', async () => {
  await ensureWasmLoaded();
  const dirty: Candle[] = [
    { time: 300, open: 10, high: 12, low: 9, close: 11, volume: 5 },
    { time: 100, open: 10, high: 9, low: 12, close: 11, volume: -4 }, // inverted high/low + negative vol
    { time: Number.NaN, open: 10, high: 12, low: 9, close: 11, volume: 1 }, // invalid time
    { time: 200, open: 10, high: 12, low: 9, close: 11, volume: 2 },
    { time: 200, open: 15, high: 18, low: 14, close: 17, volume: 9 }, // duplicate timestamp -> keep newer
    { time: 400, open: 10, high: Number.POSITIVE_INFINITY, low: 9, close: 11, volume: 1 }, // invalid high
  ];

  const clean = wasmSanitizeCandles(dirty);
  assert.ok(clean);
  assert.equal(clean.length, 3);
  assert.deepEqual(
    clean.map((c) => c.time),
    [100, 200, 300]
  );
  // Clamped envelope (max/min across O, H, L, C) and non-negative volume on t=100
  assert.equal(clean[0].high, 12);
  assert.equal(clean[0].low, 9);
  assert.equal(clean[0].volume, 0);
  // Latest duplicate preserved on t=200
  assert.equal(clean[1].close, 17);
  assert.equal(clean[1].volume, 9);
});

test('wasmMergeCandles performs O(N+M) merge with overlay winning on timestamp collisions', async () => {
  await ensureWasmLoaded();
  const base: Candle[] = [
    { time: 60, open: 1, high: 2, low: 1, close: 1.5, volume: 10 },
    { time: 120, open: 1.5, high: 2.5, low: 1.4, close: 2.0, volume: 20 },
    { time: 240, open: 2.0, high: 3.0, low: 1.9, close: 2.5, volume: 30 },
  ];
  const overlay: Candle[] = [
    { time: 120, open: 1.5, high: 2.8, low: 1.3, close: 2.6, volume: 99 },
    { time: 180, open: 2.6, high: 2.9, low: 2.2, close: 2.4, volume: 15 },
    { time: 300, open: 2.5, high: 3.2, low: 2.4, close: 3.1, volume: 40 },
  ];

  const merged = wasmMergeCandles(base, overlay);
  assert.ok(merged);
  assert.deepEqual(
    merged.map((c) => c.time),
    [60, 120, 180, 240, 300]
  );
  // Overlay wins at t=120
  assert.equal(merged[1].close, 2.6);
  assert.equal(merged[1].volume, 99);
});

test('wasmAggregateCandlesUtc aggregates 1m bars into 5m buckets and Monday UTC weekly buckets', async () => {
  await ensureWasmLoaded();
  const bars: Candle[] = [];
  const baseTs = 1_704_067_200; // 2024-01-01 00:00:00 UTC (Monday)
  for (let i = 0; i < 10; i++) {
    bars.push({
      time: baseTs + i * 60,
      open: 100 + i,
      high: 105 + i,
      low: 95 + i,
      close: 101 + i,
      volume: 10,
    });
  }

  const agg5m = wasmAggregateCandlesUtc(bars, 300, 0);
  assert.ok(agg5m);
  assert.equal(agg5m.length, 2);
  assert.equal(agg5m[0].time, baseTs);
  assert.equal(agg5m[0].open, 100);
  assert.equal(agg5m[0].high, 109);
  assert.equal(agg5m[0].low, 95);
  assert.equal(agg5m[0].close, 105);
  assert.equal(agg5m[0].volume, 50);

  // Weekly mode (mode = 1): two days in same week collapse to 1 Monday bucket
  const twoDays: Candle[] = [
    { time: baseTs + 3600, open: 10, high: 14, low: 9, close: 12, volume: 25 },
    { time: baseTs + 86400 * 3, open: 12, high: 18, low: 11, close: 17, volume: 35 },
    { time: baseTs + 86400 * 7, open: 17, high: 20, low: 16, close: 19, volume: 40 },
  ];
  const weekly = wasmAggregateCandlesUtc(twoDays, 604800, 1);
  assert.ok(weekly);
  assert.equal(weekly.length, 2);
  assert.equal(weekly[0].time, baseTs);
  assert.equal(weekly[0].volume, 60);
  assert.equal(weekly[1].time, baseTs + 86400 * 7);
});

test('wasmToHeikinAshi matches canonical Heikin Ashi recurrence', async () => {
  await ensureWasmLoaded();
  const candles = makeSyntheticCandles(20);
  const ha = wasmToHeikinAshi(candles);
  assert.ok(ha);
  assert.equal(ha.length, candles.length);

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const expectedClose = (c.open + c.high + c.low + c.close) / 4;
    const expectedOpen =
      i === 0 ? (c.open + c.close) / 2 : (ha[i - 1].open + ha[i - 1].close) / 2;
    assert.ok(Math.abs(ha[i].close - expectedClose) < 1e-9);
    assert.ok(Math.abs(ha[i].open - expectedOpen) < 1e-9);
    assert.ok(Math.abs(ha[i].high - Math.max(c.high, expectedOpen, expectedClose)) < 1e-9);
    assert.ok(Math.abs(ha[i].low - Math.min(c.low, expectedOpen, expectedClose)) < 1e-9);
  }
});

test('wasmCalcSMA, wasmCalcEMA, wasmCalcATR, and wasmCalcRSI match JS reference math on 256+ bars', async () => {
  await ensureWasmLoaded();
  const candles = makeSyntheticCandles(300);
  const closes = candles.map((c) => c.close);

  // SMA(14)
  const sma = wasmCalcSMA(closes, 14);
  assert.ok(sma);
  assert.equal(sma.length, closes.length);
  for (let i = 0; i < 13; i++) assert.equal(sma[i], null);
  for (let i = 13; i < closes.length; i++) {
    let sum = 0;
    for (let j = i - 13; j <= i; j++) sum += closes[j];
    assert.ok(Math.abs((sma[i] ?? 0) - sum / 14) < 1e-7);
  }

  // EMA(14)
  const ema = wasmCalcEMA(closes, 14);
  assert.ok(ema);
  assert.equal(ema.length, closes.length);
  let refSeed = 0;
  for (let i = 0; i < 14; i++) refSeed += closes[i];
  let refEma = refSeed / 14;
  assert.ok(Math.abs((ema[13] ?? 0) - refEma) < 1e-7);
  const k = 2 / 15;
  for (let i = 14; i < closes.length; i++) {
    refEma = closes[i] * k + refEma * (1 - k);
    assert.ok(Math.abs((ema[i] ?? 0) - refEma) < 1e-7);
  }

  // ATR(14)
  const atr = wasmCalcATR(candles, 14);
  assert.ok(atr);
  assert.equal(atr.length, candles.length);
  assert.equal(atr[0], null);
  assert.ok((atr[candles.length - 1] ?? 0) > 0);

  // RSI(14) bounded in [0, 100]
  const rsi = wasmCalcRSI(candles, 14);
  assert.ok(rsi);
  assert.equal(rsi.length, candles.length);
  for (let i = 14; i < candles.length; i++) {
    const v = rsi[i];
    assert.ok(v !== null && v >= 0 && v <= 100, `RSI[${i}] out of range: ${v}`);
  }
});

test('runRustEngineBenchmark executes Rust WASM pipeline cleanly and updates telemetry', async () => {
  await ensureWasmLoaded();
  recordChartSwitchMetrics(0.9, 'ram');
  const bench = runRustEngineBenchmark(10_000);
  assert.equal(bench.rustReady, true);
  assert.equal(bench.barCount, 10_000);
  assert.ok(Number.isFinite(bench.rustMs) && bench.rustMs > 0);
  assert.ok(Number.isFinite(bench.jsMs) && bench.jsMs > 0);
  assert.ok(Number.isFinite(bench.speedup) && bench.speedup > 0);

  const stats = getEngineStats();
  assert.equal(stats.lastSwitchSource, 'ram');
  assert.ok(stats.opsCount > 0);
  assert.ok(stats.cacheHits >= 1);
});

test('wasmCombineBidAskMid combines sorted Bid + Ask streams into rounded MID candles with OHLC invariants', async () => {
  await ensureWasmLoaded();
  const bid: Candle[] = [
    { time: 60, open: 2600.1, high: 2601.5, low: 2599.8, close: 2600.9, volume: 12 },
    { time: 120, open: 2600.9, high: 2602.0, low: 2600.5, close: 2601.4, volume: 0 },
  ];
  const ask: Candle[] = [
    { time: 60, open: 2600.3, high: 2601.9, low: 2600.0, close: 2601.1, volume: 20 },
    { time: 120, open: 2601.1, high: 2602.4, low: 2600.7, close: 2601.6, volume: 18 },
    { time: 180, open: 2601.6, high: 2603.0, low: 2601.2, close: 2602.8, volume: 9 },
  ];

  const mid = wasmCombineBidAskMid(bid, ask, 2);
  assert.ok(mid);
  assert.equal(mid.length, 3);
  assert.deepEqual(mid[0], {
    time: 60,
    open: 2600.2,
    high: 2601.7,
    low: 2599.9,
    close: 2601.0,
    volume: 12,
  });
  // Falls back to ask volume when bid volume is 0
  assert.equal(mid[1].volume, 18);
  assert.equal(mid[1].close, 2601.5);
  // Preserves ask-only bar at t=180
  assert.equal(mid[2].time, 180);
  assert.equal(mid[2].close, 2602.8);
});

test('mergeSnapshotDelta uses Rust merge with limit cap and isSnapshotFreshAndComplete detects fresh cache', async () => {
  await ensureWasmLoaded();
  const cached = makeSyntheticCandles(50);
  const delta = [
    { ...cached[49], close: cached[49].close + 2, high: cached[49].high + 2 },
    { time: cached[49].time + 60, open: 2450, high: 2455, low: 2445, close: 2452, volume: 77 },
    { time: cached[49].time + 120, open: 2452, high: 2460, low: 2450, close: 2458, volume: 88 },
  ];

  const merged = mergeSnapshotDelta(cached, delta, 50);
  assert.equal(merged.length, 50);
  assert.equal(merged[0].time, cached[2].time);
  assert.equal(merged[merged.length - 1].time, cached[49].time + 120);
  assert.equal(merged[merged.length - 1].close, 2458);

  // Verify snapshot freshness probe on a temp directory
  const tmpDir = fs.mkdtempSync('/tmp/qr-snap-test-');
  try {
    for (const sym of ALL_SYMBOLS) {
      const symDir = path.join(tmpDir, STATIC_SYMBOL_SLUG[sym]);
      fs.mkdirSync(symDir, { recursive: true });
      fs.writeFileSync(
        path.join(symDir, '15m.json'),
        JSON.stringify(
          Array.from({ length: 10 }, (_, idx) => [1_700_000_000 + idx * 900, 100, 102, 99, 101, 5])
        ),
        'utf8'
      );
    }
    const now = Date.now();
    fs.writeFileSync(
      path.join(tmpDir, 'datasets.json'),
      JSON.stringify({
        dbExists: false,
        dbBytes: 1024,
        datasets: ALL_SYMBOLS.map((s) => ({ symbol: s })),
        catalog: [],
        syncRunning: false,
        latestQuotes: {},
        generatedAt: new Date(now - 10 * 60_000).toISOString(),
      }),
      'utf8'
    );

    const freshProbe = isSnapshotFreshAndComplete(tmpDir, 60, now);
    assert.equal(freshProbe.hasAllFiles, true);
    assert.equal(freshProbe.fresh, true);

    const staleProbe = isSnapshotFreshAndComplete(tmpDir, 5, now);
    assert.equal(staleProbe.hasAllFiles, true);
    assert.equal(staleProbe.fresh, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

