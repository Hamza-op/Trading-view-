import { Candle, TimezoneId } from '../data/types';

/**
 * Computes Heikin Ashi candles from standard OHLC candles.
 */
export function toHeikinAshi(candles: Candle[]): Candle[] {
  if (candles.length === 0) return [];
  const result: Candle[] = [];
  let prevHaOpen = (candles[0].open + candles[0].close) / 2;
  let prevHaClose = (candles[0].open + candles[0].high + candles[0].low + candles[0].close) / 4;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const haClose = (c.open + c.high + c.low + c.close) / 4;
    const haOpen = i === 0 ? (c.open + c.close) / 2 : (prevHaOpen + prevHaClose) / 2;
    const haHigh = Math.max(c.high, haOpen, haClose);
    const haLow = Math.min(c.low, haOpen, haClose);

    result.push({
      time: c.time,
      open: haOpen,
      high: haHigh,
      low: haLow,
      close: haClose,
      volume: c.volume,
    });
    prevHaOpen = haOpen;
    prevHaClose = haClose;
  }

  return result;
}

/**
 * Computes Renko bricks from standard OHLC candles.
 * If brickSize <= 0, auto-calculates an ATR(14)-based brick size.
 */
export function toRenko(candles: Candle[], customBrickSize = 0): Candle[] {
  if (candles.length < 2) return candles;

  let brickSize = customBrickSize;
  if (brickSize <= 0) {
    // Compute mean True Range over available candles (capped at last 50)
    let trSum = 0;
    const start = Math.max(1, candles.length - 50);
    for (let i = start; i < candles.length; i++) {
      const c = candles[i];
      const prevClose = candles[i - 1].close;
      const tr = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
      trSum += tr;
    }
    const avgTr = trSum / Math.max(1, candles.length - start);
    brickSize = Math.max(avgTr * 0.85, candles[0].close * 0.0005);
  }

  const bricks: Candle[] = [];
  let lastBrickClose = Math.round(candles[0].close / brickSize) * brickSize;
  let lastDir: 1 | -1 | 0 = 0;
  let lastTime = candles[0].time;

  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const price = c.close;
    let diff = price - lastBrickClose;

    while (Math.abs(diff) >= brickSize) {
      const dir: 1 | -1 = diff > 0 ? 1 : -1;
      // Standard Renko reversal requires 2x brick size move from previous brick close
      if (lastDir !== 0 && dir !== lastDir && Math.abs(diff) < brickSize * 2) {
        break;
      }

      const open = lastDir !== 0 && dir !== lastDir ? lastBrickClose + dir * brickSize : lastBrickClose;
      const close = open + dir * brickSize;
      // Ensure strictly monotonic timestamp for Lightweight Charts
      const brickTime = c.time > lastTime ? c.time : lastTime + 1;
      bricks.push({
        time: brickTime,
        open,
        high: Math.max(open, close),
        low: Math.min(open, close),
        close,
        volume: c.volume,
      });
      lastBrickClose = close;
      lastDir = dir;
      lastTime = brickTime;
      diff = price - lastBrickClose;
      if (bricks.length > 2000) break;
    }
  }

  return bricks.length >= 2 ? bricks : candles;
}

export const TIMEZONES: Array<{ id: TimezoneId; label: string; offsetLabel: string }> = [
  { id: 'UTC', label: 'UTC', offsetLabel: 'UTC+0' },
  { id: 'America/New_York', label: 'New York (EST/EDT)', offsetLabel: 'UTC-5' },
  { id: 'Europe/London', label: 'London (GMT/BST)', offsetLabel: 'UTC+0' },
  { id: 'Asia/Tokyo', label: 'Tokyo (JST)', offsetLabel: 'UTC+9' },
  { id: 'Asia/Karachi', label: 'Karachi (PKT)', offsetLabel: 'UTC+5' },
];

export function formatTimestampInTz(
  unixSec: number,
  tz: TimezoneId,
  includeSeconds = false
): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: includeSeconds ? '2-digit' : undefined,
      hour12: false,
    }).format(new Date(unixSec * 1000));
  } catch {
    return new Date(unixSec * 1000).toISOString().replace('T', ' ').slice(0, 16);
  }
}

export function formatBarCountdown(lastBarTimeSec: number, tfSec: number, nowSec: number): string {
  const nextClose = lastBarTimeSec + tfSec;
  const rem = Math.max(0, nextClose - nowSec);
  const h = Math.floor(rem / 3600);
  const m = Math.floor((rem % 3600) / 60);
  const s = Math.floor(rem % 60);
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
