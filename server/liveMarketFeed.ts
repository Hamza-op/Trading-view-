import type { Express, Request, Response } from 'express';
import fs from 'fs';
import WebSocket from 'ws';
import {
  ALL_SYMBOLS,
  MARKET_DB_PATH,
  SYMBOL_SOURCES,
  insertBarsBatch,
  openMarketDb,
  type RawBar1m,
} from '../scripts/data/db.ts';
import type { SymbolId, Timeframe } from '../src/data/types.ts';

import {
  combineBidAskToMidCandles,
  computeDailyPrevClose,
  parseDukascopyJsonpBars,
  stitchHistoricalPartialCandle,
} from './feedPricing.ts';
import {
  fetchTvScannerQuotes,
  hasTvScannerMapping,
  TV_SCANNER_NON_CRYPTO_SYMBOLS,
} from '../src/data/tvScanner.ts';
import { fetchYahooChartBars } from '../scripts/data/sources/yahoo.ts';
import {
  aggregateCandlesByTimeframe,
  getBucketSessionRange,
  getUtcBucketStart,
} from '../src/data/replayHelpers.ts';
import { wasmMergeCandles } from '../src/engine/rustDataEngine.ts';

export interface LiveCandleBar {
  time: number; // UTC seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface LiveTickPayload {
  symbol: SymbolId;
  price: number;
  bid?: number;
  ask?: number;
  prevClose: number;
  candle: LiveCandleBar;
  /** Last 2-3 authoritative 1m bars so clients finalize closed minutes with zero drift */
  recentBars?: LiveCandleBar[];
  /** Authoritative timeframe bars from TradingView OANDA scanner (1m/5m/15m/30m/1H/4H/1D) */
  tfCandles?: Partial<Record<Timeframe, LiveCandleBar>>;
  isFinal: boolean;
  source: 'binance' | 'oanda' | 'dukascopy' | 'swissquote' | 'yahoo' | 'tradingview';
  updatedAt: number;
}

const BINANCE_REST_HOSTS = [
  'https://data-api.binance.vision',
  'https://api.binance.com',
];

const BINANCE_WS_URLS = [
  'wss://data-stream.binance.vision/stream?streams=btcusdt@kline_1m/btcusdt@bookTicker',
  'wss://stream.binance.com:9443/stream?streams=btcusdt@kline_1m/btcusdt@bookTicker',
];

/**
 * Optional native OANDA v20 REST instrument mapping.
 * When `OANDA_API_KEY` is configured in `.env`, non-crypto instruments use OANDA's official
 * midpoint (`price=MBA`) candles for exact 1:1 TradingView `OANDA:*` parity on 1m/3m/5m/15m.
 */
const OANDA_SYMBOL_MAP: Partial<Record<SymbolId, { instrument: string; decimals: number }>> = {
  'OANDA:XAUUSD': { instrument: 'XAU_USD', decimals: 2 },
  XAGUSD: { instrument: 'XAG_USD', decimals: 3 },
  USOIL: { instrument: 'WTICO_USD', decimals: 2 },
  EURUSD: { instrument: 'EUR_USD', decimals: 5 },
  USDJPY: { instrument: 'USD_JPY', decimals: 3 },
  NZDUSD: { instrument: 'NZD_USD', decimals: 5 },
  USDCAD: { instrument: 'USD_CAD', decimals: 5 },
  USDCHF: { instrument: 'USD_CHF', decimals: 5 },
  EURGBP: { instrument: 'EUR_GBP', decimals: 5 },
  USTEC: { instrument: 'NAS100_USD', decimals: 2 },
  US500: { instrument: 'SPX500_USD', decimals: 2 },
  US30: { instrument: 'US30_USD', decimals: 2 },
  DE30: { instrument: 'DE30_EUR', decimals: 2 },
  UK100: { instrument: 'UK100_GBP', decimals: 2 },
};

const OANDA_GRANULARITY_MAP: Record<Timeframe, { granularity: string; needsAgg: boolean }> = {
  '1m': { granularity: 'M1', needsAgg: false },
  '3m': { granularity: 'M1', needsAgg: true },
  '5m': { granularity: 'M5', needsAgg: false },
  '15m': { granularity: 'M15', needsAgg: false },
  '30m': { granularity: 'M30', needsAgg: false },
  '1H': { granularity: 'H1', needsAgg: false },
  '4H': { granularity: 'H4', needsAgg: false },
  '1D': { granularity: 'D', needsAgg: false },
  '1W': { granularity: 'W', needsAgg: false },
  '1M': { granularity: 'M', needsAgg: false },
};

function getOandaConfig(): { token: string; baseUrl: string } | null {
  const token = process.env.OANDA_API_KEY?.trim();
  if (!token) return null;
  const env = (process.env.OANDA_ENV ?? 'practice').trim().toLowerCase();
  const baseUrl =
    env === 'live'
      ? 'https://api-fxtrade.oanda.com/v3'
      : 'https://api-fxpractice.oanda.com/v3';
  return { token, baseUrl };
}

/**
 * Primary institutional Spot/CFD instruments on Dukascopy freeserv (Bid + Ask -> MID)
 * matching TradingView OANDA/FOREXCOM/TVC spot & CFD mid-price charts across all non-crypto markets.
 */
const DUKASCOPY_SYMBOL_MAP: Partial<Record<SymbolId, { instrument: string; decimals: number }>> = {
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

const DUKASCOPY_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Referer: 'https://freeserv.dukascopy.com/',
  Accept: '*/*',
};

/** Institutional Spot BBO quote fallback (pure Spot, never Futures) if Dukascopy live poll ever times out */
const SWISSQUOTE_SPOT_MAP: Partial<Record<SymbolId, { path: string; decimals: number }>> = {
  'OANDA:XAUUSD': { path: 'XAU/USD', decimals: 2 },
  XAGUSD: { path: 'XAG/USD', decimals: 3 },
  EURUSD: { path: 'EUR/USD', decimals: 5 },
  USDJPY: { path: 'USD/JPY', decimals: 3 },
  NZDUSD: { path: 'NZD/USD', decimals: 5 },
  USDCAD: { path: 'USD/CAD', decimals: 5 },
  USDCHF: { path: 'USD/CHF', decimals: 5 },
  EURGBP: { path: 'EUR/GBP', decimals: 5 },
  'SAXO:XAUUSD': { path: 'XAU/USD', decimals: 2 },
  'SAXO:XAGUSD': { path: 'XAG/USD', decimals: 3 },
  'SAXO:EURUSD': { path: 'EUR/USD', decimals: 5 },
  'SAXO:GBPUSD': { path: 'GBP/USD', decimals: 5 },
  'SAXO:USDJPY': { path: 'USD/JPY', decimals: 3 },
  'SAXO:AUDUSD': { path: 'AUD/USD', decimals: 5 },
  'SAXO:NZDUSD': { path: 'NZD/USD', decimals: 5 },
  'SAXO:USDCAD': { path: 'USD/CAD', decimals: 5 },
  'SAXO:USDCHF': { path: 'USD/CHF', decimals: 5 },
  'SAXO:EURGBP': { path: 'EUR/GBP', decimals: 5 },
};

const BINANCE_INTERVAL_MAP: Record<Timeframe, string> = {
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1H': '1h',
  '4H': '4h',
  '1D': '1d',
  '1W': '1w',
  '1M': '1M',
};

const DUKASCOPY_INTERVAL_MAP: Record<Timeframe, { interval: string; needsAgg: boolean }> = {
  '1m': { interval: '1MIN', needsAgg: false },
  '3m': { interval: '1MIN', needsAgg: true },
  '5m': { interval: '5MIN', needsAgg: false },
  '15m': { interval: '15MIN', needsAgg: false },
  '30m': { interval: '30MIN', needsAgg: false },
  '1H': { interval: '1HOUR', needsAgg: false },
  '4H': { interval: '4HOUR', needsAgg: false },
  '1D': { interval: '1DAY', needsAgg: false },
  '1W': { interval: '1WEEK', needsAgg: false },
  '1M': { interval: '1MONTH', needsAgg: false },
};

const TF_SECONDS_MAP: Record<Timeframe, number> = {
  '1m': 60,
  '3m': 180,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1H': 3600,
  '4H': 14400,
  '1D': 86400,
  '1W': 604800,
  '1M': 2592000,
};

interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}

const candleCache = new Map<string, CacheEntry<LiveCandleBar[]>>();
const inFlightFetches = new Map<string, Promise<LiveCandleBar[]>>();

export function aggregateLiveBars(
  bars: LiveCandleBar[],
  tf: Timeframe,
  symbol?: SymbolId
): LiveCandleBar[] {
  return aggregateCandlesByTimeframe(bars, tf, symbol);
}

export function mergeCandlesByTime(base: LiveCandleBar[], tail: LiveCandleBar[]): LiveCandleBar[] {
  if (tail.length === 0) return base;
  if (base.length === 0) return tail;
  const wasmMerged = wasmMergeCandles(base, tail);
  if (wasmMerged) return wasmMerged;
  const map = new Map<number, LiveCandleBar>();
  for (const c of base) map.set(c.time, c);
  for (const c of tail) map.set(c.time, c);
  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

const DUKASCOPY_MIN_INTERVAL_MS = Math.max(
  40,
  Number(process.env.DUKASCOPY_INTERVAL_MS) || 260
);
const DUKASCOPY_MAX_CONCURRENT = Math.max(
  1,
  Math.min(8, Number(process.env.DUKASCOPY_CONCURRENCY) || 2)
);
let dukaActive = 0;
let dukaNextAllowedAt = 0;
let dukaAdaptivePenaltyMs = 0;
const dukaWaiters: Array<() => void> = [];

async function acquireDukascopySlot(): Promise<void> {
  while (dukaActive >= DUKASCOPY_MAX_CONCURRENT) {
    await new Promise<void>((resolve) => dukaWaiters.push(resolve));
  }
  dukaActive++;
  const now = Date.now();
  const waitMs = Math.max(0, dukaNextAllowedAt - now);
  dukaNextAllowedAt =
    Math.max(now, dukaNextAllowedAt) + DUKASCOPY_MIN_INTERVAL_MS + dukaAdaptivePenaltyMs;
  if (waitMs > 0) {
    await new Promise((r) => setTimeout(r, waitMs));
  }
}

function releaseDukascopySlot(): void {
  dukaActive = Math.max(0, dukaActive - 1);
  const next = dukaWaiters.shift();
  if (next) next();
}

async function fetchDukascopySide(
  dukaInstrument: string,
  offerSide: 'B' | 'A',
  interval: string,
  cursorMs: number,
  limit: number
): Promise<LiveCandleBar[]> {
  const safeLimit = Math.min(5000, Math.max(2, Math.floor(limit)));
  const url =
    `https://freeserv.dukascopy.com/2.0/index.php` +
    `?path=chart/json3` +
    `&instrument=${encodeURIComponent(dukaInstrument)}` +
    `&offer_side=${offerSide}` +
    `&interval=${interval}` +
    `&splits=true` +
    `&stocks=true` +
    `&time_direction=P` +
    `&timestamp=${Math.floor(cursorMs)}` +
    `&limit=${safeLimit}` +
    `&jsonp=cb`;

  const maxAttempts = 5;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let status = 0;
    await acquireDukascopySlot();
    try {
      const res = await fetch(url, {
        headers: DUKASCOPY_HEADERS,
        signal: AbortSignal.timeout(12_000),
      });
      status = res.status;
      if (status === 429) {
        dukaAdaptivePenaltyMs = Math.min(400, dukaAdaptivePenaltyMs + 90);
      } else if (res.ok) {
        if (dukaAdaptivePenaltyMs > 0) {
          dukaAdaptivePenaltyMs = Math.max(0, dukaAdaptivePenaltyMs - 15);
        }
        const text = await res.text();
        const parsed = parseDukascopyJsonpBars(text);
        if (parsed.length > 0 || attempt === maxAttempts - 1) return parsed;
      }
    } catch {
      // Retry on transient network / timeout error
    } finally {
      releaseDukascopySlot();
    }
    if (attempt < maxAttempts - 1) {
      const backoffMs =
        status === 429 ? 2000 * (attempt + 1) : 600 * (attempt + 1);
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }
  return [];
}

async function fetchSwissquoteSpotQuote(
  symbol: SymbolId
): Promise<{ price: number; bid: number; ask: number } | null> {
  const cfg = SWISSQUOTE_SPOT_MAP[symbol];
  if (!cfg) return null;
  const url = `https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/${cfg.path}`;
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as Array<{
      spreadProfilePrices?: Array<{ spreadProfile?: string; bid?: number; ask?: number }>;
    }>;
    if (!Array.isArray(json)) return null;
    for (const venue of json) {
      const profiles = venue?.spreadProfilePrices;
      if (!Array.isArray(profiles) || profiles.length === 0) continue;
      const preferred =
        profiles.find((p) => p.spreadProfile === 'standard' || p.spreadProfile === 'prime') ??
        profiles[0];
      const bid = Number(preferred?.bid);
      const ask = Number(preferred?.ask);
      if (Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask > 0) {
        const factor = Math.pow(10, cfg.decimals);
        const price = Math.round(((bid + ask) / 2) * factor) / factor;
        return { price, bid, ask };
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchDukascopyDualSide(
  instrument: string,
  interval: string,
  cursorMs: number,
  limit: number
): Promise<{ bidBars: LiveCandleBar[]; askBars: LiveCandleBar[]; completeMid: boolean }> {
  let [bidBars, askBars] = await Promise.all([
    fetchDukascopySide(instrument, 'B', interval, cursorMs, limit),
    fetchDukascopySide(instrument, 'A', interval, cursorMs, limit),
  ]);
  // If one side transiently returned empty while the other succeeded, retry ONLY the missing side
  // so historical MID bars never silently degrade to single-sided Bid or Ask.
  if (bidBars.length > 0 && askBars.length === 0) {
    await new Promise((r) => setTimeout(r, 400));
    askBars = await fetchDukascopySide(instrument, 'A', interval, cursorMs, limit);
  } else if (askBars.length > 0 && bidBars.length === 0) {
    await new Promise((r) => setTimeout(r, 400));
    bidBars = await fetchDukascopySide(instrument, 'B', interval, cursorMs, limit);
  }
  return {
    bidBars,
    askBars,
    completeMid: bidBars.length > 0 && askBars.length > 0,
  };
}

const hourlyHistoryCache = new Map<
  string,
  CacheEntry<{ bars: LiveCandleBar[]; latestBid: number | null; latestAsk: number | null; completeMid: boolean }>
>();

async function fetchDukascopyHourlyMidHistory(
  symbol: SymbolId,
  instrument: string,
  decimals: number,
  cursorMs: number,
  chunks: number,
  firstChunkLimit = 5000
): Promise<{ bars: LiveCandleBar[]; latestBid: number | null; latestAsk: number | null; completeMid: boolean }> {
  const bucketedHourCursor = Math.floor(cursorMs / 3600_000);
  const reqBars = chunks > 1 ? chunks * 5000 : firstChunkLimit;
  // Check exact or larger cached chunk count for this symbol+hour cursor
  for (const [k, hit] of hourlyHistoryCache.entries()) {
    if (!k.startsWith(`${symbol}:${bucketedHourCursor}:`)) continue;
    const cachedReq = Number(k.split(':')[2]);
    if (cachedReq >= reqBars && Date.now() - hit.fetchedAt < 120_000 && hit.data.completeMid) {
      hourlyHistoryCache.delete(k);
      hourlyHistoryCache.set(k, hit);
      return hit.data;
    }
  }

  let curCursor = cursorMs;
  const collected: LiveCandleBar[] = [];
  let latestBid: number | null = null;
  let latestAsk: number | null = null;
  let allCompleteMid = true;

  for (let i = 0; i < chunks; i++) {
    const chunkLimit = i === 0 && chunks === 1 ? firstChunkLimit : 5000;
    const { bidBars: bidChunk, askBars: askChunk, completeMid } = await fetchDukascopyDualSide(
      instrument,
      '1HOUR',
      curCursor,
      chunkLimit
    );
    if (!completeMid) allCompleteMid = false;
    if (i === 0) {
      latestBid = bidChunk.length > 0 ? bidChunk[bidChunk.length - 1].close : null;
      latestAsk = askChunk.length > 0 ? askChunk[askChunk.length - 1].close : null;
    }
    const midChunk = combineBidAskToMidCandles(bidChunk, askChunk, decimals);
    if (midChunk.length === 0) break;
    collected.push(...midChunk);
    const earliestSec = midChunk[0].time;
    const nextCursor = earliestSec * 1000;
    if (nextCursor >= curCursor || midChunk.length < Math.min(4000, chunkLimit - 50)) break;
    curCursor = nextCursor;
  }

  const dedup = new Map<number, LiveCandleBar>();
  for (const b of collected) dedup.set(b.time, b);
  const bars = Array.from(dedup.values()).sort((a, b) => a.time - b.time);
  const result = { bars, latestBid, latestAsk, completeMid: allCompleteMid && bars.length > 0 };
  if (result.completeMid) {
    hourlyHistoryCache.set(`${symbol}:${bucketedHourCursor}:${reqBars}`, {
      data: result,
      fetchedAt: Date.now(),
    });
    if (hourlyHistoryCache.size > 40) {
      const oldest = hourlyHistoryCache.keys().next().value;
      if (oldest) hourlyHistoryCache.delete(oldest);
    }
  }
  return result;
}

async function fetchDukascopyMidCandles(
  symbol: SymbolId,
  tf: Timeframe,
  limit: number,
  options?: { afterTs?: number; asOf?: number }
): Promise<{ bars: LiveCandleBar[]; latestBid: number | null; latestAsk: number | null; completeMid: boolean }> {
  const cfg = DUKASCOPY_SYMBOL_MAP[symbol];
  if (!cfg) return { bars: [], latestBid: null, latestAsk: null, completeMid: false };

  const cursorMs =
    options?.asOf != null ? (options.asOf + 60) * 1000 : Date.now() + 60_000;

  // Build NY-17:00 session HTF bars (4H/1D/1W/1M) from Dukascopy 1HOUR MID instead of
  // Dukascopy's 00:00 UTC pre-bucketed HTF bars so all timestamps & rollovers match TradingView OANDA:*.
  if (tf === '4H' || tf === '1D' || tf === '1W' || tf === '1M') {
    const chunks =
      tf === '4H'
        ? limit > 900
          ? 2
          : 1
        : tf === '1D'
          ? limit > 420
            ? 3
            : limit > 210
              ? 2
              : 1
          : limit <= 20
            ? 1
            : 3;

    // Fetch only the required 1H history for small requests (e.g. 1D limit=14 -> 560 bars instead of 5000)
    const firstChunkLimit =
      chunks === 1
        ? tf === '4H'
          ? Math.min(5000, Math.max(300, (limit + 8) * 5))
          : tf === '1D'
            ? Math.min(5000, Math.max(320, (limit + 6) * 28))
            : Math.min(5000, Math.max(400, (limit + 2) * 140))
        : 5000;

    const hourly = await fetchDukascopyHourlyMidHistory(
      symbol,
      cfg.instrument,
      cfg.decimals,
      cursorMs,
      chunks,
      firstChunkLimit
    );

    let hourBars = hourly.bars;
    if (options?.asOf != null) {
      hourBars = hourBars.filter((b) => b.time <= options.asOf!);
    }

    let midBars = aggregateLiveBars(hourBars, tf, symbol);

    // If long-horizon 1W/1M history needs bars older than ~30 months of 1HOUR chunks, prepend pre-cutoff native bars
    // (Skip for small incremental tail refreshes where limit <= 20 so cron refreshes stay sub-30s.)
    if ((tf === '1W' || tf === '1M') && limit > 20 && midBars.length < limit && hourBars.length > 0) {
      const earliestCutoff = midBars[0].time;
      const { interval } = DUKASCOPY_INTERVAL_MAP[tf];
      const { bidBars: oldBid, askBars: oldAsk } = await fetchDukascopyDualSide(
        cfg.instrument,
        interval,
        earliestCutoff * 1000,
        limit + 4
      );
      if (oldBid.length > 0 || oldAsk.length > 0) {
        const oldMid = combineBidAskToMidCandles(oldBid, oldAsk, cfg.decimals)
          .map((b) => ({ ...b, time: getUtcBucketStart(b.time, tf, symbol) }))
          .filter((b) => b.time < earliestCutoff);
        midBars = mergeCandlesByTime(oldMid, midBars);
      }
    }

    if (options?.afterTs != null) {
      midBars = midBars.filter((b) => b.time >= options.afterTs!);
    }
    if (midBars.length > limit) {
      midBars = midBars.slice(midBars.length - limit);
    }
    return {
      bars: midBars,
      latestBid: hourly.latestBid,
      latestAsk: hourly.latestAsk,
      completeMid: hourly.completeMid,
    };
  }

  const { interval, needsAgg } = DUKASCOPY_INTERVAL_MAP[tf];
  const fetchLimit = needsAgg ? Math.min(4500, limit * 3 + 12) : Math.min(5000, limit + 4);

  const { bidBars, askBars, completeMid } = await fetchDukascopyDualSide(
    cfg.instrument,
    interval,
    cursorMs,
    fetchLimit
  );

  if (bidBars.length === 0 && askBars.length === 0) {
    return { bars: [], latestBid: null, latestAsk: null, completeMid: false };
  }

  let midBars = combineBidAskToMidCandles(bidBars, askBars, cfg.decimals);
  // Filter strict upper bound BEFORE aggregating (e.g. 3m from 1m) so the +60s cursor never leaks a future bar
  if (options?.asOf != null) {
    midBars = midBars.filter((b) => b.time <= options.asOf!);
  }
  if (needsAgg) {
    midBars = aggregateLiveBars(midBars, tf, symbol);
  }
  if (options?.afterTs != null) {
    midBars = midBars.filter((b) => b.time >= options.afterTs!);
  }
  if (midBars.length > limit) {
    midBars = midBars.slice(midBars.length - limit);
  }

  const latestBid = bidBars.length > 0 ? bidBars[bidBars.length - 1].close : null;
  const latestAsk = askBars.length > 0 ? askBars[askBars.length - 1].close : null;
  return { bars: midBars, latestBid, latestAsk, completeMid };
}

interface OandaCandleResponse {
  candles?: Array<{
    complete?: boolean;
    volume?: number;
    time?: string;
    mid?: { o?: string; h?: string; l?: string; c?: string };
    bid?: { c?: string };
    ask?: { c?: string };
  }>;
}

/**
 * Fetches official OANDA v20 midpoint candles (`price=MBA`) when `OANDA_API_KEY` is configured.
 * Matches TradingView `OANDA:XAUUSD`, `OANDA:EURUSD`, `OANDA:USDJPY`, `OANDA:NAS100USD`, and `OANDA:DE30EUR`
 * tick-for-tick on all timeframes including 1m, 3m, 5m, and 15m.
 */
async function fetchOandaMidCandles(
  symbol: SymbolId,
  tf: Timeframe,
  limit: number,
  options?: { afterTs?: number; asOf?: number }
): Promise<{ bars: LiveCandleBar[]; latestBid: number | null; latestAsk: number | null } | null> {
  const oandaCfg = getOandaConfig();
  const symCfg = OANDA_SYMBOL_MAP[symbol];
  if (!oandaCfg || !symCfg) return null;

  const { granularity, needsAgg } = OANDA_GRANULARITY_MAP[tf];
  const count = needsAgg ? Math.min(5000, limit * 3 + 12) : Math.min(5000, limit + 4);
  const qs = new URLSearchParams({
    granularity,
    price: 'MBA',
    count: String(Math.max(2, count)),
  });
  if (options?.asOf != null) {
    qs.set('to', String(Math.floor(options.asOf) + 60));
  }

  const url = `${oandaCfg.baseUrl}/instruments/${encodeURIComponent(symCfg.instrument)}/candles?${qs.toString()}`;
  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${oandaCfg.token}`,
        'Accept-Datetime-Format': 'UNIX',
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as OandaCandleResponse;
    const raw = json.candles;
    if (!Array.isArray(raw) || raw.length === 0) {
      return { bars: [], latestBid: null, latestAsk: null };
    }

    const parsed: LiveCandleBar[] = [];
    let latestBid: number | null = null;
    let latestAsk: number | null = null;

    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      const time = Math.floor(Number(c.time));
      const o = Number(c.mid?.o);
      const h = Number(c.mid?.h);
      const l = Number(c.mid?.l);
      const close = Number(c.mid?.c);
      const v = Number(c.volume ?? 0);
      if (
        !Number.isFinite(time) ||
        !Number.isFinite(o) ||
        !Number.isFinite(h) ||
        !Number.isFinite(l) ||
        !Number.isFinite(close) ||
        time <= 0 ||
        o <= 0
      ) {
        continue;
      }
      parsed.push({
        time:
          !needsAgg && (tf === '1D' || tf === '1W' || tf === '1M')
            ? getUtcBucketStart(time, tf, symbol)
            : time,
        open: o,
        high: Math.max(o, h, l, close),
        low: Math.min(o, h, l, close),
        close,
        volume: Number.isFinite(v) && v >= 0 ? v : 0,
      });
      const bidC = Number(c.bid?.c);
      const askC = Number(c.ask?.c);
      if (Number.isFinite(bidC) && bidC > 0) latestBid = bidC;
      if (Number.isFinite(askC) && askC > 0) latestAsk = askC;
    }

    parsed.sort((a, b) => a.time - b.time);
    let bars = parsed;
    if (options?.asOf != null) {
      bars = bars.filter((b) => b.time <= options.asOf!);
    }
    if (needsAgg) {
      bars = aggregateLiveBars(bars, tf, symbol);
    }
    if (options?.afterTs != null) {
      bars = bars.filter((b) => b.time >= options.afterTs!);
    }
    if (bars.length > limit) {
      bars = bars.slice(bars.length - limit);
    }
    return { bars, latestBid, latestAsk };
  } catch {
    return null;
  }
}

async function fetchBinanceKlines(
  tf: Timeframe,
  limit: number,
  startTimeSec?: number,
  endTimeSec?: number
): Promise<LiveCandleBar[]> {
  const interval = BINANCE_INTERVAL_MAP[tf];
  const safeLimit = Math.min(1000, Math.max(2, Math.floor(limit)));

  const params = new URLSearchParams({
    symbol: 'BTCUSDT',
    interval,
    limit: String(safeLimit),
  });
  // When paginating backwards with a wide [startTime, endTime] range, omit startTime
  // so Binance returns the newest `safeLimit` bars ending right at `endTimeSec` with zero gap.
  const tfSec = TF_SECONDS_MAP[tf];
  const shouldOmitStart =
    startTimeSec != null &&
    endTimeSec != null &&
    endTimeSec - startTimeSec > safeLimit * tfSec;
  if (startTimeSec != null && !shouldOmitStart) {
    params.set('startTime', String(Math.floor(startTimeSec) * 1000));
  }
  if (endTimeSec != null) params.set('endTime', String(Math.floor(endTimeSec) * 1000));

  for (const host of BINANCE_REST_HOSTS) {
    try {
      const res = await fetch(`${host}/api/v3/klines?${params.toString()}`, {
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      const rows = (await res.json()) as Array<Array<string | number>>;
      if (!Array.isArray(rows)) continue;
      const out: LiveCandleBar[] = [];
      for (const r of rows) {
        const time = Math.floor(Number(r[0]) / 1000);
        const open = Number(r[1]);
        const high = Number(r[2]);
        const low = Number(r[3]);
        const close = Number(r[4]);
        const volume = Number(r[5]) || 0;
        if (
          Number.isFinite(time) &&
          Number.isFinite(open) &&
          Number.isFinite(high) &&
          Number.isFinite(low) &&
          Number.isFinite(close) &&
          open > 0
        ) {
          out.push({ time, open, high, low, close, volume });
        }
      }
      return out;
    } catch {
      // Try next host
    }
  }
  return [];
}

/**
 * Fetches raw completed candles for a symbol/tf strictly using pure Spot / Spot-Mid feeds.
 * Never falls back to mismatched Cash/Yahoo feeds so historical data has 0% divergence.
 */
async function fetchRawSpotCandles(
  symbol: SymbolId,
  tf: Timeframe,
  limit: number,
  options?: { afterTs?: number; asOf?: number }
): Promise<{ bars: LiveCandleBar[]; cacheable: boolean }> {
  if (symbol === 'BTCUSD') {
    const bars = await fetchBinanceKlines(tf, limit, options?.afterTs, options?.asOf);
    return { bars, cacheable: bars.length > 0 };
  }
  const srcCfg = SYMBOL_SOURCES[symbol];
  if (srcCfg.source === 'yahoo') {
    const bars = await fetchYahooChartBars(srcCfg.sourceSymbol, tf, limit, {
      afterTs: options?.afterTs,
      asOf: options?.asOf,
      decimals: 2,
      symbol,
    });
    return { bars, cacheable: bars.length > 0 };
  }
  // Prefer native OANDA v20 REST midpoint candles when OANDA_API_KEY is configured
  const oanda = await fetchOandaMidCandles(symbol, tf, limit, options);
  if (oanda && oanda.bars.length > 0) {
    return { bars: oanda.bars, cacheable: true };
  }
  const duka = await fetchDukascopyMidCandles(symbol, tf, limit, options);
  return { bars: duka.bars, cacheable: duka.completeMid };
}

/**
 * Fetches strictly bounded Spot sub-bars covering `[bucketStart, asOf]` without exceeding API limits
 * so higher timeframes (`3m`..`1M`) at any past timestamp `asOf` match the `1m` Spot close identically
 * with zero future-minute look-ahead and zero missing partial bar.
 */
async function fetchHistoricalBucketSubBars(
  symbol: SymbolId,
  tf: Timeframe,
  bucketStart: number,
  asOf: number
): Promise<LiveCandleBar[]> {
  const hourBucket = getUtcBucketStart(asOf, '1H', symbol);
  const dayBucket = getUtcBucketStart(asOf, '1D', symbol);
  const bucketRange = getBucketSessionRange(bucketStart, tf, symbol);
  const sessionStart = bucketRange.startTs;

  // Intraday buckets up to 4H (max 240 1m bars): single 1m fetch covers the entire active bucket
  if (tf === '3m' || tf === '5m' || tf === '15m' || tf === '30m' || tf === '1H' || tf === '4H') {
    const mins = Math.min(300, Math.max(5, Math.ceil((asOf - sessionStart) / 60) + 5));
    return (await fetchRawSpotCandles(symbol, '1m', mins, { afterTs: sessionStart, asOf })).bars;
  }

  // 1D bucket: completed 1H bars in [sessionStart, hourBucket - 1] + 1m bars in [hourBucket, asOf]
  if (tf === '1D') {
    const tailMins = Math.min(80, Math.max(5, Math.ceil((asOf - hourBucket) / 60) + 5));
    const [hourlyRes, minuteRes] = await Promise.all([
      hourBucket > sessionStart
        ? fetchRawSpotCandles(symbol, '1H', 30, { afterTs: sessionStart, asOf: hourBucket - 60 })
        : Promise.resolve({ bars: [] as LiveCandleBar[], cacheable: true }),
      fetchRawSpotCandles(symbol, '1m', tailMins, { afterTs: hourBucket, asOf }),
    ]);
    return [
      ...hourlyRes.bars.filter((b) => b.time >= sessionStart && b.time < hourBucket),
      ...minuteRes.bars.filter((b) => b.time >= hourBucket && b.time <= asOf),
    ];
  }

  // 1W / 1M bucket: completed 1D bars + completed 1H bars of active trading day + 1m tail of active hour
  const dayRange = getBucketSessionRange(dayBucket, '1D', symbol);
  const daySessionStart = dayRange.startTs;
  const tailMins = Math.min(80, Math.max(5, Math.ceil((asOf - hourBucket) / 60) + 5));
  const [dailyRes, hourlyRes, minuteRes] = await Promise.all([
    dayBucket > bucketStart
      ? fetchRawSpotCandles(symbol, '1D', 35, { afterTs: bucketStart, asOf: daySessionStart - 60 })
      : Promise.resolve({ bars: [] as LiveCandleBar[], cacheable: true }),
    hourBucket > daySessionStart
      ? fetchRawSpotCandles(symbol, '1H', 30, { afterTs: daySessionStart, asOf: hourBucket - 60 })
      : Promise.resolve({ bars: [] as LiveCandleBar[], cacheable: true }),
    fetchRawSpotCandles(symbol, '1m', tailMins, { afterTs: hourBucket, asOf }),
  ]);
  return [
    ...dailyRes.bars.filter((b) => b.time >= bucketStart && b.time < dayBucket),
    ...hourlyRes.bars.filter((b) => b.time >= daySessionStart && b.time < hourBucket),
    ...minuteRes.bars.filter((b) => b.time >= hourBucket && b.time <= asOf),
  ];
}

/**
 * Fetches TradingView-aligned live & historical Spot candles directly from Binance Spot (BTCUSD)
 * or Dukascopy Spot/CFD MID (Gold/FX/Indices).
 * For historical `asOf` timestamps on timeframes > 1m, stitches strictly completed HTF bars with
 * bounded sub-bars inside `[sessionStart, asOf]` to guarantee zero look-ahead and exact cross-TF parity.
 */
export async function fetchLiveCandlesForSymbol(
  symbol: SymbolId,
  tf: Timeframe,
  limit = 600,
  options?: { afterTs?: number; asOf?: number }
): Promise<LiveCandleBar[]> {
  const isHistorical = options?.asOf != null;
  const ttlMs = isHistorical
    ? 10 * 60_000
    : tf === '1m' || tf === '3m'
      ? 3_000
      : tf === '5m' || tf === '15m'
        ? 5_000
        : tf === '30m' || tf === '1H'
          ? 10_000
          : 20_000;
  const key = `${symbol}:${tf}:${limit}:${options?.afterTs ?? 'all'}:${options?.asOf ?? 'live'}`;
  const cached = candleCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < ttlMs) {
    candleCache.delete(key);
    candleCache.set(key, cached);
    return cached.data;
  }

  const inflight = inFlightFetches.get(key);
  if (inflight) return inflight;

  const task = (async () => {
    try {
      let bars: LiveCandleBar[] = [];
      let cacheable = true;
      const isYahooSource = SYMBOL_SOURCES[symbol].source === 'yahoo';
      const needsHistoricalStitch =
        isHistorical &&
        !isYahooSource &&
        options?.asOf != null &&
        tf !== '1m' &&
        !(symbol !== 'BTCUSD' && tf === '3m'); // Dukascopy 3m already aggregates 1m <= asOf

      if (needsHistoricalStitch && options?.asOf != null) {
        const asOf = options.asOf;
        const bucketStart = getUtcBucketStart(asOf, tf, symbol);
        const sessionStart = getBucketSessionRange(bucketStart, tf, symbol).startTs;
        const completedAsOf = symbol === 'BTCUSD' ? bucketStart - 1 : sessionStart - 60;
        const [completedRes, subBars] = await Promise.all([
          fetchRawSpotCandles(symbol, tf, limit, {
            afterTs: options.afterTs,
            asOf: completedAsOf,
          }),
          fetchHistoricalBucketSubBars(symbol, tf, bucketStart, asOf),
        ]);
        cacheable = completedRes.cacheable;
        bars = stitchHistoricalPartialCandle(
          completedRes.bars.filter((b) => b.time < bucketStart),
          subBars,
          bucketStart,
          asOf,
          limit,
          sessionStart
        );
        if (options.afterTs != null) {
          bars = bars.filter((b) => b.time >= options.afterTs!);
        }
      } else {
        const rawRes = await fetchRawSpotCandles(symbol, tf, limit, options);
        bars = rawRes.bars;
        cacheable = rawRes.cacheable;

        // Live Dukascopy HTF feeds (5m..1D) omit the currently forming candle; stitch it from 1m/1H sub-bars
        const usesNativeOanda = Boolean(getOandaConfig() && OANDA_SYMBOL_MAP[symbol]);
        if (!isHistorical && symbol !== 'BTCUSD' && !isYahooSource && !usesNativeOanda) {
          if (tf !== '1m' && tf !== '3m') {
            const latest1m = (await fetchRawSpotCandles(symbol, '1m', 4)).bars;
            if (latest1m.length > 0) {
              const latest1mTs = latest1m[latest1m.length - 1].time;
              const bucketStart = getUtcBucketStart(latest1mTs, tf, symbol);
              const sessionStart = getBucketSessionRange(bucketStart, tf, symbol).startTs;
              const lastHtfTs = bars.length > 0 ? bars[bars.length - 1].time : -1;
              if (lastHtfTs < bucketStart) {
                const subBars = await fetchHistoricalBucketSubBars(symbol, tf, bucketStart, latest1mTs);
                bars = stitchHistoricalPartialCandle(
                  bars,
                  subBars,
                  bucketStart,
                  latest1mTs,
                  limit,
                  sessionStart
                );
                if (options?.afterTs != null) {
                  bars = bars.filter((b) => b.time >= options.afterTs!);
                }
              }
            }
          }
        }

        // Reconcile the live/latest candle with TradingView scanner OHLC when supported
        if (!isHistorical && symbol !== 'BTCUSD' && !usesNativeOanda && hasTvScannerMapping(symbol) && bars.length > 0) {
          const tvMap = await fetchTvScannerQuotes(TV_SCANNER_NON_CRYPTO_SYMBOLS, 2500);
          const tvQ = tvMap.get(symbol);
          if (tvQ) {
            if (tf === '3m') {
              const tv1m = tvQ.candle1m;
              const bucket3m = getUtcBucketStart(tv1m.time, '3m', symbol);
              const last = bars[bars.length - 1];
              if (last.time === bucket3m) {
                bars = [
                  ...bars.slice(0, -1),
                  {
                    ...last,
                    high: Math.max(last.high, tv1m.high),
                    low: Math.min(last.low, tv1m.low),
                    close: tv1m.close,
                  },
                ];
              } else if (bucket3m > last.time) {
                bars = [...bars, { ...tv1m, time: bucket3m }];
              }
            } else {
              const tvBar = tf === '1m' ? tvQ.candle1m : tvQ.tfCandles[tf];
              if (tvBar) {
                const last = bars[bars.length - 1];
                if (last.time === tvBar.time) {
                  bars = [
                    ...bars.slice(0, -1),
                    { ...tvBar, volume: tvBar.volume > 0 ? tvBar.volume : last.volume },
                  ];
                } else if (tvBar.time > last.time) {
                  bars = [...bars, tvBar];
                } else if (bars.length >= 2 && bars[bars.length - 2].time === tvBar.time) {
                  const prev = bars[bars.length - 2];
                  bars = [
                    ...bars.slice(0, -2),
                    { ...tvBar, volume: tvBar.volume > 0 ? tvBar.volume : prev.volume },
                    last,
                  ];
                }
              }
            }
            if (bars.length > limit) {
              bars = bars.slice(bars.length - limit);
            }
          }
        }
      }

      if (bars.length > 0 && cacheable) {
        candleCache.set(key, { data: bars, fetchedAt: Date.now() });
        if (candleCache.size > 240) {
          const oldest = candleCache.keys().next().value;
          if (oldest) candleCache.delete(oldest);
        }
      }
      return bars;
    } finally {
      inFlightFetches.delete(key);
    }
  })();

  inFlightFetches.set(key, task);
  return task;
}

export class LiveMarketFeedManager {
  private subscribers = new Set<Response>();
  private heartbeats = new Set<ReturnType<typeof setInterval>>();
  private latestTicks = new Map<SymbolId, LiveTickPayload>();
  private dailyPrevCloseCache = new Map<SymbolId, { value: number; fetchedAt: number }>();
  private btcPrevClose: number | null = null;
  private latestBtcBar: LiveCandleBar | null = null;
  private latestBtcBid: number | undefined = undefined;
  private latestBtcAsk: number | undefined = undefined;
  private lastBookBroadcastAt = 0;
  private btcWs: WebSocket | null = null;
  private btcWsUrlIdx = 0;
  private btcReconnectAttempt = 0;
  private btcReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private pollInFlightPromise: Promise<void> | null = null;
  private btcBackfillInFlight = false;
  private lastBtcBackfillAt = 0;
  private closed = false;
  private dbPath: string;
  private onDbUpdated?: () => void;

  constructor(dbPath = MARKET_DB_PATH, onDbUpdated?: () => void) {
    this.dbPath = dbPath;
    this.onDbUpdated = onDbUpdated;
    const isTestRun =
      process.env.NODE_ENV === 'test' ||
      process.execArgv.some((a) => a.includes('test')) ||
      process.argv.some((a) => a.includes('.test.'));
    if (!isTestRun) {
      // Self-heal any recent BTCUSD 1m gaps in SQLite & pre-warm default BTC 15m + live quotes
      const t = setTimeout(() => {
        if (this.closed) return;
        void this.backfillRecentBtcGaps();
        void fetchLiveCandlesForSymbol('BTCUSD', '15m', 1000).catch(() => {});
        void this.pollAllQuotesOnce().catch(() => {});
      }, 200);
      t.unref?.();
    }
  }

  getLatestTick(symbol: SymbolId): LiveTickPayload | null {
    return this.latestTicks.get(symbol) ?? null;
  }

  getAllLatestTicks(): LiveTickPayload[] {
    return Array.from(this.latestTicks.values());
  }

  registerRoutes(app: Express): void {
    // Live SSE real-time tick stream (works seamlessly over HTTP/Cloud Run/proxies)
    app.get('/api/live/stream', (req: Request, res: Response) => {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      this.subscribers.add(res);
      this.ensureActive();

      // Send immediate snapshot of all latest known live ticks
      res.write(
        `event: snapshot\ndata: ${JSON.stringify({
          ticks: this.getAllLatestTicks(),
          connected: true,
          timestamp: Date.now(),
        })}\n\n`
      );

      const heartbeat = setInterval(() => {
        if (res.writableEnded || res.destroyed) {
          clearInterval(heartbeat);
          this.heartbeats.delete(heartbeat);
          this.subscribers.delete(res);
          if (this.subscribers.size === 0) this.pausePolling();
          return;
        }
        try {
          res.write(': heartbeat\n\n');
        } catch {
          clearInterval(heartbeat);
          this.heartbeats.delete(heartbeat);
          this.subscribers.delete(res);
          if (this.subscribers.size === 0) this.pausePolling();
        }
      }, 15_000);
      heartbeat.unref?.();
      this.heartbeats.add(heartbeat);

      req.on('close', () => {
        clearInterval(heartbeat);
        this.heartbeats.delete(heartbeat);
        this.subscribers.delete(res);
        if (this.subscribers.size === 0) {
          this.pausePolling();
        }
      });
    });

    // Instant live quotes snapshot endpoint
    app.get('/api/live/quotes', async (_req: Request, res: Response) => {
      this.ensureActive();
      if (this.latestTicks.size === 0) {
        await this.pollAllQuotesOnce();
      }
      res.json({
        ticks: this.getAllLatestTicks(),
        timestamp: Date.now(),
      });
    });
  }

  private ensureActive(): void {
    if (this.closed) return;
    if (!this.btcWs) {
      this.connectBinanceWs();
    }
    if (Date.now() - this.lastBtcBackfillAt > 5 * 60_000) {
      void this.backfillRecentBtcGaps();
    }
    if (!this.pollTimer) {
      void this.pollAllQuotesOnce();
      this.pollTimer = setInterval(() => {
        if (this.subscribers.size > 0) {
          void this.pollAllQuotesOnce();
        }
      }, 6_000);
    }
  }

  private pausePolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private broadcastTick(tick: LiveTickPayload): void {
    this.latestTicks.set(tick.symbol, tick);
    if (this.subscribers.size === 0) return;
    const msg = `event: tick\ndata: ${JSON.stringify(tick)}\n\n`;
    for (const res of this.subscribers) {
      if (res.writableEnded || res.destroyed) {
        this.subscribers.delete(res);
        continue;
      }
      try {
        res.write(msg);
      } catch {
        this.subscribers.delete(res);
      }
    }
  }

  private async backfillRecentBtcGaps(): Promise<void> {
    if (this.btcBackfillInFlight || this.closed || !fs.existsSync(this.dbPath)) return;
    this.btcBackfillInFlight = true;
    this.lastBtcBackfillAt = Date.now();
    try {
      const nowMin = Math.floor(Date.now() / 60_000) * 60;
      const lookbackStart = nowMin - 7 * 86400; // Check last 7 days for any missing 1m ranges
      const gaps: Array<{ from: number; to: number }> = [];

      const readDb = openMarketDb({ readonly: true, dbPath: this.dbPath });
      try {
        const rows = readDb
          .prepare(
            `SELECT ts FROM candles_1m WHERE symbol = 'BTCUSD' AND ts >= ? ORDER BY ts ASC`
          )
          .all(lookbackStart) as Array<{ ts: number }>;

        if (rows.length === 0) return;

        for (let i = 0; i < rows.length - 1; i++) {
          const prev = rows[i].ts;
          const next = rows[i + 1].ts;
          if (next - prev > 60) {
            gaps.push({ from: prev + 60, to: next - 60 });
          }
        }
        const latest = rows[rows.length - 1].ts;
        if (nowMin - 60 > latest) {
          gaps.push({ from: latest + 60, to: nowMin - 60 });
        }
      } finally {
        readDb.close();
      }

      if (gaps.length === 0) return;

      const fetchedBars: RawBar1m[] = [];
      for (const gap of gaps) {
        let cursor = gap.from;
        let guard = 0;
        while (cursor <= gap.to && guard < 15 && !this.closed) {
          guard++;
          const chunkEnd = Math.min(gap.to, cursor + 999 * 60);
          const klines = await fetchBinanceKlines('1m', 1000, cursor, chunkEnd);
          if (klines.length === 0) break;
          for (const b of klines) {
            if (b.time >= gap.from && b.time <= gap.to) {
              fetchedBars.push({
                ts: Math.floor(b.time),
                o: b.open,
                h: b.high,
                l: b.low,
                c: b.close,
                v: b.volume,
              });
            }
          }
          const lastFetchedTs = klines[klines.length - 1].time;
          if (lastFetchedTs < cursor) break;
          cursor = lastFetchedTs + 60;
        }
      }

      if (fetchedBars.length === 0 || this.closed) return;

      const writeDb = openMarketDb({ readonly: false, dbPath: this.dbPath });
      try {
        const res = insertBarsBatch(writeDb, 'BTCUSD', fetchedBars);
        if (res.inserted > 0) {
          const stats = writeDb
            .prepare(
              `SELECT COUNT(*) AS cnt, MIN(ts) AS min_ts, MAX(ts) AS max_ts FROM candles_1m WHERE symbol = 'BTCUSD'`
            )
            .get() as { cnt: number; min_ts: number | null; max_ts: number | null };
          const cfg = SYMBOL_SOURCES.BTCUSD;
          const syncedAt = Math.floor(Date.now() / 1000);
          writeDb
            .prepare(
              `INSERT INTO datasets (symbol, source, source_symbol, price_type, min_ts, max_ts, bar_count, synced_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(symbol) DO UPDATE SET
                 min_ts = excluded.min_ts,
                 max_ts = excluded.max_ts,
                 bar_count = excluded.bar_count,
                 synced_at = excluded.synced_at`
            )
            .run('BTCUSD', cfg.source, cfg.sourceSymbol, cfg.priceType, stats.min_ts, stats.max_ts, stats.cnt, syncedAt);
          this.onDbUpdated?.();
        }
      } finally {
        writeDb.close();
      }
    } catch {
      // Non-fatal background self-heal
    } finally {
      this.btcBackfillInFlight = false;
    }
  }

  private persistClosedBarToSqlite(symbol: SymbolId, bar: LiveCandleBar): void {
    if (!fs.existsSync(this.dbPath)) return;
    let detectedGap = false;
    try {
      const db = openMarketDb({ readonly: false, dbPath: this.dbPath });
      try {
        const prevRow = db
          .prepare(`SELECT MAX(ts) AS max_ts FROM candles_1m WHERE symbol = ?`)
          .get(symbol) as { max_ts: number | null } | undefined;
        if (prevRow?.max_ts != null && bar.time - prevRow.max_ts > 60) {
          detectedGap = true;
        }

        const raw: RawBar1m = {
          ts: Math.floor(bar.time),
          o: bar.open,
          h: bar.high,
          l: bar.low,
          c: bar.close,
          v: bar.volume,
        };
        const res = insertBarsBatch(db, symbol, [raw]);
        if (res.inserted > 0) {
          const cfg = SYMBOL_SOURCES[symbol];
          const syncedAt = Math.floor(Date.now() / 1000);
          db.prepare(
            `INSERT INTO datasets (symbol, source, source_symbol, price_type, min_ts, max_ts, bar_count, synced_at)
             VALUES (?, ?, ?, ?, ?, ?, 1, ?)
             ON CONFLICT(symbol) DO UPDATE SET
               min_ts = CASE WHEN datasets.min_ts IS NULL OR excluded.min_ts < datasets.min_ts THEN excluded.min_ts ELSE datasets.min_ts END,
               max_ts = CASE WHEN datasets.max_ts IS NULL OR excluded.max_ts > datasets.max_ts THEN excluded.max_ts ELSE datasets.max_ts END,
               bar_count = COALESCE(datasets.bar_count, 0) + 1,
               synced_at = excluded.synced_at`
          ).run(symbol, cfg.source, cfg.sourceSymbol, cfg.priceType, raw.ts, raw.ts, syncedAt);
          this.onDbUpdated?.();
        }
      } finally {
        db.close();
      }
    } catch {
      // Never crash live stream on transient SQLite lock
    }
    if (detectedGap && symbol === 'BTCUSD') {
      void this.backfillRecentBtcGaps();
    }
  }

  private connectBinanceWs(): void {
    if (this.closed) return;
    const url = BINANCE_WS_URLS[this.btcWsUrlIdx % BINANCE_WS_URLS.length];
    try {
      const ws = new WebSocket(url);
      this.btcWs = ws;

      ws.on('open', () => {
        this.btcReconnectAttempt = 0;
        // Seed 24h prevClose once for accurate Watchlist % change
        if (this.btcPrevClose == null) {
          void fetchBinanceKlines('1D', 2)
            .then((daily) => {
              if (daily.length >= 2) this.btcPrevClose = daily[daily.length - 2].close;
              else if (daily.length === 1) this.btcPrevClose = daily[0].open;
            })
            .catch(() => {});
        }
      });

      ws.on('message', (rawData) => {
        try {
          interface BinanceWsPayload {
            k?: {
              t: number;
              o: string;
              h: string;
              l: string;
              c: string;
              v: string;
              x: boolean;
            };
            b?: string;
            a?: string;
          }
          const envelope = JSON.parse(rawData.toString()) as BinanceWsPayload & {
            stream?: string;
            data?: BinanceWsPayload;
          };

          const payload: BinanceWsPayload = envelope.data ?? envelope;

          // Sub-second best bid/ask ticker: keeps BTC/USDT live price in lockstep with TradingView BINANCE:BTCUSDT
          if (payload.b && payload.a && !payload.k) {
            const bid = Number(payload.b);
            const ask = Number(payload.a);
            if (Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask > 0) {
              this.latestBtcBid = bid;
              this.latestBtcAsk = ask;
              const now = Date.now();
              if (this.latestBtcBar && now - this.lastBookBroadcastAt >= 350) {
                this.lastBookBroadcastAt = now;
                const mid = Number(((bid + ask) / 2).toFixed(2));
                const updatedBar: LiveCandleBar = {
                  ...this.latestBtcBar,
                  close: mid,
                  high: Math.max(this.latestBtcBar.high, mid),
                  low: Math.min(this.latestBtcBar.low, mid),
                };
                this.latestBtcBar = updatedBar;
                this.broadcastTick({
                  symbol: 'BTCUSD',
                  price: mid,
                  bid,
                  ask,
                  prevClose: this.btcPrevClose ?? updatedBar.open,
                  candle: updatedBar,
                  isFinal: false,
                  source: 'binance',
                  updatedAt: now,
                });
              }
            }
            return;
          }

          const k = payload.k;
          if (!k) return;
          const bar: LiveCandleBar = {
            time: Math.floor(k.t / 1000),
            open: Number(k.o),
            high: Number(k.h),
            low: Number(k.l),
            close: Number(k.c),
            volume: Number(k.v) || 0,
          };
          if (!Number.isFinite(bar.close) || bar.close <= 0) return;

          this.latestBtcBar = bar;
          const now = Date.now();
          this.lastBookBroadcastAt = now;

          const tick: LiveTickPayload = {
            symbol: 'BTCUSD',
            price: bar.close,
            bid: this.latestBtcBid,
            ask: this.latestBtcAsk,
            prevClose: this.btcPrevClose ?? bar.open,
            candle: bar,
            isFinal: Boolean(k.x),
            source: 'binance',
            updatedAt: now,
          };
          this.broadcastTick(tick);

          // Automatically keep SQLite archive up to date on every closed 1m candle
          if (k.x) {
            this.persistClosedBarToSqlite('BTCUSD', bar);
          }
        } catch {
          // Ignore malformed frame
        }
      });

      const scheduleReconnect = () => {
        if (this.btcWs === ws) this.btcWs = null;
        if (this.closed) return;
        this.btcWsUrlIdx++;
        if (this.btcReconnectTimer) clearTimeout(this.btcReconnectTimer);
        const delay = Math.min(30_000, 1500 * Math.pow(2, this.btcReconnectAttempt));
        this.btcReconnectAttempt = Math.min(this.btcReconnectAttempt + 1, 6);
        this.btcReconnectTimer = setTimeout(() => {
          this.btcReconnectTimer = null;
          if (!this.closed && this.subscribers.size > 0) {
            this.connectBinanceWs();
          }
        }, delay);
        this.btcReconnectTimer.unref?.();
      };

      ws.on('close', scheduleReconnect);
      ws.on('error', () => {
        try {
          ws.close();
        } catch {
          // Ignore
        }
      });
    } catch {
      this.btcWs = null;
    }
  }

  private async getDailyPrevClose(symbol: SymbolId, latestBarTimeSec: number): Promise<number | null> {
    const cached = this.dailyPrevCloseCache.get(symbol);
    if (cached && Date.now() - cached.fetchedAt < 60 * 60_000) {
      return cached.value;
    }
    const oandaDaily = await fetchOandaMidCandles(symbol, '1D', 4);
    const dailyBars =
      oandaDaily && oandaDaily.bars.length > 0
        ? oandaDaily.bars
        : (await fetchDukascopyMidCandles(symbol, '1D', 4)).bars;
    const prev = computeDailyPrevClose(dailyBars, latestBarTimeSec);
    if (prev != null && Number.isFinite(prev) && prev > 0) {
      this.dailyPrevCloseCache.set(symbol, { value: prev, fetchedAt: Date.now() });
      return prev;
    }
    return cached?.value ?? null;
  }

  private async pollAllQuotesOnce(): Promise<void> {
    if (this.closed) return;
    if (this.pollInFlightPromise) return this.pollInFlightPromise;

    const run = (async () => {
      // Fallback REST poll for BTCUSD if WS hasn't pushed yet
      if (!this.latestTicks.has('BTCUSD')) {
        const [btcBars, dailyBtc] = await Promise.all([
          fetchBinanceKlines('1m', 2),
          this.btcPrevClose == null ? fetchBinanceKlines('1D', 2) : Promise.resolve([]),
        ]);
        if (dailyBtc.length >= 2) this.btcPrevClose = dailyBtc[dailyBtc.length - 2].close;
        else if (dailyBtc.length === 1) this.btcPrevClose = dailyBtc[0].open;

        if (btcBars.length > 0) {
          const last = btcBars[btcBars.length - 1];
          this.latestBtcBar = last;
          this.broadcastTick({
            symbol: 'BTCUSD',
            price: last.close,
            prevClose: this.btcPrevClose ?? btcBars[0].open,
            candle: last,
            isFinal: false,
            source: 'binance',
            updatedAt: Date.now(),
          });
        }
      }

      // Poll TradingView-aligned Spot/CFD MID quotes for Gold, FX, and Indices
      // Prefers native OANDA v20 when OANDA_API_KEY is set; otherwise reconciles Dukascopy history with live TradingView OANDA scanner.
      const nonCrypto: SymbolId[] = ALL_SYMBOLS.filter((s) => s !== 'BTCUSD');
      const useOandaV20 = Boolean(getOandaConfig());
      const tvPollSymbols = useOandaV20
        ? TV_SCANNER_NON_CRYPTO_SYMBOLS.filter((s) => !OANDA_SYMBOL_MAP[s])
        : TV_SCANNER_NON_CRYPTO_SYMBOLS;
      const tvQuotes =
        tvPollSymbols.length > 0
          ? await fetchTvScannerQuotes(tvPollSymbols, 2500)
          : new Map();

      for (const sym of nonCrypto) {
        if (this.closed) break;

        if (useOandaV20) {
          const oanda = await fetchOandaMidCandles(sym, '1m', 3);
          if (oanda && oanda.bars.length > 0) {
            const last = oanda.bars[oanda.bars.length - 1];
            const prevClose = (await this.getDailyPrevClose(sym, last.time)) ?? last.open;
            this.broadcastTick({
              symbol: sym,
              price: last.close,
              bid: oanda.latestBid ?? undefined,
              ask: oanda.latestAsk ?? undefined,
              prevClose,
              candle: last,
              recentBars: oanda.bars.slice(-3),
              isFinal: false,
              source: 'oanda',
              updatedAt: Date.now(),
            });
            continue;
          }
        }

        // Fast path: TradingView OANDA scanner already returned authoritative live quote + OHLC in 1 batch request
        const tvQ = tvQuotes.get(sym);
        if (tvQ) {
          this.broadcastTick({
            symbol: sym,
            price: tvQ.price,
            bid: tvQ.bid,
            ask: tvQ.ask,
            prevClose: tvQ.prevClose,
            candle: tvQ.candle1m,
            recentBars: [tvQ.candle1m],
            tfCandles: tvQ.tfCandles,
            isFinal: false,
            source: 'tradingview',
            updatedAt: tvQ.updatedAt,
          });
          continue;
        }

        if (SYMBOL_SOURCES[sym].source === 'yahoo') {
          const yBars = await fetchYahooChartBars(SYMBOL_SOURCES[sym].sourceSymbol, '1m', 3, {
            decimals: 2,
            symbol: sym,
          });
          if (yBars.length > 0) {
            const last = yBars[yBars.length - 1];
            const prevClose = (await this.getDailyPrevClose(sym, last.time)) ?? last.open;
            this.broadcastTick({
              symbol: sym,
              price: last.close,
              prevClose,
              candle: last,
              recentBars: yBars.slice(-3),
              isFinal: false,
              source: 'yahoo',
              updatedAt: Date.now(),
            });
          }
          continue;
        }

        const duka = await fetchDukascopyMidCandles(sym, '1m', 3);
        if (duka.bars.length > 0) {
          const last = duka.bars[duka.bars.length - 1];
          const prevClose = (await this.getDailyPrevClose(sym, last.time)) ?? last.open;
          this.broadcastTick({
            symbol: sym,
            price: last.close,
            bid: duka.latestBid ?? undefined,
            ask: duka.latestAsk ?? undefined,
            prevClose,
            candle: last,
            recentBars: duka.bars.slice(-3),
            isFinal: false,
            source: 'dukascopy',
            updatedAt: Date.now(),
          });
          continue;
        }

        // Institutional Spot BBO fallback (Swissquote) for Gold/FX if Dukascopy times out
        const sq = await fetchSwissquoteSpotQuote(sym);
        if (sq) {
          const existing = this.latestTicks.get(sym);
          const nowMin = Math.floor(Date.now() / 60_000) * 60;
          const prevCandle = existing?.candle;
          const liveCandle: LiveCandleBar =
            prevCandle && prevCandle.time === nowMin
              ? {
                  ...prevCandle,
                  high: Math.max(prevCandle.high, sq.price),
                  low: Math.min(prevCandle.low, sq.price),
                  close: sq.price,
                }
              : {
                  time: nowMin,
                  open: sq.price,
                  high: sq.price,
                  low: sq.price,
                  close: sq.price,
                  volume: 0,
                };
          this.broadcastTick({
            symbol: sym,
            price: sq.price,
            bid: sq.bid,
            ask: sq.ask,
            prevClose: existing?.prevClose ?? sq.price,
            candle: liveCandle,
            isFinal: false,
            source: 'swissquote',
            updatedAt: Date.now(),
          });
        }
      }
    })();

    this.pollInFlightPromise = run;
    try {
      await run;
    } finally {
      if (this.pollInFlightPromise === run) {
        this.pollInFlightPromise = null;
      }
    }
  }

  close(): void {
    this.closed = true;
    this.pausePolling();
    for (const hb of this.heartbeats) {
      clearInterval(hb);
    }
    this.heartbeats.clear();
    if (this.btcReconnectTimer) {
      clearTimeout(this.btcReconnectTimer);
      this.btcReconnectTimer = null;
    }
    if (this.btcWs) {
      try {
        this.btcWs.close();
      } catch {
        // Ignore
      }
      this.btcWs = null;
    }
    for (const res of this.subscribers) {
      try {
        res.end();
      } catch {
        // Ignore
      }
    }
    this.subscribers.clear();
  }
}
