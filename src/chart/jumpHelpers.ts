import { Candle, Timeframe } from '../data/types';
import { TIMEFRAME_SECONDS } from '../data/instruments';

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
