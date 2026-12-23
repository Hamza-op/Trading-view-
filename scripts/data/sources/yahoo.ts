import type { RawBar1m } from '../db.ts';
import type { SyncProgressEvent } from './binance.ts';
import type { SymbolId, Timeframe } from '../../../src/data/types.ts';
import { aggregateCandlesByTimeframe } from '../../../src/data/replayHelpers.ts';

export interface YahooCandleBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface YahooSyncOptions {
  appSymbol: string;
  sourceSymbol: string;
  fromSec: number;
  toSec: number;
  signal?: AbortSignal;
  onBatch: (bars: RawBar1m[]) => void;
  onProgress?: (ev: SyncProgressEvent) => void;
}

const YAHOO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

const YAHOO_HOSTS = [
  'https://query1.finance.yahoo.com',
  'https://query2.finance.yahoo.com',
];

const YAHOO_TF_CONFIG: Record<
  Timeframe,
  { interval: string; defaultRange: string; needsAgg: boolean; maxHistoryDays: number }
> = {
  '1m': { interval: '1m', defaultRange: '7d', needsAgg: false, maxHistoryDays: 7 },
  '3m': { interval: '1m', defaultRange: '7d', needsAgg: true, maxHistoryDays: 7 },
  '5m': { interval: '5m', defaultRange: '60d', needsAgg: false, maxHistoryDays: 59 },
  '15m': { interval: '15m', defaultRange: '60d', needsAgg: false, maxHistoryDays: 59 },
  '30m': { interval: '30m', defaultRange: '60d', needsAgg: false, maxHistoryDays: 59 },
  '1H': { interval: '60m', defaultRange: '730d', needsAgg: false, maxHistoryDays: 729 },
  '4H': { interval: '60m', defaultRange: '730d', needsAgg: true, maxHistoryDays: 729 },
  '1D': { interval: '1d', defaultRange: '5y', needsAgg: false, maxHistoryDays: 3650 },
  '1W': { interval: '1wk', defaultRange: '5y', needsAgg: false, maxHistoryDays: 3650 },
  '1M': { interval: '1mo', defaultRange: '10y', needsAgg: false, maxHistoryDays: 7300 },
};

function roundPrice(v: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  return Math.round(v * f) / f;
}

export function parseYahooChartResponse(
  json: unknown,
  decimals = 2
): YahooCandleBar[] {
  const result = (
    json as {
      chart?: {
        result?: Array<{
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
          };
        }>;
      };
    }
  )?.chart?.result?.[0];

  const timestamps = result?.timestamp;
  const quote = result?.indicators?.quote?.[0];
  if (!Array.isArray(timestamps) || !quote) return [];

  const opens = quote.open ?? [];
  const highs = quote.high ?? [];
  const lows = quote.low ?? [];
  const closes = quote.close ?? [];
  const volumes = quote.volume ?? [];

  const bars: YahooCandleBar[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const t = Number(timestamps[i]);
    const o = opens[i];
    const h = highs[i];
    const l = lows[i];
    const c = closes[i];
    const v = volumes[i] ?? 0;
    if (
      !Number.isFinite(t) ||
      typeof o !== 'number' ||
      typeof h !== 'number' ||
      typeof l !== 'number' ||
      typeof c !== 'number' ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c) ||
      o <= 0 ||
      h <= 0 ||
      l <= 0 ||
      c <= 0
    ) {
      continue;
    }
    const ro = roundPrice(o, decimals);
    const rh = roundPrice(Math.max(o, h, l, c), decimals);
    const rl = roundPrice(Math.min(o, h, l, c), decimals);
    const rc = roundPrice(c, decimals);
    bars.push({
      time: Math.floor(t),
      open: ro,
      high: rh,
      low: rl,
      close: rc,
      volume: typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0,
    });
  }

  bars.sort((a, b) => a.time - b.time);
  const dedup: YahooCandleBar[] = [];
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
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
 * Fetches real OHLCV candles from Yahoo Finance's public v8 chart API (for NYSE ARCA ETFs
 * not carried on Dukascopy, such as VOO and AGG).
 */
export async function fetchYahooChartBars(
  sourceSymbol: string,
  tf: Timeframe,
  limit = 1000,
  options?: {
    afterTs?: number;
    asOf?: number;
    decimals?: number;
    symbol?: SymbolId;
    signal?: AbortSignal;
  }
): Promise<YahooCandleBar[]> {
  const cfg = YAHOO_TF_CONFIG[tf];
  const decimals = options?.decimals ?? 2;
  const nowSec = Math.floor(Date.now() / 1000);
  const maxEarliestSec = nowSec - cfg.maxHistoryDays * 86400;

  const qs = new URLSearchParams({
    interval: cfg.interval,
    includePrePost: 'false',
  });

  if (options?.asOf != null && options.asOf < nowSec - 300) {
    const endSec = Math.min(nowSec, Math.floor(options.asOf) + 3600);
    if (endSec <= maxEarliestSec) {
      return [];
    }
    const defaultLookbackSec =
      tf === '1D' || tf === '1W' || tf === '1M'
        ? Math.max(limit * 86400 * 1.6, 365 * 86400)
        : cfg.maxHistoryDays * 86400;
    const startSec = Math.max(
      maxEarliestSec,
      options.afterTs != null ? Math.floor(options.afterTs) - 3600 : Math.floor(endSec - defaultLookbackSec)
    );
    qs.set('period1', String(Math.max(0, startSec)));
    qs.set('period2', String(endSec));
  } else {
    qs.set('range', cfg.defaultRange);
  }

  for (const host of YAHOO_HOSTS) {
    try {
      const url = `${host}/v8/finance/chart/${encodeURIComponent(sourceSymbol)}?${qs.toString()}`;
      const res = await fetch(url, {
        headers: YAHOO_HEADERS,
        signal: options?.signal ?? AbortSignal.timeout(12_000),
      });
      if (!res.ok) continue;
      const json: unknown = await res.json();
      let bars = parseYahooChartResponse(json, decimals);
      if (bars.length === 0) continue;

      if (options?.asOf != null) {
        bars = bars.filter((b) => b.time <= options.asOf!);
      }
      if (cfg.needsAgg) {
        bars = aggregateCandlesByTimeframe(bars, tf, options?.symbol);
      }
      if (options?.afterTs != null) {
        bars = bars.filter((b) => b.time >= options.afterTs!);
      }
      if (bars.length > limit) {
        bars = bars.slice(bars.length - limit);
      }
      return bars;
    } catch {
      // Try next Yahoo host
    }
  }
  return [];
}

/**
 * Syncs available real Yahoo Finance 1-minute bars (latest 7 trading days) into SQLite.
 */
export async function syncYahooSymbol(opts: YahooSyncOptions): Promise<void> {
  opts.onProgress?.({
    symbol: opts.appSymbol,
    phase: 'downloading',
    completedSteps: 0,
    totalSteps: 1,
    detail: `Fetching Yahoo Finance 1m bars for ${opts.sourceSymbol}...`,
  });

  const bars = await fetchYahooChartBars(opts.sourceSymbol, '1m', 10_000, {
    decimals: 2,
    signal: opts.signal,
  });

  const rawBars: RawBar1m[] = bars
    .filter((b) => b.time >= opts.fromSec && b.time < opts.toSec)
    .map((b) => ({
      ts: Math.floor(b.time / 60) * 60,
      o: b.open,
      h: b.high,
      l: b.low,
      c: b.close,
      v: b.volume,
    }));

  if (rawBars.length > 0) {
    opts.onBatch(rawBars);
  }

  opts.onProgress?.({
    symbol: opts.appSymbol,
    phase: 'downloading',
    completedSteps: 1,
    totalSteps: 1,
    detail: `Fetched ${rawBars.length.toLocaleString()} Yahoo 1m bars for ${opts.sourceSymbol}`,
  });
}
