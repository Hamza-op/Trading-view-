import { wasmCombineBidAskMid } from '../src/engine/rustDataEngine.ts';

export interface PriceCandleBar {
  time: number; // UTC seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

function roundToDecimals(value: number, decimals?: number): number {
  if (decimals == null) return value;
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

/**
 * Safely parses Dukascopy freeserv JSONP responses (`cb([[tsMs, o, h, l, c, v], ...])`).
 * Returns strictly ascending, deduplicated OHLCV bars in UTC seconds.
 */
export function parseDukascopyJsonpBars(text: string): PriceCandleBar[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const start = trimmed.indexOf('(');
  const end = trimmed.lastIndexOf(')');
  const jsonSlice =
    start !== -1 && end > start ? trimmed.slice(start + 1, end).trim() : trimmed;

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonSlice);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) return [];

  const byTime = new Map<number, PriceCandleBar>();
  for (let i = 0; i < parsed.length; i++) {
    const row = parsed[i];
    if (!Array.isArray(row) || row.length < 5) continue;
    const tsMs = Number(row[0]);
    const o = Number(row[1]);
    const h = Number(row[2]);
    const l = Number(row[3]);
    const c = Number(row[4]);
    const v = row.length >= 6 ? Number(row[5]) : 0;

    if (
      !Number.isFinite(tsMs) ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c) ||
      tsMs <= 0 ||
      o <= 0 ||
      h <= 0 ||
      l <= 0 ||
      c <= 0
    ) {
      continue;
    }

    const time = Math.floor(tsMs / 1000);
    byTime.set(time, {
      time,
      open: o,
      high: Math.max(o, h, l, c),
      low: Math.min(o, h, l, c),
      close: c,
      volume: Number.isFinite(v) && v >= 0 ? v : 0,
    });
  }

  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

/**
 * Combines Dukascopy Bid and Ask candles into TradingView-standard MID candles `(Bid + Ask) / 2`.
 * Preserves OHLC invariants and gracefully falls back to single-side bars when only one side exists.
 */
export function combineBidAskToMidCandles(
  bidBars: PriceCandleBar[],
  askBars: PriceCandleBar[],
  decimals?: number
): PriceCandleBar[] {
  if (bidBars.length === 0 && askBars.length === 0) return [];
  const wasmMid = wasmCombineBidAskMid(bidBars, askBars, decimals);
  if (wasmMid) return wasmMid;
  if (askBars.length === 0) {
    return decimals == null
      ? bidBars.slice()
      : bidBars.map((b) => ({
          ...b,
          open: roundToDecimals(b.open, decimals),
          high: roundToDecimals(b.high, decimals),
          low: roundToDecimals(b.low, decimals),
          close: roundToDecimals(b.close, decimals),
        }));
  }
  if (bidBars.length === 0) {
    return decimals == null
      ? askBars.slice()
      : askBars.map((a) => ({
          ...a,
          open: roundToDecimals(a.open, decimals),
          high: roundToDecimals(a.high, decimals),
          low: roundToDecimals(a.low, decimals),
          close: roundToDecimals(a.close, decimals),
        }));
  }

  const askByTime = new Map<number, PriceCandleBar>();
  for (let i = 0; i < askBars.length; i++) {
    askByTime.set(askBars[i].time, askBars[i]);
  }

  const seen = new Set<number>();
  const out: PriceCandleBar[] = [];

  for (let i = 0; i < bidBars.length; i++) {
    const b = bidBars[i];
    seen.add(b.time);
    const a = askByTime.get(b.time);
    if (a) {
      const open = roundToDecimals((b.open + a.open) / 2, decimals);
      const close = roundToDecimals((b.close + a.close) / 2, decimals);
      const rawHigh = roundToDecimals((b.high + a.high) / 2, decimals);
      const rawLow = roundToDecimals((b.low + a.low) / 2, decimals);
      out.push({
        time: b.time,
        open,
        high: Math.max(open, close, rawHigh, rawLow),
        low: Math.min(open, close, rawHigh, rawLow),
        close,
        volume: b.volume > 0 ? b.volume : a.volume,
      });
    } else {
      out.push({
        time: b.time,
        open: roundToDecimals(b.open, decimals),
        high: roundToDecimals(b.high, decimals),
        low: roundToDecimals(b.low, decimals),
        close: roundToDecimals(b.close, decimals),
        volume: b.volume,
      });
    }
  }

  for (let i = 0; i < askBars.length; i++) {
    const a = askBars[i];
    if (seen.has(a.time)) continue;
    out.push({
      time: a.time,
      open: roundToDecimals(a.open, decimals),
      high: roundToDecimals(a.high, decimals),
      low: roundToDecimals(a.low, decimals),
      close: roundToDecimals(a.close, decimals),
      volume: a.volume,
    });
  }

  out.sort((x, y) => x.time - y.time);
  return out;
}

/**
 * Computes the accurate previous completed UTC trading day close for Watchlist daily change & %.
 */
export function computeDailyPrevClose(
  dailyBars: PriceCandleBar[],
  latestBarTimeSec?: number
): number | null {
  if (dailyBars.length === 0) return null;
  const sorted = dailyBars.slice().sort((a, b) => a.time - b.time);

  if (latestBarTimeSec != null) {
    const latestDayStart = Math.floor(latestBarTimeSec / 86400) * 86400;
    for (let i = sorted.length - 1; i >= 0; i--) {
      if (sorted[i].time < latestDayStart) {
        return sorted[i].close;
      }
    }
  }

  if (sorted.length >= 2) {
    return sorted[sorted.length - 2].close;
  }
  return sorted[0].open;
}

/**
 * Stitches strictly completed HTF bars (< bucketStartSec) with strictly bounded sub-bars
 * inside [bucketStartSec, asOfSec] into an exact zero-look-ahead partial bar.
 * Guarantees 1m, 5m, 15m, 30m, 1H, 4H, and 1D all share the exact same spot close at `asOfSec`.
 */
export function stitchHistoricalPartialCandle(
  completedHtfBars: PriceCandleBar[],
  subBars: PriceCandleBar[],
  bucketStartSec: number,
  asOfSec: number,
  maxLimit?: number,
  sessionStartSec = bucketStartSec
): PriceCandleBar[] {
  const base = completedHtfBars.filter((b) => b.time < bucketStartSec);
  const inBucket = subBars
    .filter((b) => b.time >= sessionStartSec && b.time <= asOfSec)
    .sort((a, b) => a.time - b.time);

  if (inBucket.length > 0) {
    let high = inBucket[0].high;
    let low = inBucket[0].low;
    let volume = 0;
    for (let i = 0; i < inBucket.length; i++) {
      if (inBucket[i].high > high) high = inBucket[i].high;
      if (inBucket[i].low < low) low = inBucket[i].low;
      const v = inBucket[i].volume;
      if (Number.isFinite(v) && v >= 0) volume += v;
    }
    base.push({
      time: bucketStartSec,
      open: inBucket[0].open,
      high,
      low,
      close: inBucket[inBucket.length - 1].close,
      volume,
    });
  }

  if (maxLimit != null && base.length > maxLimit) {
    return base.slice(base.length - maxLimit);
  }
  return base;
}

