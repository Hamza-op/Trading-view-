import { Candle } from '../data/types';

/** O(log N) binary search for exact candle index by timestamp */
export function findCandleIndexByTime(candles: Candle[], targetTime: number): number {
  let lo = 0;
  let hi = candles.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = candles[mid].time;
    if (t === targetTime) return mid;
    if (t < targetTime) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/** O(log N) binary search for nearest candle index >= targetTime */
export function findNearestCandleIndexByTime(candles: Candle[], targetTime: number): number {
  if (candles.length === 0) return -1;
  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time < targetTime) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
