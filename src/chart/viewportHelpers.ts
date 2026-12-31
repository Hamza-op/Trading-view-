import { Candle } from '../data/types';
import { wasmSanitizeCandles } from '../engine/rustDataEngine';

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

/**
 * Ensures candles passed to Lightweight Charts v5 are strictly ascending by unique integer
 * timestamp with valid finite positive OHLC values (O(N) zero-copy fast path when already clean).
 */
export function sanitizeCandlesForChart(candles: Candle[]): Candle[] {
  const len = candles.length;
  if (len === 0) return candles;

  let alreadyClean = true;
  let prevTime = -Infinity;
  for (let i = 0; i < len; i++) {
    const c = candles[i];
    if (
      !c ||
      !Number.isFinite(c.time) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      c.open <= 0 ||
      c.high <= 0 ||
      c.low <= 0 ||
      c.close <= 0 ||
      c.high < Math.max(c.open, c.close, c.low) ||
      c.low > Math.min(c.open, c.close, c.high) ||
      !Number.isFinite(c.volume) ||
      c.volume < 0 ||
      Math.floor(c.time) !== c.time ||
      c.time <= prevTime
    ) {
      alreadyClean = false;
      break;
    }
    prevTime = c.time;
  }
  if (alreadyClean) return candles;

  if (len >= 128) {
    const wasmFixed = wasmSanitizeCandles(candles);
    if (wasmFixed) return wasmFixed;
  }

  const valid: Candle[] = [];
  for (let i = 0; i < len; i++) {
    const c = candles[i];
    if (
      !c ||
      !Number.isFinite(c.time) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      c.open <= 0 ||
      c.high <= 0 ||
      c.low <= 0 ||
      c.close <= 0
    ) {
      continue;
    }
    const o = c.open;
    const cl = c.close;
    const h = Math.max(o, c.high, c.low, cl);
    const l = Math.min(o, c.high, c.low, cl);
    valid.push({
      time: Math.floor(c.time),
      open: o,
      high: h,
      low: l,
      close: cl,
      volume: Number.isFinite(c.volume) && c.volume >= 0 ? c.volume : 0,
    });
  }
  valid.sort((a, b) => a.time - b.time);

  const deduped: Candle[] = [];
  for (let i = 0; i < valid.length; i++) {
    const bar = valid[i];
    const prev = deduped[deduped.length - 1];
    if (prev && prev.time === bar.time) {
      deduped[deduped.length - 1] = bar;
    } else {
      deduped.push(bar);
    }
  }
  return deduped;
}

/**
 * Computes a crisp, readable bar count scaled to the available chart plot width
 * so candles stay legible on narrow phones (~42 bars) and spacious on desktops (~110-130 bars).
 */
export function computeResponsiveBarCount(
  plotWidth: number,
  totalBars: number,
  minBars = 36,
  maxBars = 130
): number {
  const safeW = Number.isFinite(plotWidth) && plotWidth > 120 ? plotWidth : 800;
  const target = Math.max(minBars, Math.min(maxBars, Math.round(safeW / 7.5)));
  if (totalBars <= 0) return target;
  return Math.min(totalBars, target);
}

/**
 * Computes the target visible logical range after a timeframe switch or initial load:
 * - Preserves the trader's historical focus timestamp when scrolled back into history.
 * - Frames cleanly at the latest right edge with responsive candle density when viewing live/latest bars.
 */
export function computeTimeframeSwitchRange(params: {
  candles: Candle[];
  plotWidth: number;
  anchorTime?: number | null;
  wasAtLatestEdge?: boolean;
  rightOffsetBars?: number;
}): { from: number; to: number } {
  const { candles, plotWidth, anchorTime = null, wasAtLatestEdge = true, rightOffsetBars } = params;
  const total = candles.length;
  if (total === 0) return { from: 0, to: 10 };

  const visibleBars = computeResponsiveBarCount(plotWidth, total);
  const rightPad =
    rightOffsetBars != null
      ? Math.max(2, Math.min(20, rightOffsetBars))
      : Math.max(4, Math.min(12, Math.round(visibleBars * 0.1)));

  if (
    !wasAtLatestEdge &&
    anchorTime != null &&
    Number.isFinite(anchorTime) &&
    anchorTime >= candles[0].time &&
    anchorTime <= candles[total - 1].time
  ) {
    const anchorIdx = findNearestCandleIndexByTime(candles, anchorTime);
    const half = visibleBars / 2;
    let from = anchorIdx - half;
    let to = anchorIdx + half;
    const maxTo = total + rightPad;
    if (to > maxTo) {
      const shift = to - maxTo;
      to = maxTo;
      from -= shift;
    }
    if (from < -4) {
      const shift = -4 - from;
      from = -4;
      to = Math.min(maxTo, to + shift);
    }
    return { from, to };
  }

  return {
    from: Math.max(0, total - visibleBars),
    to: total + rightPad,
  };
}

/**
 * Lightweight Charts unconditionally resets the horizontal scroll position back to the latest bar
 * whenever `timeScale.applyOptions({ rightOffset })` is called with a defined `rightOffset` — even
 * if the value hasn't changed! This helper ensures `rightOffset` is only forwarded when the user
 * actually changes the Right Margin setting, and flags scrolled-back viewports so their visible
 * logical range is preserved instead of snapping to current time.
 */
export function resolveTimeScaleRightOffsetUpdate(params: {
  nextRightOffset: number;
  lastAppliedRightOffset: number;
  visibleLogicalRange: { from: number; to: number } | null;
  totalCandles: number;
}): {
  shouldApplyRightOffset: boolean;
  shouldPreserveLogicalRange: boolean;
} {
  const { nextRightOffset, lastAppliedRightOffset, visibleLogicalRange, totalCandles } = params;
  const shouldApplyRightOffset =
    Number.isFinite(nextRightOffset) && nextRightOffset !== lastAppliedRightOffset;
  if (!shouldApplyRightOffset) {
    return { shouldApplyRightOffset: false, shouldPreserveLogicalRange: false };
  }
  const shouldPreserveLogicalRange =
    visibleLogicalRange != null &&
    Number.isFinite(visibleLogicalRange.from) &&
    Number.isFinite(visibleLogicalRange.to) &&
    totalCandles > 0 &&
    visibleLogicalRange.to < totalCandles - 5;
  return { shouldApplyRightOffset: true, shouldPreserveLogicalRange };
}

/**
 * Preserves the trader's exact visible viewport when switching chart types
 * (e.g. Candles <-> Line <-> Area <-> Bars <-> Hollow <-> Heikin Ashi <-> Baseline <-> Renko):
 * - Same timeline (standard OHLC / scalar / Heikin Ashi): returns the exact sub-bar logical range.
 * - Transformed timeline (to/from Renko where brick count differs): maps visible from/to timestamps
 *   onto the new bar indices while preserving any left/right whitespace margin.
 */
export function computeChartTypeSwitchRange(
  prevRange: { from: number; to: number } | null,
  prevCandles: Candle[],
  nextCandles: Candle[]
): { from: number; to: number } | null {
  if (
    !prevRange ||
    !Number.isFinite(prevRange.from) ||
    !Number.isFinite(prevRange.to) ||
    prevRange.to <= prevRange.from ||
    nextCandles.length === 0
  ) {
    return null;
  }

  // Fast path: identical bar timeline (Candles <-> Line <-> Area <-> Baseline <-> Bars <-> Hollow <-> Heikin Ashi)
  if (
    prevCandles.length === nextCandles.length &&
    prevCandles.length > 0 &&
    prevCandles[0].time === nextCandles[0].time &&
    prevCandles[prevCandles.length - 1].time === nextCandles[nextCandles.length - 1].time
  ) {
    return { from: prevRange.from, to: prevRange.to };
  }

  // Different bar count / spacing (e.g., switching to or from Renko): preserve exact visible time window
  if (prevCandles.length === 0) {
    return { from: prevRange.from, to: prevRange.to };
  }

  const prevLastIdx = prevCandles.length - 1;
  const clampedFromIdx = Math.max(0, Math.min(prevLastIdx, Math.floor(prevRange.from)));
  const clampedToIdx = Math.max(0, Math.min(prevLastIdx, Math.ceil(prevRange.to)));
  const fromTime = prevCandles[clampedFromIdx].time;
  const toTime = prevCandles[clampedToIdx].time;

  const leftPad = Math.min(0, prevRange.from);
  const rightPad = Math.max(0, prevRange.to - prevLastIdx);

  const nextFromIdx = findNearestCandleIndexByTime(nextCandles, fromTime);
  const nextToIdx = findNearestCandleIndexByTime(nextCandles, toTime);

  let nextFrom = nextFromIdx + leftPad;
  let nextTo = nextToIdx + rightPad;
  if (nextTo - nextFrom < 6) {
    const mid = (nextFrom + nextTo) / 2;
    const half = Math.max(10, Math.min(40, nextCandles.length / 2));
    nextFrom = mid - half;
    nextTo = mid + half;
  }
  return { from: nextFrom, to: nextTo };
}

