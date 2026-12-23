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

export interface PriceRange {
  from: number;
  to: number;
}

/**
 * Scales a linear price range around its midpoint.
 * - factor < 1 zooms IN vertically (narrower price range -> taller candles)
 * - factor > 1 zooms OUT vertically (wider price range -> shorter candles)
 */
export function scalePriceRange(
  range: PriceRange,
  factor: number,
  minMove = 1e-6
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
