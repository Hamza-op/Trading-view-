import { Candle, SymbolId, Timeframe } from './types';
import { INSTRUMENTS, TIMEFRAME_SECONDS } from './instruments';
import { aggregateCandlesByTimeframe } from './replayHelpers';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic OHLCV fixture generator strictly for unit tests (`*.test.ts`).
 * Never imported by production application code.
 */
export function makeTestCandles(
  symbol: SymbolId,
  timeframe: Timeframe,
  count = 600,
  startSec = 1735689600 // 2025-01-01T00:00:00Z
): Candle[] {
  const spec = INSTRUMENTS[symbol];
  const step = TIMEFRAME_SECONDS[timeframe];
  const seed =
    symbol.split('').reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 2166136261) ^
    step;
  const rng = mulberry32(seed);
  const factor = Math.pow(10, spec.decimals);
  const round = (v: number) => Math.round(v * factor) / factor;

  const baseVol = Math.max(spec.tickSize * 20, spec.basePrice * 0.0022 * Math.sqrt(step / 900));
  const candles: Candle[] = [];
  let price = spec.basePrice;

  for (let i = 0; i < count; i++) {
    const regime = Math.sin(i / 48) * 0.35 + Math.cos(i / 17) * 0.2;
    const isImpulse = i % 37 === 12 || i % 53 === 29;
    const impulseDir = (i % 74 === 12 ? 1 : -1);
    const shock = isImpulse ? impulseDir * (3.2 + rng() * 1.4) : (rng() - 0.5) * 2.4;
    const open = round(price);
    const delta = baseVol * (shock + regime * 0.45);
    const close = round(Math.max(spec.tickSize * 10, open + delta));
    const upperWick = isImpulse ? baseVol * 0.08 : baseVol * (0.15 + rng() * 1.15);
    const lowerWick = isImpulse ? baseVol * 0.08 : baseVol * (0.15 + rng() * 1.15);
    const high = round(Math.max(open, close) + upperWick);
    const low = round(Math.max(spec.tickSize, Math.min(open, close) - lowerWick));
    const volume = Math.round((isImpulse ? 320 : 80) + rng() * 450 + Math.abs(delta / baseVol) * 200);

    candles.push({
      time: startSec + i * step,
      open,
      high,
      low,
      close,
      volume,
    });
    price = close;
  }

  return candles;
}

/**
 * Generates a contiguous 1m test fixture series and optionally aggregates it with zero look-ahead.
 */
export function makeTest1mSeries(
  symbol: SymbolId,
  minutes = 3000,
  startSec = 1735689600
): Candle[] {
  return makeTestCandles(symbol, '1m', minutes, startSec);
}

export function aggregateTestCandles(
  bars1m: Candle[],
  tf: Timeframe,
  asOf?: number | null,
  symbol?: SymbolId
): Candle[] {
  const sliced = asOf != null ? bars1m.filter((b) => b.time <= asOf) : bars1m;
  return aggregateCandlesByTimeframe(sliced, tf, symbol);
}
