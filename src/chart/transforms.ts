import { Candle, TimezoneId } from '../data/types';
import { wasmToHeikinAshi } from '../engine/rustDataEngine';

/**
 * Computes Heikin Ashi candles from standard OHLC candles (Rust WASM accelerated when ready).
 */
export function toHeikinAshi(candles: Candle[]): Candle[] {
  if (candles.length === 0) return [];
  if (candles.length >= 64) {
    const wasmOut = wasmToHeikinAshi(candles);
    if (wasmOut) return wasmOut;
  }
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

  let brickSize = Number.isFinite(customBrickSize) ? customBrickSize : 0;
  if (brickSize <= 0) {
    // Compute mean True Range over available candles (capped at last 50)
    let trSum = 0;
    let trCount = 0;
    const start = Math.max(1, candles.length - 50);
    for (let i = start; i < candles.length; i++) {
      const c = candles[i];
      const prevClose = candles[i - 1].close;
      if (
        !Number.isFinite(c.high) ||
        !Number.isFinite(c.low) ||
        !Number.isFinite(prevClose)
      ) {
        continue;
      }
      const tr = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
      trSum += tr;
      trCount += 1;
    }
    const avgTr = trCount > 0 ? trSum / trCount : 0;
    const baseClose = Number.isFinite(candles[0].close) ? Math.abs(candles[0].close) : 0;
    brickSize = Math.max(avgTr * 0.85, baseClose * 0.0005);
  }
  if (!Number.isFinite(brickSize) || brickSize <= 0) return candles;

  const MAX_RENKO_BRICKS = 2000;
  const MAX_BRICKS_PER_CANDLE = 200;
  const bricks: Candle[] = [];
  let lastBrickClose = Math.round(candles[0].close / brickSize) * brickSize;
  let lastDir: 1 | -1 | 0 = 0;
  let lastTime = candles[0].time;

  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const price = c.close;
    if (!Number.isFinite(price)) continue;
    let diff = price - lastBrickClose;
    let candleBricks = 0;

    while (Math.abs(diff) >= brickSize && candleBricks < MAX_BRICKS_PER_CANDLE) {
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
      candleBricks += 1;
    }
  }

  const trimmed =
    bricks.length > MAX_RENKO_BRICKS ? bricks.slice(bricks.length - MAX_RENKO_BRICKS) : bricks;
  return trimmed.length >= 2 ? trimmed : candles;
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
  if (!Number.isFinite(unixSec)) return '';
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
    return new Date(unixSec * 1000)
      .toISOString()
      .replace('T', ' ')
      .slice(0, includeSeconds ? 19 : 16);
  }
}

const tickMarkFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getTickMarkFormatter(tz: TimezoneId, kind: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${tz}|${kind}`;
  let fmt = tickMarkFormatterCache.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...options });
    tickMarkFormatterCache.set(key, fmt);
  }
  return fmt;
}

/**
 * Formats Lightweight Charts X-axis tick marks strictly in the user's selected timezone.
 * tickMarkType matches LWC's TickMarkType enum:
 * 0 = Year, 1 = Month, 2 = DayOfMonth, 3 = Time, 4 = TimeWithSeconds
 */
export function formatTickMarkInTz(
  unixSec: number,
  tickMarkType: number,
  tz: TimezoneId
): string {
  if (!Number.isFinite(unixSec)) return '';
  const date = new Date(unixSec * 1000);
  try {
    switch (tickMarkType) {
      case 0: // Year
        return getTickMarkFormatter(tz, 'year', { year: 'numeric' }).format(date);
      case 1: // Month
        return getTickMarkFormatter(tz, 'month', { month: 'short' }).format(date);
      case 2: { // DayOfMonth
        const dayStr = getTickMarkFormatter(tz, 'day', { day: 'numeric' }).format(date);
        if (dayStr === '1') {
          return getTickMarkFormatter(tz, 'dayMonth', { day: 'numeric', month: 'short' }).format(date);
        }
        return dayStr;
      }
      case 3: // Time (HH:MM)
        return getTickMarkFormatter(tz, 'time', {
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).format(date);
      case 4: // TimeWithSeconds (HH:MM:SS)
        return getTickMarkFormatter(tz, 'timeSec', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hourCycle: 'h23',
        }).format(date);
      default:
        return getTickMarkFormatter(tz, 'time', {
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).format(date);
    }
  } catch {
    const iso = date.toISOString();
    if (tickMarkType === 0) return iso.slice(0, 4);
    if (tickMarkType === 1) return iso.slice(5, 7);
    if (tickMarkType === 2) return iso.slice(8, 10);
    if (tickMarkType === 4) return iso.slice(11, 19);
    return iso.slice(11, 16);
  }
}

export function formatBarCountdown(lastBarTimeSec: number, tfSec: number, nowSec: number): string {
  if (!Number.isFinite(lastBarTimeSec) || !Number.isFinite(tfSec) || !Number.isFinite(nowSec)) {
    return '00:00';
  }
  const nextClose = lastBarTimeSec + Math.max(1, tfSec);
  const rem = Math.max(0, nextClose - nowSec);
  const h = Math.floor(rem / 3600);
  const m = Math.floor((rem % 3600) / 60);
  const s = Math.floor(rem % 60);
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
