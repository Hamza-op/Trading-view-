import { Candle } from '../data/types';

/** O(log N) binary search for exact candle index by timestamp */
export function findCandleIndexByTime(candles: Candle[], targetTime: number): number {
  if (!Number.isFinite(targetTime) || candles.length === 0) return -1;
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
  if (!Number.isFinite(targetTime) || candles.length === 0) return -1;
  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time < targetTime) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface PriceRange {
  from: number;
  to: number;
}

/**
 * Scales a linear or logarithmic price range around its midpoint.
 * - factor < 1 zooms IN vertically (narrower price range -> taller candles)
 * - factor > 1 zooms OUT vertically (wider price range -> shorter candles)
 */
export function scalePriceRange(
  range: PriceRange,
  factor: number,
  minMove = 1e-6,
  isLogScale = false
): PriceRange | null {
  if (
    !Number.isFinite(range.from) ||
    !Number.isFinite(range.to) ||
    !Number.isFinite(factor) ||
    factor <= 0
  ) {
    return null;
  }
  const span = range.to - range.from;
  if (!(span > 0)) return null;

  if (isLogScale && range.from > 0 && range.to > 0) {
    const logFrom = Math.log(range.from);
    const logTo = Math.log(range.to);
    const logCenter = (logFrom + logTo) / 2;
    const logSpan = logTo - logFrom;
    const minLogSpan = Math.max(1e-6, (minMove * 4) / Math.max(range.from, 1e-8) * 1e-2);
    const maxLogSpan = Math.max(logSpan * 25, 20);
    const nextSpan = Math.max(minLogSpan, Math.min(maxLogSpan, logSpan * factor));
    const half = nextSpan / 2;
    const from = Math.exp(logCenter - half);
    const to = Math.exp(logCenter + half);
    if (!Number.isFinite(from) || !Number.isFinite(to) || !(to > from)) {
      return null;
    }
    return { from, to };
  }

  const center = (range.from + range.to) / 2;
  const absCenter = Math.abs(center);
  const minSpan = Math.max(minMove * 4, absCenter * 1e-6, 1e-8);
  const maxSpan = Math.max(absCenter * 50, span * 25, 1e-2);
  const nextSpan = Math.max(minSpan, Math.min(maxSpan, span * factor));
  const half = nextSpan / 2;
  return {
    from: center - half,
    to: center + half,
  };
}

/**
 * Classifies a 2-finger pinch gesture on mobile as vertical (price-scale zoom)
 * or horizontal (time-scale zoom) based on finger geometry and spread deltas.
 */
export function classifyPinchAxis(
  initDx: number,
  initDy: number,
  curDx: number,
  curDy: number
): 'vertical' | 'horizontal' | null {
  const dXChange = Math.abs(curDx - initDx);
  const dYChange = Math.abs(curDy - initDy);

  // Fingers clearly stacked vertically -> lock vertical quickly
  if (initDy > initDx * 1.45 && dYChange >= 4) {
    return 'vertical';
  }
  // Fingers clearly side-by-side -> lock horizontal quickly
  if (initDx > initDy * 1.45 && dXChange >= 4) {
    return 'horizontal';
  }
  // Diagonal / ambiguous start -> decide once movement exceeds 7px
  if (Math.max(dXChange, dYChange) < 7) {
    return null;
  }
  return dYChange > dXChange * 1.15 ? 'vertical' : 'horizontal';
}

/**
 * Classifies a single-finger mobile touch pan so horizontal swiping never
 * drifts the vertical price scale while deliberate vertical dragging still works.
 */
export function classifyTouchPanAxis(dx: number, dy: number): 'horizontal' | 'vertical' | null {
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  if (Math.hypot(absDx, absDy) < 6) return null;
  return absDy > absDx * 1.5 ? 'vertical' : 'horizontal';
}

/**
 * Maps any UNIX timestamp to a continuous logical bar index relative to `candles`.
 * Monotonically increasing across exact candles, sub-bar MTF positions, weekend gaps,
 * and past/future whitespace.
 */
export function timeToLogicalIndex(time: number, candles: Candle[], tfSec: number): number {
  const safeTf = Math.max(1, Number.isFinite(tfSec) ? tfSec : 1);
  if (!Number.isFinite(time)) return 0;
  const len = candles.length;
  if (len === 0) return time / safeTf;

  const first = candles[0];
  const last = candles[len - 1];
  if (time <= first.time) {
    return (time - first.time) / safeTf;
  }
  if (time >= last.time) {
    return len - 1 + (time - last.time) / safeTf;
  }

  let lo = 0;
  let hi = len - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time < time) lo = mid + 1;
    else hi = mid;
  }
  if (candles[lo].time === time) return lo;
  const prevIdx = Math.max(0, lo - 1);
  const prevTime = candles[prevIdx].time;
  const nextTime = candles[lo].time;
  const span = nextTime - prevTime;
  if (span > 0 && span <= safeTf * 2) {
    return prevIdx + (time - prevTime) / span;
  }
  // Across weekend/holiday gaps, keep sub-bar fraction strictly within [0, 0.98] of the containing candle
  const frac = Math.max(0, Math.min(0.98, (time - prevTime) / safeTf));
  return prevIdx + frac;
}

/**
 * Inverse of `timeToLogicalIndex`: converts a continuous logical bar index back to a UNIX timestamp.
 * Preserves exact bar-width across weekends, holiday gaps, and future whitespace.
 */
export function logicalIndexToTime(logical: number, candles: Candle[], tfSec: number): number {
  const safeTf = Math.max(1, Number.isFinite(tfSec) ? tfSec : 1);
  const len = candles.length;
  if (!Number.isFinite(logical)) return len > 0 ? candles[len - 1].time : 0;
  if (len === 0) return Math.round(logical * safeTf);

  if (logical <= 0) {
    return Math.round(candles[0].time + logical * safeTf);
  }
  if (logical >= len - 1) {
    return Math.round(candles[len - 1].time + (logical - (len - 1)) * safeTf);
  }

  const base = Math.floor(logical);
  const frac = logical - base;
  if (frac <= 1e-6) return candles[base].time;
  const prevTime = candles[base].time;
  const nextTime = candles[base + 1].time;
  const span = nextTime - prevTime;
  const effectiveSpan = span > 0 && span <= safeTf * 2 ? span : safeTf;
  return Math.round(prevTime + frac * effectiveSpan);
}

/**
 * Translates drawing points by a logical bar delta and price delta (or log ratio)
 * so moving a drawing across weekends, gaps, or future whitespace NEVER changes its size.
 */
export function translatePointsPreservingSize(
  origPoints: Array<{ time: number; price: number }>,
  origLogicals: number[],
  dLogical: number,
  startPrice: number,
  curPrice: number,
  candles: Candle[],
  tfSec: number,
  isLogScale = false
): Array<{ time: number; price: number }> {
  const safeDLogical = Number.isFinite(dLogical) ? dLogical : 0;
  const dp = Number.isFinite(curPrice) && Number.isFinite(startPrice) ? curPrice - startPrice : 0;
  const useLogRatio =
    isLogScale && Number.isFinite(startPrice) && Number.isFinite(curPrice) && startPrice > 0 && curPrice > 0;
  const priceRatio = useLogRatio ? curPrice / startPrice : 1;

  return origPoints.map((p, idx) => {
    const baseLogical = origLogicals[idx] ?? timeToLogicalIndex(p.time, candles, tfSec);
    const nextTime = logicalIndexToTime(baseLogical + safeDLogical, candles, tfSec);
    const nextPrice = useLogRatio && p.price > 0 ? p.price * priceRatio : p.price + dp;
    return { time: nextTime, price: Number.isFinite(nextPrice) ? nextPrice : p.price };
  });
}

/**
 * Strictly monotonic time -> screen X mapper that relies ONLY on Lightweight Charts'
 * actual `timeToCoordinate(candleTime)` + `barSpacing` (never assumes `candles[i]`
 * matches LWC's internal logical index `i`, preventing cross-TF direction flips!).
 */
export function mapTimeToXMonotonic(
  time: number,
  candles: Candle[],
  tfSec: number,
  barSpacing: number,
  timeToCoordinate: (t: number) => number | null
): number | null {
  if (!Number.isFinite(time) || candles.length === 0) return null;
  const safeTf = Math.max(1, Number.isFinite(tfSec) ? tfSec : 1);
  const safeSpacing = barSpacing > 0 && Number.isFinite(barSpacing) ? barSpacing : 8;

  const direct = timeToCoordinate(time);
  if (direct != null && Number.isFinite(direct)) return direct;

  const first = candles[0];
  const last = candles[candles.length - 1];

  if (time < first.time) {
    const xFirst = timeToCoordinate(first.time);
    if (xFirst == null || !Number.isFinite(xFirst)) return null;
    return xFirst + ((time - first.time) / safeTf) * safeSpacing;
  }
  if (time === first.time) return null;

  if (time > last.time) {
    const xLast = timeToCoordinate(last.time);
    if (xLast == null || !Number.isFinite(xLast)) return null;
    return xLast + ((time - last.time) / safeTf) * safeSpacing;
  }
  if (time === last.time) return null;

  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time < time) lo = mid + 1;
    else hi = mid;
  }

  if (candles[lo].time === time) {
    const exact = timeToCoordinate(candles[lo].time);
    return exact != null && Number.isFinite(exact) ? exact : null;
  }

  const prevIdx = Math.max(0, lo - 1);
  const prevTime = candles[prevIdx].time;
  const nextTime = candles[lo].time;
  const xPrev = timeToCoordinate(prevTime);
  const xNext = timeToCoordinate(nextTime);
  const span = nextTime - prevTime;
  const frac =
    span > 0 && span <= safeTf * 2
      ? (time - prevTime) / span
      : Math.max(0, Math.min(0.98, (time - prevTime) / safeTf));

  if (xPrev != null && xNext != null && Number.isFinite(xPrev) && Number.isFinite(xNext)) {
    return xPrev + (xNext - xPrev) * frac;
  }
  if (xPrev != null && Number.isFinite(xPrev)) {
    return xPrev + frac * safeSpacing;
  }
  if (xNext != null && Number.isFinite(xNext)) {
    return xNext - (1 - frac) * safeSpacing;
  }
  return null;
}
