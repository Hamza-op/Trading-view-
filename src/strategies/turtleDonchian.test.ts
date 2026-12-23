import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Candle, SymbolId, Timeframe } from '../data/types';
import { makeTestCandles } from '../data/testFixtures';
import { calcATR, calcDonchianChannel, calcSMA } from '../indicators/calculations';
import { getDefaultFriction } from '../backtest/broker';
import { computePerformanceAnalytics } from '../backtest/analytics';
import { BUILT_IN_STRATEGIES, runAutomatedStrategy } from '../backtest/strategyRunner';
import {
  TURTLE_MARKET_PRESETS,
  TURTLE_STRATEGY_ID,
  buildTurtleChartOverlays,
  getTurtleMarketPreset,
  runTurtleSignalEngine,
  turtleConfigToParamMap,
} from './turtleDonchian';

function makeCandles(closes: number[], spread = 1): Candle[] {
  return closes.map((c, idx) => ({
    time: 1_700_000_000 + idx * 3600,
    open: c - spread * 0.25,
    high: c + spread,
    low: c - spread,
    close: c,
    volume: 100 + idx,
  }));
}

function loadRealMarketCandlesIfPresent(dir: string, tf: Timeframe): Candle[] | null {
  const filePath = path.join(process.cwd(), 'public', 'market-data', dir, `${tf}.json`);
  if (!fs.existsSync(filePath)) return null;
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as number[][];
  return raw.map(([time, open, high, low, close, volume]) => ({
    time,
    open,
    high,
    low,
    close,
    volume,
  }));
}

test('shifted Donchian channel excludes current candle i and allows breakout trigger', () => {
  const closes = Array.from({ length: 25 }, (_, i) => 100 + (i < 20 ? (i % 3) * 0.5 : i === 20 ? 10 : 8));
  const candles = makeCandles(closes, 1);
  // Make bar 20 close strictly above prior 20-bar high (max of bars 0..19 is 102)
  candles[20] = {
    time: candles[20].time,
    open: 101,
    high: 112,
    low: 100.5,
    close: 110,
    volume: 500,
  };

  const shifted = calcDonchianChannel(candles, 20, true);
  assert.equal(shifted.upper[19], null);
  assert.equal(shifted.lower[19], null);
  // Bar 20 upper must be max high of bars 0..19 (= 102), NOT bar 20's high (112)
  assert.equal(shifted.upper[20], 102);
  assert.ok(candles[20].close > shifted.upper[20]!, 'close[20] must break shifted upper[20]');

  // Bar 21 upper now includes bar 20's high (112)
  assert.equal(shifted.upper[21], 112);

  // Unshifted would fail breakout because bar 20 high (112) >= bar 20 close (110)
  const unshifted = calcDonchianChannel(candles, 20, false);
  assert.equal(unshifted.upper[20], 112);
});

test('200 SMA and 14-period Wilder ATR match analytical values', () => {
  const closes = Array.from({ length: 210 }, (_, i) => 100 + i);
  const candles = closes.map((c, idx) => ({
    time: 1_700_000_000 + idx * 86400,
    open: c - 0.5,
    high: c + 1,
    low: c - 1,
    close: c,
    volume: 1000,
  }));

  const sma = calcSMA(closes, 200);
  assert.equal(sma[198], null);
  // Mean of 100..299 = 199.5
  assert.equal(sma[199], 199.5);
  assert.equal(sma[200], 200.5);

  const atr = calcATR(candles, 14);
  assert.equal(atr[12], null);
  assert.ok(atr[13] != null && Math.abs(atr[13]! - 2) < 1e-9);
  assert.ok(atr[209] != null && Math.abs(atr[209]! - 2) < 1e-9);
});

test('Turtle signal engine is strictly non-repainting (prefix invariance)', () => {
  const candles = makeTestCandles('OANDA:XAUUSD', '15m', 420);
  const full = runTurtleSignalEngine(candles, {
    entryPeriod: 20,
    exitPeriod: 10,
    smaPeriod: 200,
    atrPeriod: 14,
    atrMult: 2,
    longOnly: false,
    useAtrTrail: true,
  });

  const cutoff = 320;
  const prefix = runTurtleSignalEngine(candles.slice(0, cutoff), {
    entryPeriod: 20,
    exitPeriod: 10,
    smaPeriod: 200,
    atrPeriod: 14,
    atrMult: 2,
    longOnly: false,
    useAtrTrail: true,
  });

  const fullPrefixSignals = full.signals.filter((s) => s.index < cutoff);
  assert.deepEqual(prefix.signals, fullPrefixSignals);
  assert.deepEqual(prefix.trailingStop, full.trailingStop.slice(0, cutoff));
});

test('Long-Only Mode suppresses all SHORT signals and short trades', () => {
  // Build downtrend below 200 SMA that breaks 20-bar low
  const closes: number[] = [];
  for (let i = 0; i < 210; i++) closes.push(200);
  for (let i = 0; i < 30; i++) closes.push(200 - (i + 1) * 2);
  const candles = makeCandles(closes, 0.5);

  const both = runTurtleSignalEngine(candles, {
    entryPeriod: 20,
    exitPeriod: 10,
    smaPeriod: 200,
    atrPeriod: 14,
    atrMult: 2,
    longOnly: false,
    useAtrTrail: true,
  });
  assert.ok(
    both.signals.some((s) => s.kind === 'SHORT'),
    'Downtrend should trigger SHORT when longOnly is false'
  );

  const longOnly = runTurtleSignalEngine(candles, {
    entryPeriod: 20,
    exitPeriod: 10,
    smaPeriod: 200,
    atrPeriod: 14,
    atrMult: 2,
    longOnly: true,
    useAtrTrail: true,
  });
  assert.equal(
    longOnly.signals.filter((s) => s.kind === 'SHORT').length,
    0,
    'Long-Only Mode must emit zero SHORT signals'
  );
});

test('trailing stop is monotonic during open trades, null when flat, and exits on stop hit', () => {
  // Flat base above 200 SMA, then breakout up, rally, then sharp drop to hit trailing stop
  const closes: number[] = [];
  for (let i = 0; i < 205; i++) closes.push(100 + (i % 2 === 0 ? 0.2 : -0.2));
  for (let i = 0; i < 20; i++) closes.push(101 + i * 1.5); // rally to 129.5
  for (let i = 0; i < 15; i++) closes.push(129.5 - i * 3.0); // drop back down
  const candles = makeCandles(closes, 0.5);

  const res = runTurtleSignalEngine(candles, {
    entryPeriod: 20,
    exitPeriod: 10,
    smaPeriod: 200,
    atrPeriod: 14,
    atrMult: 2,
    longOnly: false,
    useAtrTrail: true,
  });

  const longEntry = res.signals.find((s) => s.kind === 'LONG');
  const firstExit = res.signals.find((s) => s.kind === 'EXIT');
  assert.ok(longEntry != null, 'Should enter LONG on upward Donchian breakout');
  assert.ok(firstExit != null && firstExit.index > longEntry!.index, 'Should exit after reversal');

  // Before entry, trailingStop must be null
  for (let i = 0; i < longEntry!.index; i++) {
    assert.equal(res.trailingStop[i], null);
  }
  // During open trade [longEntry.index .. firstExit.index], stop must never decrease
  for (let i = longEntry!.index + 1; i <= firstExit!.index; i++) {
    assert.ok(res.trailingStop[i] != null);
    assert.ok(
      res.trailingStop[i]! >= res.trailingStop[i - 1]! - 1e-9,
      'Long trailing stop must be monotonically non-decreasing'
    );
  }
  // After exit (when flat), trailingStop returns to null
  if (firstExit!.index + 1 < candles.length && res.signals.every((s) => s.index !== firstExit!.index + 1)) {
    assert.equal(res.trailingStop[firstExit!.index + 1], null);
  }

  const overlays = buildTurtleChartOverlays(
    candles,
    res.indicators,
    res.trailingStop,
    res.trailingStopSide,
    res.config
  );
  assert.equal(overlays.length, 4);
  const stopOverlay = overlays.find((o) => o.id === 'turtle_trailing_stop')!;
  assert.ok(stopOverlay.data.some((pt) => pt.value == null), 'Flat bars must emit WhitespaceData');
  assert.ok(stopOverlay.data.some((pt) => pt.value != null), 'Open-trade bars must emit stop values');
});

test('runAutomatedStrategy emits LONG/SHORT/EXIT markers aligned to candle times and 4 overlays', () => {
  const strat = BUILT_IN_STRATEGIES.find((s) => s.id === TURTLE_STRATEGY_ID);
  assert.ok(strat != null, 'Turtle Trend strategy must be registered in BUILT_IN_STRATEGIES');

  const candles = makeTestCandles('OANDA:XAUUSD', '15m', 800);
  const preset = getTurtleMarketPreset('OANDA:XAUUSD');
  const { result, error } = runAutomatedStrategy({
    strategy: strat!,
    symbol: 'OANDA:XAUUSD',
    timeframe: '15m',
    candles,
    startingBalance: 10000,
    friction: getDefaultFriction('OANDA:XAUUSD'),
    paramOverrides: turtleConfigToParamMap(preset.config),
  });

  assert.equal(error, undefined);
  assert.ok(result.trades.length > 0);
  assert.ok(result.markers.some((m) => m.label === 'LONG'));
  assert.ok(result.markers.some((m) => m.label === 'EXIT'));
  const candleTimes = new Set(candles.map((c) => c.time));
  for (const m of result.markers) {
    assert.ok(['LONG', 'SHORT', 'EXIT'].includes(m.label), `Unexpected marker label ${m.label}`);
    assert.ok(candleTimes.has(m.time), 'Marker timestamp must anchor to an exact candle timestamp');
  }
  assert.equal(result.overlays?.length, 4);
});

test('all market-calibrated presets execute cleanly across synthetic and local real datasets', () => {
  const strat = BUILT_IN_STRATEGIES.find((s) => s.id === TURTLE_STRATEGY_ID)!;
  const dirBySymbol: Record<SymbolId, string> = {
    'OANDA:XAUUSD': 'xauusd',
    XAGUSD: 'xagusd',
    USOIL: 'usoil',
    BTCUSD: 'btcusd',
    USTEC: 'ustec',
    US500: 'us500',
    US30: 'us30',
    DE30: 'de30',
    UK100: 'uk100',
    SPY: 'spy',
    VOO: 'voo',
    DIA: 'dia',
    AGG: 'agg',
    EURUSD: 'eurusd',
    USDJPY: 'usdjpy',
    NZDUSD: 'nzdusd',
    USDCAD: 'usdcad',
    USDCHF: 'usdchf',
    EURGBP: 'eurgbp',
  };

  for (const symbol of Object.keys(TURTLE_MARKET_PRESETS) as SymbolId[]) {
    const preset = getTurtleMarketPreset(symbol);
    const synthCandles = makeTestCandles(symbol, '15m', 800);
    const synthRun = runAutomatedStrategy({
      strategy: strat,
      symbol,
      timeframe: '15m',
      candles: synthCandles,
      startingBalance: 10000,
      friction: getDefaultFriction(symbol),
      paramOverrides: turtleConfigToParamMap(preset.config),
    });

    assert.equal(synthRun.error, undefined, `${symbol} preset should execute without error`);
    assert.ok(synthRun.result.trades.length > 0, `${symbol} preset should produce trades`);
    assert.equal(synthRun.result.overlays?.length, 4);
    if (preset.config.longOnly) {
      assert.equal(
        synthRun.result.trades.filter((t) => t.side === 'sell').length,
        0,
        `${symbol} Long-Only preset must take zero short trades`
      );
    }
    const synthStats = computePerformanceAnalytics(synthRun.result.trades, 10000);
    assert.ok(Number.isFinite(synthStats.netProfitUsd));

    const realCandles = loadRealMarketCandlesIfPresent(dirBySymbol[symbol], preset.recommendedTimeframe);
    if (realCandles) {
      const { result, error } = runAutomatedStrategy({
        strategy: strat,
        symbol,
        timeframe: preset.recommendedTimeframe,
        candles: realCandles,
        startingBalance: 10000,
        friction: getDefaultFriction(symbol),
        paramOverrides: turtleConfigToParamMap(preset.config),
      });
      assert.equal(error, undefined, `${symbol} real preset should execute without error`);
      assert.ok(result.trades.length > 0, `${symbol} real preset should produce trades`);
      if (preset.config.longOnly) {
        assert.equal(
          result.trades.filter((t) => t.side === 'sell').length,
          0,
          `${symbol} real Long-Only preset must take zero short trades`
        );
      }
      const stats = computePerformanceAnalytics(result.trades, 10000);
      assert.ok(
        Number.isFinite(stats.netProfitUsd),
        `${symbol} recommended TF should produce finite net P&L (${stats.netProfitUsd})`
      );
    }
  }
});
