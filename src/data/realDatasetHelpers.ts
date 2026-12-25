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

function findLastIndexAtOrBefore(candles: Candle[], ts: number): number {
  let lo = 0;
  let hi = candles.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (candles[mid].time <= ts) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

function findFirstIndexAfter(candles: Candle[], ts: number): number {
  let lo = 0;
  let hi = candles.length - 1;
  let best = candles.length;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (candles[mid].time > ts) {
      best = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return best;
}

function ensureAscending(candles: Candle[]): Candle[] {
  if (candles.length <= 1) return candles;
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].time < candles[i - 1].time) {
      return [...candles].sort((a, b) => a.time - b.time);
    }
  }
  return candles;
}

export function getDatasetTimeBounds(
  symbol: SymbolId,
  customCandles?: Candle[]
): { minTime: number; maxTime: number } {
  if (customCandles && customCandles.length > 0) {
    const first = customCandles[0].time;
    const last = customCandles[customCandles.length - 1].time;
    if (first <= last) {
      return { minTime: first, maxTime: last };
    }
    let minTime = first;
    let maxTime = first;
    for (let i = 1; i < customCandles.length; i++) {
      const t = customCandles[i].time;
      if (t < minTime) minTime = t;
      if (t > maxTime) maxTime = t;
    }
    return { minTime, maxTime };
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
  if (replayTimestamp == null) {
    return aggregateCandlesByTimeframe(sourceCandles, timeframe, symbol);
  }
  const sorted = ensureAscending(sourceCandles);
  const lastIdx = findLastIndexAtOrBefore(sorted, replayTimestamp);
  if (lastIdx < 0) return [];
  return aggregateCandlesByTimeframe(
    lastIdx === sorted.length - 1 ? sorted : sorted.slice(0, lastIdx + 1),
    timeframe,
    symbol
  );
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
  const sorted = ensureAscending(customCandles);

  const endExclusive =
    replayTimestamp != null ? findLastIndexAtOrBefore(sorted, replayTimestamp) + 1 : sorted.length;
  if (endExclusive <= 0) return [];

  let nativeSpan = TIMEFRAME_SECONDS['1m'];
  if (endExclusive >= 2) {
    const sampleStep = Math.min(20, endExclusive - 1);
    let minDiff = Infinity;
    for (let i = 1; i <= sampleStep; i++) {
      const d = sorted[i].time - sorted[i - 1].time;
      if (d > 0 && d < minDiff) minDiff = d;
    }
    if (Number.isFinite(minDiff)) nativeSpan = minDiff;
  }

  const targetSpan = TIMEFRAME_SECONDS[timeframe];
  if (targetSpan <= nativeSpan) {
    const startIdx = Math.max(0, endExclusive - maxBars);
    return sorted.slice(startIdx, endExclusive);
  }

  const filtered = endExclusive === sorted.length ? sorted : sorted.slice(0, endExclusive);
  const result = aggregateCandlesByTimeframe(filtered, timeframe, symbol);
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
  const sorted = ensureAscending(customCandles);
  const startIdx = findFirstIndexAfter(sorted, fromExclusive);
  if (startIdx >= sorted.length) return [];
  const out: Candle[] = [];
  for (let i = startIdx; i < sorted.length; i++) {
    const c = sorted[i];
    if (c.time > toInclusive) break;
    out.push(c);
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
  const sorted = ensureAscending(customCandles);
  const bestIdx = findLastIndexAtOrBefore(sorted, clamped);
  return sorted[Math.max(0, bestIdx)].time;
}
