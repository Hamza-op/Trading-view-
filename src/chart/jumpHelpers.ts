import { Candle, Timeframe } from '../data/types';
import { TIMEFRAME_SECONDS } from '../data/instruments';
import { logicalIndexToTime, timeToLogicalIndex } from './viewportHelpers';

/**
 * Computes the candle fetch limit needed when jumping to a past date so that BOTH:
 * 1. The clean visible context window (default 24 hours) is covered, AND
 * 2. At least ~220 warmup bars sit behind the left edge so EMA 50/200, RSI, MACD,
 *    ATR, ADX, VWAP, Pivots, MSNR, SMC, ICT, CRT & LIT are 100% matured (TradingView parity).
 */
export function computeJumpFetchLimit(tf: Timeframe, contextHours = 24): number {
  const tfSec = TIMEFRAME_SECONDS[tf] || 900;
  const contextBars = Math.ceil((Math.max(4, contextHours) * 3600) / tfSec);
  const warmupBars = 220;
  return Math.min(3000, Math.max(260, contextBars + warmupBars));
}

/**
 * Computes a clean, readable TradingView-style visible logical range ending at the jumped
 * past candle, framing `contextHours` (default 24h) of back data while ensuring candles
 * stay crisp on narrow viewports and higher timeframes still show healthy structure.
 */
export function computeJumpVisibleRange(
  candles: Candle[],
  tf: Timeframe,
  contextHours = 24,
  viewportWidth = 900
): { from: number; to: number } {
  const total = candles.length;
  if (total === 0) return { from: 0, to: 10 };

  const lastTime = candles[total - 1].time;
  const targetStart = lastTime - Math.max(1, contextHours) * 3600;

  // Binary search first candle at or after targetStart
  let lo = 0;
  let hi = total - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time < targetStart) lo = mid + 1;
    else hi = mid;
  }

  let barsInWindow = Math.max(1, total - lo);

  // Higher timeframes (4H, 1D, 1W): 24h is only 1–6 bars — guarantee a clean analyzable context
  const minReadableBars = tf === '1W' ? 32 : tf === '1D' ? 40 : tf === '4H' ? 42 : 24;
  if (barsInWindow < minReadableBars) {
    barsInWindow = Math.min(total, minReadableBars);
  }

  // Ultra-low timeframes (1m, 3m, or 5m on mobile): prevent crushing candles into < 3px hairlines
  // while keeping the full 24h+ loaded directly to the left for seamless scroll!
  const safePlotW = Math.max(220, viewportWidth - 76);
  const maxReadableBars = Math.max(72, Math.floor(safePlotW / 3.4));
  if (barsInWindow > maxReadableBars) {
    barsInWindow = maxReadableBars;
  }

  const from = Math.max(0, total - barsInWindow);
  const rightMargin = Math.max(4, Math.min(12, Math.round(barsInWindow * 0.08)));
  return { from, to: total + rightMargin };
}

export interface CalendarCell {
  dateStr: string; // YYYY-MM-DD (UTC)
  year: number;
  month: number; // 0-indexed
  day: number;
  inMonth: boolean;
  isWeekend: boolean;
  dayStartUtc: number; // 00:00:00 UTC epoch sec
  dayEndUtc: number; // 23:59:59 UTC epoch sec
}

/**
 * Builds a deterministic 42-cell (6-week, Sunday-first) UTC calendar month grid.
 */
export function buildCalendarMonthGrid(year: number, monthIndex0: number): CalendarCell[] {
  const firstOfMonth = new Date(Date.UTC(year, monthIndex0, 1));
  const startDow = firstOfMonth.getUTCDay(); // 0 = Sun
  const startMs = Date.UTC(year, monthIndex0, 1 - startDow);

  const cells: CalendarCell[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(startMs + i * 86400_000);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    const day = d.getUTCDate();
    const dow = d.getUTCDay();
    const dateStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dayStartUtc = Math.floor(Date.UTC(y, m, day, 0, 0, 0) / 1000);
    cells.push({
      dateStr,
      year: y,
      month: m,
      day,
      inMonth: m === monthIndex0 && y === year,
      isWeekend: dow === 0 || dow === 6,
      dayStartUtc,
      dayEndUtc: dayStartUtc + 86399,
    });
  }
  return cells;
}

/**
 * Parses a YYYY-MM-DD date string and HH:MM time string strictly as UTC epoch seconds.
 */
export function parseUtcDateAndTime(dateStr: string, timeStr: string): number | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const tm = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
  if (!dm || !tm) return null;
  const y = Number(dm[1]);
  const m = Number(dm[2]);
  const d = Number(dm[3]);
  const hh = Number(tm[1]);
  const mm = Number(tm[2]);
  if (m < 1 || m > 12 || d < 1 || d > 31 || hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  const ms = Date.UTC(y, m - 1, d, hh, mm, 0);
  if (Number.isNaN(ms)) return null;
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return null;
  }
  return Math.floor(ms / 1000);
}

export interface ViewportAreaSnapshot {
  fromTime: number;
  toTime: number;
  centerTime: number;
  visibleBars: number;
  candleBars: number;
  rightOffsetBars: number;
  atRightEdge: boolean;
}

/**
 * Captures the user's currently viewed time window and right-edge relationship
 * before switching timeframes so both Normal and Bar Replay modes stay anchored.
 */
export function captureViewportAreaSnapshot(
  candles: Candle[],
  tf: Timeframe,
  logicalRange: { from: number; to: number } | null,
  isHistoricalWindow = false
): ViewportAreaSnapshot | null {
  if (!logicalRange || candles.length === 0) return null;
  if (
    !Number.isFinite(logicalRange.from) ||
    !Number.isFinite(logicalRange.to) ||
    !(logicalRange.to > logicalRange.from)
  ) {
    return null;
  }

  const tfSec = TIMEFRAME_SECONDS[tf] || 900;
  const lastIdx = candles.length - 1;
  const visibleBars = logicalRange.to - logicalRange.from;
  const rightOffsetBars = logicalRange.to - lastIdx;
  // Never treat a detached historical window as being at the live/replay right edge
  const atRightEdge =
    !isHistoricalWindow && logicalRange.to >= lastIdx - 2.5 && logicalRange.from < lastIdx - 1;

  const clampedFrom = Math.max(0, Math.min(lastIdx, logicalRange.from));
  const clampedTo = Math.max(0, Math.min(lastIdx, logicalRange.to));
  const candleBars = Math.max(1, clampedTo - clampedFrom);
  const fromTime = logicalIndexToTime(clampedFrom, candles, tfSec);
  const toTime = logicalIndexToTime(clampedTo, candles, tfSec);
  const centerLogical = Math.max(0, Math.min(lastIdx, (logicalRange.from + logicalRange.to) / 2));
  const centerTime = logicalIndexToTime(centerLogical, candles, tfSec);

  return {
    fromTime,
    toTime,
    centerTime,
    visibleBars,
    candleBars,
    rightOffsetBars,
    atRightEdge,
  };
}

/**
 * Computes a historical window end timestamp and fetch limit centered around
 * a saved viewport snapshot, strictly capped at `tailLimitTime` (zero lookahead in Replay).
 */
export function computeHistoricalWindowEndSec(
  snapshot: ViewportAreaSnapshot,
  targetTf: Timeframe,
  tailLimitTime: number
): { windowEnd: number; limit: number } {
  const tfSec = TIMEFRAME_SECONDS[targetTf] || 900;
  const rightContextBars = Math.max(
    320,
    Math.min(550, Math.ceil(Math.max(0, snapshot.toTime - snapshot.centerTime) / tfSec) + 200)
  );
  let rawEnd = Math.floor(snapshot.centerTime + rightContextBars * tfSec);
  if (tfSec < 86400) {
    const dow = new Date(rawEnd * 1000).getUTCDay();
    if (dow === 6 || dow === 0) {
      rawEnd += 48 * 3600;
    }
  }
  const windowEnd = Math.min(Math.floor(tailLimitTime), rawEnd);
  const limit = Math.min(2500, Math.max(1200, rightContextBars + 850));
  return { windowEnd, limit };
}

/**
 * Plans the candle fetch for a timeframe switch so that historical areas are
 * guaranteed to be covered without over-fetching massive multi-month LTF buffers.
 */
export function computeTimeframeSwitchFetchPlan(params: {
  snapshot: ViewportAreaSnapshot | null;
  targetTf: Timeframe;
  defaultLimit: number;
  tailLimitTime: number;
  replayActive: boolean;
}): { asOf: number | null; limit: number; isHistoricalWindow: boolean } {
  const { snapshot, targetTf, defaultLimit, tailLimitTime, replayActive } = params;
  if (!snapshot || snapshot.atRightEdge) {
    return {
      asOf: replayActive ? Math.floor(tailLimitTime) : null,
      limit: defaultLimit,
      isHistoricalWindow: false,
    };
  }

  const tfSec = TIMEFRAME_SECONDS[targetTf] || 900;
  const estimatedBarsToTail = Math.ceil(Math.max(0, tailLimitTime - snapshot.fromTime) / tfSec) + 260;
  if (estimatedBarsToTail <= 2400) {
    return {
      asOf: replayActive ? Math.floor(tailLimitTime) : null,
      limit: Math.min(3000, Math.max(defaultLimit, estimatedBarsToTail)),
      isHistoricalWindow: false,
    };
  }

  const { windowEnd, limit } = computeHistoricalWindowEndSec(snapshot, targetTf, tailLimitTime);
  if (windowEnd >= tailLimitTime - tfSec * 40) {
    return {
      asOf: replayActive ? Math.floor(tailLimitTime) : null,
      limit: Math.min(3000, Math.max(defaultLimit, 2400)),
      isHistoricalWindow: false,
    };
  }

  return { asOf: windowEnd, limit, isHistoricalWindow: true };
}

/**
 * Maps a saved viewport area snapshot onto the newly loaded timeframe's candles,
 * preserving right-edge anchoring or centered historical viewing with readable zoom bounds.
 */
export function computeTimeframeSwitchLogicalRange(
  candles: Candle[],
  targetTf: Timeframe,
  snapshot: ViewportAreaSnapshot,
  viewportWidth = 900,
  replayActive = false
): { from: number; to: number } {
  const total = candles.length;
  if (total === 0) return { from: 0, to: 10 };

  const lastIdx = total - 1;
  const tfSec = TIMEFRAME_SECONDS[targetTf] || 900;
  const safePlotW = Math.max(220, viewportWidth - 76);
  const maxReadableBars = Math.max(72, Math.floor(safePlotW / 4.2));
  const minReadableBars = Math.min(
    total,
    targetTf === '1W' ? 28 : targetTf === '1D' ? 34 : targetTf === '4H' ? 36 : 26
  );

  if (snapshot.atRightEdge) {
    const mappedFrom = timeToLogicalIndex(snapshot.fromTime, candles, tfSec);
    const rawCandleBars = Math.max(1, lastIdx - mappedFrom);
    let targetCandleBars: number;
    if (rawCandleBars >= minReadableBars && rawCandleBars <= maxReadableBars) {
      targetCandleBars = rawCandleBars;
    } else if (rawCandleBars > maxReadableBars) {
      targetCandleBars = Math.min(
        maxReadableBars,
        Math.max(minReadableBars, Math.round(snapshot.candleBars))
      );
    } else {
      targetCandleBars = Math.min(
        total,
        Math.max(minReadableBars, Math.round(Math.min(snapshot.candleBars, 95)))
      );
    }

    let rightMargin: number;
    if (snapshot.rightOffsetBars > 0) {
      const rightFrac = Math.min(0.55, snapshot.rightOffsetBars / Math.max(1, snapshot.visibleBars));
      rightMargin = Math.max(
        2,
        Math.min(
          targetCandleBars * 1.1,
          (targetCandleBars * rightFrac) / Math.max(0.45, 1 - rightFrac)
        )
      );
    } else {
      rightMargin = Math.max(-1.5, snapshot.rightOffsetBars);
    }

    return {
      from: Math.max(-4, lastIdx - targetCandleBars),
      to: lastIdx + rightMargin,
    };
  }

  const mappedFrom = timeToLogicalIndex(snapshot.fromTime, candles, tfSec);
  const mappedTo = timeToLogicalIndex(snapshot.toTime, candles, tfSec);
  const mappedCenter = timeToLogicalIndex(snapshot.centerTime, candles, tfSec);
  const rawSpan = Math.max(0, mappedTo - mappedFrom);

  let from: number;
  let to: number;
  if (rawSpan >= minReadableBars && rawSpan <= maxReadableBars) {
    from = mappedFrom;
    to = mappedTo;
  } else {
    const targetSpan =
      rawSpan > maxReadableBars
        ? Math.min(maxReadableBars, Math.max(minReadableBars, Math.round(snapshot.visibleBars)))
        : Math.min(
            Math.max(minReadableBars, total),
            Math.max(minReadableBars, Math.round(Math.min(snapshot.visibleBars, 100)))
          );
    from = mappedCenter - targetSpan / 2;
    to = mappedCenter + targetSpan / 2;
  }

  const span = Math.max(10, to - from);
  if (to < 2) {
    from = -2;
    to = from + span;
  } else if (from > lastIdx - 2) {
    to = lastIdx + Math.min(12, Math.max(4, Math.round(span * 0.1)));
    from = Math.max(-4, to - span);
  }

  if (replayActive) {
    const maxReplayRightPad = Math.max(10, Math.round(span * 0.22));
    if (to > lastIdx + maxReplayRightPad) {
      to = lastIdx + maxReplayRightPad;
      from = Math.max(-4, to - span);
    }
  }

  return { from, to };
}

/** Re-centre a snapshot on a focus time (e.g. selected drawing) so it lands mid-screen after a TF switch. */
export function recenterSnapshotOnTime<T extends ViewportAreaSnapshot>(snap: T, focusTime: number): T {
  if (!Number.isFinite(focusTime)) return snap;
  const delta = focusTime - snap.centerTime;
  return {
    ...snap,
    fromTime: snap.fromTime + delta,
    toTime: snap.toTime + delta,
    centerTime: focusTime,
    atRightEdge: false,
  };
}
