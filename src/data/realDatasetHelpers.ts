import { Candle, SymbolId, Timeframe } from './types';
import { TIMEFRAME_SECONDS } from './instruments';
import { aggregateCandlesByTimeframe } from './replayHelpers';

export const REPLAY_HISTORY_YEARS = 3;
export const MAX_VIEWPORT_BARS = 14_000;

export const DEFAULT_LOOKBACK_DAYS: Record<Timeframe, number> = {
  '1m': 3,
  '3m': 7,
  '5m': 12,
  '15m': 25,
  '30m': 45,
  '1H': 90,
  '4H': 365,
  '1D': 1156,
  '1W': 1156,
  '1M': 1156,
};

const SYMBOL_TIME_BOUNDS = new Map<SymbolId, { minTime: number; maxTime: number }>();

export function registerRealDatasetBounds(symbol: SymbolId, minTime: number, maxTime: number): void {
  SYMBOL_TIME_BOUNDS.set(symbol, { minTime, maxTime });
}

export function getDatasetTimeBounds(
  symbol: SymbolId,
  customCandles?: Candle[]
): { minTime: number; maxTime: number } {
  if (customCandles && customCandles.length > 0) {
    return {
      minTime: customCandles[0].time,
      maxTime: customCandles[customCandles.length - 1].time,
    };
  }
  const realBounds = SYMBOL_TIME_BOUNDS.get(symbol);
  if (realBounds) return realBounds;
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    minTime: nowSec - REPLAY_HISTORY_YEARS * 365 * 86400,
    maxTime: nowSec,
  };
}

/**
 * Strict Zero-Look-Ahead multi-timeframe candle aggregator.
 * Truncates input bars strictly at `<= replayTimestamp` before bucketing so higher
 * timeframes NEVER leak future highs, lows, or closes.
 */
export function aggregateCandlesNoLookAhead(
  sourceCandles: Candle[],
  timeframe: Timeframe,
  replayTimestamp?: number | null,
  symbol?: SymbolId
): Candle[] {
  if (sourceCandles.length === 0) return [];
  const filtered =
    replayTimestamp != null
      ? sourceCandles.filter((c) => c.time <= replayTimestamp)
      : sourceCandles;
  if (filtered.length === 0) return [];
  return aggregateCandlesByTimeframe(filtered, timeframe, symbol);
}

/**
 * Returns aggregated candles strictly from a user-imported custom dataset.
 * Returns `[]` if no imported dataset is provided (real server data is fetched via `marketClient`).
 */
export function getImportedChartCandles(
  symbol: SymbolId,
  timeframe: Timeframe,
  replayTimestamp?: number | null,
  customCandles?: Candle[],
  maxBars = MAX_VIEWPORT_BARS
): Candle[] {
  if (!customCandles || customCandles.length === 0) return [];
  const sorted =
    customCandles.length > 1 && customCandles[0].time > customCandles[customCandles.length - 1].time
      ? [...customCandles].sort((a, b) => a.time - b.time)
      : customCandles;

  const filtered =
    replayTimestamp != null ? sorted.filter((c) => c.time <= replayTimestamp) : sorted;
  if (filtered.length === 0) return [];

  let nativeSpan = TIMEFRAME_SECONDS['1m'];
  if (filtered.length >= 2) {
    const sampleStep = Math.min(20, filtered.length - 1);
    let minDiff = Infinity;
    for (let i = 1; i <= sampleStep; i++) {
      const d = filtered[i].time - filtered[i - 1].time;
      if (d > 0 && d < minDiff) minDiff = d;
    }
    if (Number.isFinite(minDiff)) nativeSpan = minDiff;
  }

  const targetSpan = TIMEFRAME_SECONDS[timeframe];
  const result =
    targetSpan <= nativeSpan
      ? filtered
      : aggregateCandlesByTimeframe(filtered, timeframe, symbol);

  return result.length > maxBars ? result.slice(result.length - maxBars) : result;
}

/**
 * Returns execution bars strictly inside `(fromExclusive, toInclusive]` from an imported dataset.
 */
export function getImportedReplayExecutionBars(
  fromExclusive: number,
  toInclusive: number,
  customCandles?: Candle[]
): Candle[] {
  if (!customCandles || customCandles.length === 0 || toInclusive <= fromExclusive) return [];
  const out: Candle[] = [];
  for (let i = 0; i < customCandles.length; i++) {
    const c = customCandles[i];
    if (c.time > fromExclusive && c.time <= toInclusive) out.push(c);
  }
  return out;
}

/**
 * Snaps a requested replay timestamp onto the nearest available bar in an imported dataset.
 */
export function snapTimestampToAvailableData(
  symbol: SymbolId,
  targetTs: number,
  customCandles?: Candle[]
): number {
  const bounds = getDatasetTimeBounds(symbol, customCandles);
  const clamped = Math.max(bounds.minTime, Math.min(bounds.maxTime, Math.floor(targetTs)));
  if (!customCandles || customCandles.length === 0) {
    return Math.floor(clamped / 60) * 60;
  }
  let lo = 0;
  let hi = customCandles.length - 1;
  let bestIdx = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (customCandles[mid].time <= clamped) {
      bestIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return customCandles[bestIdx].time;
}
