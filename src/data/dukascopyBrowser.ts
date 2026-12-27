import type { Candle, SymbolId, Timeframe } from './types';
import { aggregateCandlesByTimeframe } from './replayHelpers';

interface DukaSymbolConfig {
  instrument: string;
  decimals: number;
}

const BROWSER_DUKASCOPY_SYMBOLS: Partial<Record<SymbolId, DukaSymbolConfig>> = {
  'OANDA:XAUUSD': { instrument: 'XAU/USD', decimals: 2 },
  XAGUSD: { instrument: 'XAG/USD', decimals: 3 },
  USOIL: { instrument: 'LIGHT.CMD/USD', decimals: 2 },
  EURUSD: { instrument: 'EUR/USD', decimals: 5 },
  USDJPY: { instrument: 'USD/JPY', decimals: 3 },
  NZDUSD: { instrument: 'NZD/USD', decimals: 5 },
  USDCAD: { instrument: 'USD/CAD', decimals: 5 },
  USDCHF: { instrument: 'USD/CHF', decimals: 5 },
  EURGBP: { instrument: 'EUR/GBP', decimals: 5 },
  USTEC: { instrument: 'USATECH.IDX/USD', decimals: 2 },
  US500: { instrument: 'USA500.IDX/USD', decimals: 2 },
  US30: { instrument: 'USA30.IDX/USD', decimals: 2 },
  DE30: { instrument: 'DEU.IDX/EUR', decimals: 2 },
  UK100: { instrument: 'GBR.IDX/GBP', decimals: 2 },
  SPY: { instrument: 'SPY.US/USD', decimals: 2 },
  DIA: { instrument: 'DIA.US/USD', decimals: 2 },
  'SAXO:XAUUSD': { instrument: 'XAU/USD', decimals: 2 },
  'SAXO:XAGUSD': { instrument: 'XAG/USD', decimals: 3 },
  'SAXO:USOIL': { instrument: 'LIGHT.CMD/USD', decimals: 2 },
  'SAXO:EURUSD': { instrument: 'EUR/USD', decimals: 5 },
  'SAXO:GBPUSD': { instrument: 'GBP/USD', decimals: 5 },
  'SAXO:USDJPY': { instrument: 'USD/JPY', decimals: 3 },
  'SAXO:AUDUSD': { instrument: 'AUD/USD', decimals: 5 },
  'SAXO:NZDUSD': { instrument: 'NZD/USD', decimals: 5 },
  'SAXO:USDCAD': { instrument: 'USD/CAD', decimals: 5 },
  'SAXO:USDCHF': { instrument: 'USD/CHF', decimals: 5 },
  'SAXO:EURGBP': { instrument: 'EUR/GBP', decimals: 5 },
  'SAXO:US500': { instrument: 'USA500.IDX/USD', decimals: 2 },
  'SAXO:US30': { instrument: 'USA30.IDX/USD', decimals: 2 },
  'SAXO:NAS100': { instrument: 'USATECH.IDX/USD', decimals: 2 },
  'SAXO:DE40': { instrument: 'DEU.IDX/EUR', decimals: 2 },
  'SAXO:UK100': { instrument: 'GBR.IDX/GBP', decimals: 2 },
};

export const BROWSER_DUKASCOPY_SYMBOL_IDS: SymbolId[] = Object.keys(
  BROWSER_DUKASCOPY_SYMBOLS
) as SymbolId[];

const BROWSER_DUKA_INTERVAL: Record<Timeframe, { interval: string; needsAgg: boolean }> = {
  '1m': { interval: '1MIN', needsAgg: false },
  '3m': { interval: '1MIN', needsAgg: true },
  '5m': { interval: '5MIN', needsAgg: false },
  '15m': { interval: '15MIN', needsAgg: false },
  '30m': { interval: '30MIN', needsAgg: false },
  '1H': { interval: '1HOUR', needsAgg: false },
  '4H': { interval: '1HOUR', needsAgg: true },
  '1D': { interval: '1HOUR', needsAgg: true },
  '1W': { interval: '1HOUR', needsAgg: true },
  '1M': { interval: '1HOUR', needsAgg: true },
};

export function supportsBrowserDukascopy(symbol: SymbolId): boolean {
  return Boolean(BROWSER_DUKASCOPY_SYMBOLS[symbol]);
}

function roundToDecimals(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

/**
 * Parses raw Dukascopy `chart/json3` tuple rows (`[tsMs, open, high, low, close, volume]`)
 * into ascending UTC-second `Candle[]`.
 */
export function parseDukascopyRawRows(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) return [];
  const out: Candle[] = [];
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i];
    if (!Array.isArray(r) || r.length < 5) continue;
    const tsMs = Number(r[0]);
    const o = Number(r[1]);
    const h = Number(r[2]);
    const l = Number(r[3]);
    const c = Number(r[4]);
    const v = Number(r[5] ?? 0);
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
    out.push({
      time: Math.floor(tsMs / 1000),
      open: o,
      high: Math.max(o, h, l, c),
      low: Math.min(o, h, l, c),
      close: c,
      volume: Number.isFinite(v) && v >= 0 ? v : 0,
    });
  }
  out.sort((a, b) => a.time - b.time);
  const dedup: Candle[] = [];
  for (let i = 0; i < out.length; i++) {
    const bar = out[i];
    const prev = dedup[dedup.length - 1];
    if (prev && prev.time === bar.time) {
      dedup[dedup.length - 1] = bar;
    } else {
      dedup.push(bar);
    }
  }
  return dedup;
}

/**
 * Combines Dukascopy Bid and Ask candles into exact Spot/CFD MID candles
 * matching TradingView OANDA/CFD mid-price display.
 */
export function combineDukascopyBidAskToMid(
  bidBars: Candle[],
  askBars: Candle[],
  decimals: number
): Candle[] {
  if (bidBars.length === 0) return askBars;
  if (askBars.length === 0) return bidBars;

  const askByTime = new Map<number, Candle>();
  for (let i = 0; i < askBars.length; i++) {
    askByTime.set(askBars[i].time, askBars[i]);
  }

  let lastHalfSpread = 0;
  for (let i = bidBars.length - 1; i >= 0; i--) {
    const b = bidBars[i];
    const a = askByTime.get(b.time);
    if (a && a.close >= b.close) {
      lastHalfSpread = (a.close - b.close) / 2;
      break;
    }
  }

  const out: Candle[] = [];
  const seen = new Set<number>();

  for (let i = 0; i < bidBars.length; i++) {
    const b = bidBars[i];
    seen.add(b.time);
    const a = askByTime.get(b.time);
    if (a) {
      const o = roundToDecimals((b.open + a.open) / 2, decimals);
      const h = roundToDecimals((b.high + a.high) / 2, decimals);
      const l = roundToDecimals((b.low + a.low) / 2, decimals);
      const c = roundToDecimals((b.close + a.close) / 2, decimals);
      out.push({
        time: b.time,
        open: o,
        high: Math.max(o, h, l, c),
        low: Math.min(o, h, l, c),
        close: c,
        volume: Number(((b.volume + a.volume) / 2).toFixed(4)),
      });
    } else {
      const o = roundToDecimals(b.open + lastHalfSpread, decimals);
      const h = roundToDecimals(b.high + lastHalfSpread, decimals);
      const l = roundToDecimals(b.low + lastHalfSpread, decimals);
      const c = roundToDecimals(b.close + lastHalfSpread, decimals);
      out.push({
        time: b.time,
        open: o,
        high: Math.max(o, h, l, c),
        low: Math.min(o, h, l, c),
        close: c,
        volume: b.volume,
      });
    }
  }

  for (let i = 0; i < askBars.length; i++) {
    const a = askBars[i];
    if (seen.has(a.time)) continue;
    const o = roundToDecimals(a.open - lastHalfSpread, decimals);
    const h = roundToDecimals(a.high - lastHalfSpread, decimals);
    const l = roundToDecimals(a.low - lastHalfSpread, decimals);
    const c = roundToDecimals(a.close - lastHalfSpread, decimals);
    out.push({
      time: a.time,
      open: o,
      high: Math.max(o, h, l, c),
      low: Math.min(o, h, l, c),
      close: c,
      volume: a.volume,
    });
  }

  out.sort((a, b) => a.time - b.time);
  return out;
}

// Lightweight concurrency & spacing queue so browser JSONP never trips Dukascopy 429 limits
const MAX_CONCURRENT = 2;
const MIN_SPACING_MS = 140;
let activeSlots = 0;
let nextAllowedAt = 0;
const slotQueue: Array<() => void> = [];

async function acquireSlot(priority = false): Promise<void> {
  if (activeSlots >= MAX_CONCURRENT) {
    await new Promise<void>((resolve) => {
      if (priority) {
        slotQueue.unshift(resolve);
      } else {
        slotQueue.push(resolve);
      }
    });
  }
  activeSlots++;
  const now = Date.now();
  const waitMs = Math.max(0, nextAllowedAt - now);
  nextAllowedAt = Math.max(now, nextAllowedAt) + MIN_SPACING_MS;
  if (waitMs > 0) {
    await new Promise((r) => setTimeout(r, waitMs));
  }
}

function releaseSlot(): void {
  activeSlots = Math.max(0, activeSlots - 1);
  const next = slotQueue.shift();
  if (next) next();
}

let jsonpSeq = 0;

function fetchDukascopyJsonpSide(
  instrument: string,
  offerSide: 'B' | 'A',
  interval: string,
  cursorMs: number,
  limit: number,
  signal?: AbortSignal,
  options?: { priority?: boolean; timeoutMs?: number }
): Promise<Candle[]> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve([]);
  }
  if (signal?.aborted) {
    return Promise.resolve([]);
  }

  const safeLimit = Math.min(2500, Math.max(2, Math.floor(limit)));
  const timeoutMs = Math.max(2000, Math.min(15_000, options?.timeoutMs ?? 8_000));

  return (async () => {
    await acquireSlot(Boolean(options?.priority));
    if (signal?.aborted) {
      releaseSlot();
      return [];
    }

    return new Promise<Candle[]>((resolve) => {
      const cbName = `__qrDukaCb_${Date.now().toString(36)}_${++jsonpSeq}`;
      const win = window as unknown as Record<string, unknown>;
      const script = document.createElement('script');
      let settled = false;

      const cleanup = (timedOut = false) => {
        if (timedOut) {
          win[cbName] = () => {};
          setTimeout(() => {
            try {
              delete win[cbName];
            } catch {
              win[cbName] = undefined;
            }
          }, 15_000);
        } else {
          try {
            delete win[cbName];
          } catch {
            win[cbName] = undefined;
          }
        }
        if (script.parentNode) {
          script.parentNode.removeChild(script);
        }
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
        clearTimeout(timer);
      };

      const finish = (bars: Candle[], timedOut = false) => {
        if (settled) return;
        settled = true;
        cleanup(timedOut);
        releaseSlot();
        resolve(bars);
      };

      const onAbort = () => finish([], true);
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      const timer = setTimeout(() => finish([], true), timeoutMs);

      win[cbName] = (payload: unknown) => {
        finish(parseDukascopyRawRows(payload), false);
      };

      script.async = true;
      // Dukascopy freeserv requires a Referer header; 'origin' sends only the page origin (e.g. https://hamza-op.github.io/).
      script.referrerPolicy = 'origin';
      script.onerror = () => finish([]);
      script.src =
        `https://freeserv.dukascopy.com/2.0/index.php` +
        `?path=chart/json3` +
        `&instrument=${encodeURIComponent(instrument)}` +
        `&offer_side=${offerSide}` +
        `&interval=${encodeURIComponent(interval)}` +
        `&splits=true` +
        `&stocks=true` +
        `&time_direction=P` +
        `&timestamp=${Math.floor(cursorMs)}` +
        `&limit=${safeLimit}` +
        `&jsonp=${cbName}`;

      try {
        (document.head || document.documentElement).appendChild(script);
      } catch {
        finish([]);
      }
    });
  })();
}

interface CacheEntry {
  bars: Candle[];
  bid: number | null;
  ask: number | null;
  fetchedAt: number;
}

const browserDukaCache = new Map<string, CacheEntry>();
const browserDukaInFlight = new Map<string, Promise<CacheEntry>>();

/**
 * Fetches live or historical Spot/CFD MID candles directly in the browser via Dukascopy JSONP
 * (zero CORS issues on GitHub Pages). Automatically rolls up 3m from 1m and NY-17:00 4H/1D/1W/1M from 1H.
 */
export async function fetchBrowserDukascopyMidCandles(
  symbol: SymbolId,
  tf: Timeframe,
  limit: number,
  options?: { cursorSec?: number; maxAgeMs?: number; signal?: AbortSignal; priority?: boolean; timeoutMs?: number }
): Promise<{ bars: Candle[]; bid: number | null; ask: number | null }> {
  const cfg = BROWSER_DUKASCOPY_SYMBOLS[symbol];
  if (!cfg || typeof window === 'undefined') {
    return { bars: [], bid: null, ask: null };
  }

  const tfInfo = BROWSER_DUKA_INTERVAL[tf];
  const isHistorical = options?.cursorSec != null;
  const cursorMs = isHistorical
    ? (Math.floor(options!.cursorSec!) + 60) * 1000
    : Date.now() + 60_000;

  let fetchLimit = limit + 4;
  if (tf === '3m') {
    fetchLimit = Math.min(2500, limit * 3 + 12);
  } else if (tf === '4H') {
    fetchLimit = Math.min(2500, limit * 4 + 24);
  } else if (tf === '1D') {
    fetchLimit = Math.min(2500, limit * 24 + 48);
  } else if (tf === '1W' || tf === '1M') {
    fetchLimit = 2500;
  } else {
    fetchLimit = Math.min(2500, Math.max(4, limit + 4));
  }

  const cacheBucket = isHistorical ? Math.floor(options!.cursorSec! / 60) : 'live';
  const cacheKey = `${cfg.instrument}:${cfg.decimals}:${tf}:${cacheBucket}:${fetchLimit}`;
  const ttlMs = options?.maxAgeMs ?? (isHistorical ? 120_000 : 8_000);
  const hit = browserDukaCache.get(cacheKey);
  if (hit && Date.now() - hit.fetchedAt < ttlMs) {
    return { bars: hit.bars, bid: hit.bid, ask: hit.ask };
  }

  const inflight = browserDukaInFlight.get(cacheKey);
  if (inflight) {
    if (options?.signal?.aborted) return { bars: [], bid: null, ask: null };
    const res = await inflight;
    if (options?.signal?.aborted) return { bars: [], bid: null, ask: null };
    return { bars: res.bars, bid: res.bid, ask: res.ask };
  }

  const sideOpts = { priority: options?.priority, timeoutMs: options?.timeoutMs };

  const work = (async (): Promise<CacheEntry> => {
    try {
      // Do not bind a single caller's AbortSignal to a shared coalesced fetch.
      const [bidBars, askBars] = await Promise.all([
        fetchDukascopyJsonpSide(cfg.instrument, 'B', tfInfo.interval, cursorMs, fetchLimit, undefined, sideOpts),
        fetchDukascopyJsonpSide(cfg.instrument, 'A', tfInfo.interval, cursorMs, fetchLimit, undefined, sideOpts),
      ]);

      let mid = combineDukascopyBidAskToMid(bidBars, askBars, cfg.decimals);
      if (isHistorical) {
        mid = mid.filter((b) => b.time <= options!.cursorSec!);
      }
      if (tfInfo.needsAgg && mid.length > 0) {
        mid = aggregateCandlesByTimeframe(mid, tf, symbol);
      }
      if (mid.length > limit) {
        mid = mid.slice(mid.length - limit);
      }

      const bid = bidBars.length > 0 ? bidBars[bidBars.length - 1].close : null;
      const ask = askBars.length > 0 ? askBars[askBars.length - 1].close : null;
      const entry: CacheEntry = { bars: mid, bid, ask, fetchedAt: Date.now() };

      if (mid.length > 0) {
        browserDukaCache.set(cacheKey, entry);
        if (browserDukaCache.size > 40) {
          const oldest = browserDukaCache.keys().next().value;
          if (oldest) browserDukaCache.delete(oldest);
        }
      }
      return entry;
    } finally {
      browserDukaInFlight.delete(cacheKey);
    }
  })();

  browserDukaInFlight.set(cacheKey, work);
  const res = await work;
  if (options?.signal?.aborted) return { bars: [], bid: null, ask: null };
  return { bars: res.bars, bid: res.bid, ask: res.ask };
}
