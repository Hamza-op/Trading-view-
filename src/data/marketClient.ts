import {
  Candle,
  DataIssueItem,
  DataProvenance,
  DatasetCatalogItem,
  DatasetInfo,
  SymbolId,
  Timeframe,
} from './types';
import { loadHistoryChunk, saveHistoryChunk } from './db';
import { registerRealDatasetBounds } from './realDatasetHelpers';
import {
  aggregateCandlesByTimeframe,
  getBucketSessionRange,
  getUtcBucketStart,
  mergeExecBarsIntoChartCandles,
} from './replayHelpers';
import { TIMEFRAME_SECONDS } from './instruments';
import {
  fetchTvScannerQuotes,
  TV_SCANNER_NON_CRYPTO_SYMBOLS,
  TV_SCANNER_TICKERS,
} from './tvScanner';
import { getStaticLive1mBars, recordStaticLive1mBar } from './liveFeedClient';
import {
  fetchBrowserDukascopyMidCandles,
  supportsBrowserDukascopy,
} from './dukascopyBrowser';

export interface ServerDatasetsResponse {
  dbExists: boolean;
  dbBytes: number;
  datasets: DatasetInfo[];
  catalog: DatasetCatalogItem[];
  syncRunning: boolean;
  latestQuotes?: Partial<Record<SymbolId, { price: number; prevClose: number; time: number }>>;
  generatedAt?: string;
}

export interface CandleWindowResponse {
  candles: Candle[];
  meta: {
    symbol: SymbolId;
    source: 'binance' | 'dukascopy' | 'yahoo';
    sourceSymbol: string;
    priceType: 'spot' | 'mid' | 'bid';
    isReal: true;
    tf: Timeframe;
    asOf: number;
    minTs: number;
    maxTs: number;
    syncedAt: number;
  };
}

export interface VerifyResponse {
  dbExists: boolean;
  dbBytes: number;
  totalBars: number;
  totalViolations: number;
  passed: boolean;
  symbols: Array<{
    symbol: string;
    barCount: number;
    minTs: number | null;
    maxTs: number | null;
    invalidOhlcRows: number;
    badTimestampRows: number;
    nonMonotonicRows: number;
    issueCounts: Record<string, number>;
    passed: boolean;
  }>;
}

const STATIC_SYMBOL_SLUG: Record<SymbolId, string> = {
  BTCUSD: 'btcusd',
  'OANDA:XAUUSD': 'xauusd',
  XAGUSD: 'xagusd',
  USOIL: 'usoil',
  EURUSD: 'eurusd',
  USDJPY: 'usdjpy',
  NZDUSD: 'nzdusd',
  USDCAD: 'usdcad',
  USDCHF: 'usdchf',
  EURGBP: 'eurgbp',
  USTEC: 'ustec',
  US500: 'us500',
  US30: 'us30',
  DE30: 'de30',
  UK100: 'uk100',
  SPY: 'spy',
  VOO: 'voo',
  DIA: 'dia',
  AGG: 'agg',
};

const BINANCE_REST_HOSTS = [
  'https://data-api.binance.vision',
  'https://api.binance.com',
];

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

const MAX_WINDOW_CACHE = 40;
const MAX_DAY_CHUNK_CACHE = 45;

const isKnownStaticHost =
  typeof window !== 'undefined' &&
  (window.location.hostname.endsWith('.github.io') ||
    (typeof import.meta !== 'undefined' &&
      typeof import.meta.env?.BASE_URL === 'string' &&
      import.meta.env.BASE_URL !== '/'));

let staticHostingMode = isKnownStaticHost;

const datasetRegistry = new Map<SymbolId, DatasetInfo>();
const latestCloseCache = new Map<SymbolId, { price: number; prevClose: number; time: number }>();

const windowLru = new Map<string, Candle[]>();
const execDayLru = new Map<string, Candle[]>();
const inFlightDayFetches = new Map<string, Promise<Candle[]>>();
const staticFileCache = new Map<string, Candle[]>();
const staticFileInFlight = new Map<string, Promise<Candle[]>>();
const staticExecBufferCache = new Map<string, Candle[]>();
const staticExecBufferInFlight = new Map<string, Promise<Candle[]>>();

function getBasePath(): string {
  const base =
    typeof import.meta !== 'undefined' && import.meta.env && typeof import.meta.env.BASE_URL === 'string'
      ? import.meta.env.BASE_URL
      : '/';
  return base.endsWith('/') ? base : `${base}/`;
}

export function isStaticHostingMode(): boolean {
  return staticHostingMode;
}

function lruGet<T>(map: Map<string, T>, key: string): T | undefined {
  const val = map.get(key);
  if (val !== undefined) {
    map.delete(key);
    map.set(key, val);
  }
  return val;
}

function lruSet<T>(map: Map<string, T>, key: string, value: T, maxSize: number): void {
  if (map.has(key)) map.delete(key);
  while (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  map.set(key, value);
}

async function fetchDirectBinanceKlines(
  tf: Timeframe,
  limit: number,
  options?: { startTimeSec?: number; endTimeSec?: number; signal?: AbortSignal }
): Promise<Candle[]> {
  const interval = BINANCE_INTERVAL_MAP[tf];
  const safeLimit = Math.min(1000, Math.max(2, Math.floor(limit)));
  const qs = new URLSearchParams({
    symbol: 'BTCUSDT',
    interval,
    limit: String(safeLimit),
  });
  const tfSec = TIMEFRAME_SECONDS[tf];
  const shouldOmitStart =
    options?.startTimeSec != null &&
    options?.endTimeSec != null &&
    options.endTimeSec - options.startTimeSec > safeLimit * tfSec;
  if (options?.startTimeSec != null && !shouldOmitStart) {
    qs.set('startTime', String(Math.floor(options.startTimeSec) * 1000));
  }
  if (options?.endTimeSec != null) {
    qs.set('endTime', String(Math.floor(options.endTimeSec) * 1000));
  }

  for (const host of BINANCE_REST_HOSTS) {
    try {
      const res = await fetch(`${host}/api/v3/klines?${qs.toString()}`, {
        signal: options?.signal,
        cache: 'no-store',
      });
      if (!res.ok) continue;
      const rows = (await res.json()) as Array<Array<string | number>>;
      if (!Array.isArray(rows)) continue;
      const out: Candle[] = [];
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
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
      if (options?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    }
  }
  return [];
}

async function fetchStaticTfCandles(
  symbol: SymbolId,
  tf: Timeframe,
  signal?: AbortSignal
): Promise<Candle[]> {
  if (tf === '3m') {
    const mins = await fetchStaticTfCandles(symbol, '1m', signal);
    return aggregateCandlesByTimeframe(mins, '3m', symbol);
  }
  const slug = STATIC_SYMBOL_SLUG[symbol];
  const cacheKey = `${slug}:${tf}`;
  const cached = staticFileCache.get(cacheKey);
  if (cached) return cached;

  const inflight = staticFileInFlight.get(cacheKey);
  if (inflight) return inflight;

  const work = (async (): Promise<Candle[]> => {
    try {
      const url = `${getBasePath()}market-data/${slug}/${tf}.json`;
      const res = await fetch(url, { signal });
      if (!res.ok) return [];
      const ct = res.headers.get('content-type') ?? '';
      if (ct.includes('text/html')) return [];
      const raw = (await res.json()) as Array<[number, number, number, number, number, number]>;
      if (!Array.isArray(raw)) return [];
      const parsed: Candle[] = [];
      for (let i = 0; i < raw.length; i++) {
        const r = raw[i];
        if (!Array.isArray(r) || r.length < 5) continue;
        parsed.push({
          time: Number(r[0]),
          open: Number(r[1]),
          high: Number(r[2]),
          low: Number(r[3]),
          close: Number(r[4]),
          volume: Number(r[5] ?? 0),
        });
      }
      staticFileCache.set(cacheKey, parsed);
      return parsed;
    } finally {
      staticFileInFlight.delete(cacheKey);
    }
  })();

  staticFileInFlight.set(cacheKey, work);
  return work;
}

function isFlatBar(c: Candle): boolean {
  return c.open === c.high && c.high === c.low && c.low === c.close;
}

function mergeCandlesByTimestamp(base: Candle[], overlay: Candle[]): Candle[] {
  if (overlay.length === 0) return base;
  if (base.length === 0) return overlay.slice().sort((a, b) => a.time - b.time);
  const map = new Map<number, Candle>();
  for (let i = 0; i < base.length; i++) {
    map.set(base[i].time, base[i]);
  }
  for (let i = 0; i < overlay.length; i++) {
    const inc = overlay[i];
    const prev = map.get(inc.time);
    if (prev && isFlatBar(inc) && !isFlatBar(prev)) {
      map.set(inc.time, {
        time: prev.time,
        open: prev.open,
        high: Math.max(prev.high, inc.high),
        low: Math.min(prev.low, inc.low),
        close: inc.close,
        volume: inc.volume > 0 ? inc.volume : prev.volume,
      });
    } else if (prev && inc.volume <= 0 && prev.volume > 0) {
      map.set(inc.time, { ...inc, volume: prev.volume });
    } else {
      map.set(inc.time, inc);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

async function stitchStaticAsOf(
  symbol: SymbolId,
  tf: Timeframe,
  allBars: Candle[],
  asOf: number,
  limit: number,
  signal?: AbortSignal
): Promise<Candle[]> {
  if (tf === '1m') {
    const filtered = allBars.filter((b) => b.time <= asOf);
    return filtered.length > limit ? filtered.slice(filtered.length - limit) : filtered;
  }
  const bucketStart = getUtcBucketStart(asOf, tf, symbol);
  const sessionRange = getBucketSessionRange(bucketStart, tf, symbol);
  const completed = allBars.filter((b) => b.time < bucketStart);
  const mins = await fetchStaticTfCandles(symbol, '1m', signal);
  const inBucket = mins.filter((b) => b.time >= sessionRange.startTs && b.time <= asOf);
  if (inBucket.length > 0) {
    let high = inBucket[0].high;
    let low = inBucket[0].low;
    let volume = 0;
    for (let i = 0; i < inBucket.length; i++) {
      if (inBucket[i].high > high) high = inBucket[i].high;
      if (inBucket[i].low < low) low = inBucket[i].low;
      volume += inBucket[i].volume;
    }
    completed.push({
      time: bucketStart,
      open: inBucket[0].open,
      high,
      low,
      close: inBucket[inBucket.length - 1].close,
      volume,
    });
  } else {
    // If asOf is older than 1m static coverage, include the matching completed bar cleanly
    const exact = allBars.find((b) => b.time === bucketStart);
    if (exact) completed.push(exact);
  }
  return completed.length > limit ? completed.slice(completed.length - limit) : completed;
}

export function getRegisteredDataset(symbol: SymbolId): DatasetInfo | null {
  return datasetRegistry.get(symbol) ?? null;
}

export function getAllRegisteredDatasets(): Partial<Record<SymbolId, DatasetInfo>> {
  const out: Partial<Record<SymbolId, DatasetInfo>> = {};
  for (const [k, v] of datasetRegistry.entries()) {
    out[k] = v;
  }
  return out;
}

export function getLatestRealQuote(symbol: SymbolId): { price: number; prevClose: number; time: number } | null {
  return latestCloseCache.get(symbol) ?? null;
}

export function getSymbolProvenance(
  symbol: SymbolId,
  customDatasets: Partial<Record<SymbolId, Candle[]>>,
  _demoModeEnabled?: boolean
): DataProvenance | 'none' {
  const custom = customDatasets[symbol];
  if (custom && custom.length > 0) return 'imported';
  const ds = datasetRegistry.get(symbol);
  if (ds && ds.barCount > 0 && ds.minTs != null && ds.maxTs != null) return 'real';
  return 'none';
}

export function clearMarketClientCaches(): void {
  windowLru.clear();
  execDayLru.clear();
  staticExecBufferCache.clear();
}

export async function fetchServerDatasets(): Promise<ServerDatasetsResponse> {
  let data: ServerDatasetsResponse | null = null;

  if (!staticHostingMode) {
    try {
      const res = await fetch('/api/datasets', { cache: 'no-store' });
      const ct = res.headers.get('content-type') ?? '';
      if (res.ok && ct.includes('application/json')) {
        data = (await res.json()) as ServerDatasetsResponse;
      }
    } catch {
      // Fall through to static GitHub Pages snapshot
    }
  }

  if (!data) {
    const staticUrl = `${getBasePath()}market-data/datasets.json`;
    const res = await fetch(staticUrl, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`Unable to load market datasets (HTTP ${res.status})`);
    }
    const ct = res.headers.get('content-type') ?? '';
    if (ct.includes('text/html')) {
      throw new Error('Market datasets JSON not found on static host');
    }
    data = (await res.json()) as ServerDatasetsResponse;
    staticHostingMode = true;
  }

  datasetRegistry.clear();
  for (const ds of data.datasets) {
    if (ds.barCount > 0 && ds.minTs != null && ds.maxTs != null) {
      datasetRegistry.set(ds.symbol, ds);
      registerRealDatasetBounds(ds.symbol, ds.minTs, ds.maxTs);
    }
  }
  if (data.latestQuotes) {
    for (const [sym, q] of Object.entries(data.latestQuotes)) {
      if (q && Number.isFinite(q.price)) {
        latestCloseCache.set(sym as SymbolId, q);
      }
    }
  }
  return data;
}

export async function fetchLatestQuoteForSymbol(symbol: SymbolId): Promise<{
  price: number;
  prevClose: number;
  time: number;
} | null> {
  if (staticHostingMode) {
    if (symbol === 'BTCUSD') {
      try {
        const [daily, mins] = await Promise.all([
          fetchDirectBinanceKlines('1D', 2),
          fetchDirectBinanceKlines('1m', 2),
        ]);
        const latest = mins[mins.length - 1] ?? daily[daily.length - 1];
        const prev = daily.length > 1 ? daily[daily.length - 2] : daily[0] ?? latest;
        if (latest) {
          const quote = { price: latest.close, prevClose: prev.close, time: latest.time };
          latestCloseCache.set(symbol, quote);
          return quote;
        }
      } catch {
        // Fallback to cached snapshot quote
      }
    } else if (TV_SCANNER_TICKERS[symbol]) {
      const quotes = await fetchTvScannerQuotes([symbol], 2500);
      const tvQ = quotes.get(symbol);
      if (tvQ) {
        const quote = { price: tvQ.price, prevClose: tvQ.prevClose, time: tvQ.candle1m.time };
        latestCloseCache.set(symbol, quote);
        return quote;
      }
    }
    const preloaded = latestCloseCache.get(symbol);
    if (preloaded) return preloaded;
    const daily = await fetchStaticTfCandles(symbol, '1D');
    if (daily.length === 0) return null;
    const last = daily[daily.length - 1];
    const prev = daily.length > 1 ? daily[daily.length - 2] : last;
    const quote = { price: last.close, prevClose: prev.close, time: last.time };
    latestCloseCache.set(symbol, quote);
    return quote;
  }

  try {
    const res = await fetch(
      `/api/candles?symbol=${encodeURIComponent(symbol)}&tf=1D&limit=2`,
      { cache: 'no-store' }
    );
    if (!res.ok) return null;
    const payload = (await res.json()) as CandleWindowResponse;
    const bars = payload.candles;
    if (bars.length === 0) return null;
    const last = bars[bars.length - 1];
    const prev = bars.length > 1 ? bars[bars.length - 2] : last;
    const quote = { price: last.close, prevClose: prev.close, time: last.time };
    latestCloseCache.set(symbol, quote);
    return quote;
  } catch {
    return null;
  }
}

export async function fetchChartCandlesWindow(params: {
  symbol: SymbolId;
  tf: Timeframe;
  asOf?: number | null;
  limit?: number;
  signal?: AbortSignal;
}): Promise<CandleWindowResponse> {
  const { symbol, tf, asOf, limit = 1200, signal } = params;
  const ds = datasetRegistry.get(symbol);
  const isLiveWindow = asOf == null;
  const effectiveAsOf = !isLiveWindow ? Math.floor(asOf) : undefined;
  const syncStamp = ds?.syncedAt ?? 0;
  const cacheKey = `${symbol}:${tf}:${effectiveAsOf ?? 'live'}:${limit}:${syncStamp}`;

  if (!isLiveWindow) {
    const cached = lruGet(windowLru, cacheKey);
    if (cached && ds && ds.minTs != null && ds.maxTs != null) {
      return {
        candles: cached,
        meta: {
          symbol,
          source: ds.source,
          sourceSymbol: ds.sourceSymbol,
          priceType: ds.priceType,
          isReal: true,
          tf,
          asOf: effectiveAsOf ?? ds.maxTs,
          minTs: ds.minTs,
          maxTs: ds.maxTs,
          syncedAt: syncStamp,
        },
      };
    }
  }

  if (staticHostingMode) {
    let candles: Candle[] = [];
    if (symbol === 'BTCUSD') {
      const liveBtc = await fetchDirectBinanceKlines(tf, Math.min(1000, limit), {
        endTimeSec: effectiveAsOf,
        signal,
      });
      if (liveBtc.length > 0) {
        if (effectiveAsOf != null && tf !== '1m') {
          const bucketStart = getUtcBucketStart(effectiveAsOf, tf);
          const completed = liveBtc.filter((b) => b.time < bucketStart);
          const mins = await fetchDirectBinanceKlines('1m', 260, {
            startTimeSec: bucketStart,
            endTimeSec: effectiveAsOf,
            signal,
          });
          const inBucket = mins.filter((b) => b.time >= bucketStart && b.time <= effectiveAsOf);
          if (inBucket.length > 0) {
            let high = inBucket[0].high;
            let low = inBucket[0].low;
            let volume = 0;
            for (const b of inBucket) {
              if (b.high > high) high = b.high;
              if (b.low < low) low = b.low;
              volume += b.volume;
            }
            completed.push({
              time: bucketStart,
              open: inBucket[0].open,
              high,
              low,
              close: inBucket[inBucket.length - 1].close,
              volume,
            });
          }
          candles = completed;
        } else {
          candles = effectiveAsOf != null ? liveBtc.filter((b) => b.time <= effectiveAsOf) : liveBtc;
        }
      }
    }

    if (candles.length === 0) {
      let allStatic = await fetchStaticTfCandles(symbol, tf, signal);
      if (effectiveAsOf != null) {
        // If replay target is outside static JSON coverage, backfill via browser Dukascopy JSONP
        if (supportsBrowserDukascopy(symbol)) {
          const earliestStatic = allStatic[0]?.time ?? Infinity;
          const latestStatic = allStatic.length > 0 ? allStatic[allStatic.length - 1].time : 0;
          if (effectiveAsOf > latestStatic || effectiveAsOf < earliestStatic) {
            try {
              const duka = await fetchBrowserDukascopyMidCandles(
                symbol,
                tf,
                Math.min(1500, limit),
                { cursorSec: effectiveAsOf, maxAgeMs: 60_000, signal }
              );
              if (duka.bars.length > 0) {
                allStatic = mergeCandlesByTimestamp(allStatic, duka.bars);
              }
            } catch {
              // Keep static bars on transient error
            }
          }
        }
        candles = await stitchStaticAsOf(symbol, tf, allStatic, effectiveAsOf, limit, signal);
      } else {
        let mergedLive = allStatic;

        // Backfill EVERY candle between static snapshot end and `now` directly via Dukascopy JSONP
        // so lower timeframes (1m/3m/5m/15m/30m/1H) and HTF never have a gap before the live candle.
        if (supportsBrowserDukascopy(symbol)) {
          const nowSec = Math.floor(Date.now() / 1000);
          const tfSec = TIMEFRAME_SECONDS[tf];
          const lastStaticTs =
            mergedLive.length > 0 ? mergedLive[mergedLive.length - 1].time : 0;
          const gapSec = Math.max(0, nowSec - lastStaticTs);
          const isIntraday =
            tf === '1m' || tf === '3m' || tf === '5m' || tf === '15m' || tf === '30m' || tf === '1H';
          const backfillLimit = isIntraday
            ? mergedLive.length === 0 || gapSec > 12 * 3600
              ? Math.min(1800, limit)
              : Math.min(1800, Math.max(36, Math.ceil(gapSec / tfSec) + 24))
            : Math.min(80, Math.max(10, Math.ceil(gapSec / tfSec) + 6));

          try {
            const duka = await fetchBrowserDukascopyMidCandles(symbol, tf, backfillLimit, {
              maxAgeMs: isIntraday ? 8_000 : 20_000,
              signal,
            });
            if (duka.bars.length > 0) {
              // If USTEC static LTF snapshot had stale cash-only Yahoo bars, prefer clean 24/5 Dukascopy bars
              if (symbol === 'USTEC' && isIntraday && gapSec > 6 * 3600 && duka.bars.length >= 200) {
                const earliestDuka = duka.bars[0].time;
                const prefix = mergedLive.filter((b) => b.time < earliestDuka);
                mergedLive = mergeCandlesByTimestamp(prefix, duka.bars);
              } else {
                mergedLive = mergeCandlesByTimestamp(mergedLive, duka.bars);
              }
              if (symbol === 'USTEC') {
                const lastDuka = duka.bars[duka.bars.length - 1];
                const prevClose = latestCloseCache.get(symbol)?.prevClose ?? lastDuka.open;
                latestCloseCache.set(symbol, {
                  price: lastDuka.close,
                  prevClose,
                  time: lastDuka.time,
                });
              }
            }
          } catch {
            // Fall back cleanly to static snapshot + TV scanner overlay
          }
        }

        candles = mergedLive.length > limit ? mergedLive.slice(mergedLive.length - limit) : mergedLive;

        // Overlay live TradingView active candle on top of the gap-free Dukascopy/Yahoo tail
        if (symbol !== 'BTCUSD' && TV_SCANNER_TICKERS[symbol]) {
          const quotes = await fetchTvScannerQuotes(TV_SCANNER_NON_CRYPTO_SYMBOLS, 2500);
          const tvQ = quotes.get(symbol);
          if (tvQ) {
            const recent1m = recordStaticLive1mBar(symbol, tvQ.candle1m);
            const buf = recent1m.length > 0 ? recent1m : getStaticLive1mBars(symbol);
            if (buf.length > 0) {
              candles = mergeExecBarsIntoChartCandles(candles, buf, tf, symbol);
            }
            const tvBar = tf === '1m' ? tvQ.candle1m : tvQ.tfCandles[tf];
            if (tvBar) {
              const last = candles[candles.length - 1];
              if (last && last.time === tvBar.time) {
                candles = mergeCandlesByTimestamp(candles, [tvBar]);
              } else if (!last || tvBar.time > last.time) {
                candles = [...candles, tvBar];
              } else if (candles.length >= 2 && candles[candles.length - 2].time === tvBar.time) {
                candles = mergeCandlesByTimestamp(candles, [tvBar]);
              }
            }
            if (candles.length > limit) {
              candles = candles.slice(candles.length - limit);
            }
          }
        }
      }
    }

    if (!isLiveWindow) {
      lruSet(windowLru, cacheKey, candles, MAX_WINDOW_CACHE);
    }
    const minTs = ds?.minTs ?? (candles[0]?.time ?? 0);
    const maxTs = Math.max(ds?.maxTs ?? 0, candles[candles.length - 1]?.time ?? 0);
    if (candles.length > 0 && isLiveWindow && symbol === 'BTCUSD') {
      const last = candles[candles.length - 1];
      const existingPrev = latestCloseCache.get(symbol)?.prevClose ?? candles[0].open;
      latestCloseCache.set(symbol, { price: last.close, prevClose: existingPrev, time: last.time });
    }
    return {
      candles,
      meta: {
        symbol,
        source: ds?.source ?? (symbol === 'BTCUSD' ? 'binance' : 'dukascopy'),
        sourceSymbol: ds?.sourceSymbol ?? symbol,
        priceType: ds?.priceType ?? (symbol === 'BTCUSD' ? 'spot' : 'mid'),
        isReal: true,
        tf,
        asOf: effectiveAsOf ?? maxTs,
        minTs,
        maxTs,
        syncedAt: syncStamp || Math.floor(Date.now() / 1000),
      },
    };
  }

  const qs = new URLSearchParams({
    symbol,
    tf,
    limit: String(limit),
  });
  if (effectiveAsOf != null) {
    qs.set('asOf', String(effectiveAsOf));
  }

  const res = await fetch(`/api/candles?${qs.toString()}`, {
    signal,
    cache: isLiveWindow ? 'no-store' : 'default',
  });
  if (!res.ok) {
    let errMsg = `HTTP ${res.status}`;
    try {
      const j = (await res.json()) as { error?: string };
      if (j.error) errMsg = j.error;
    } catch {
      // Ignore parse failure
    }
    throw new Error(errMsg);
  }
  const data = (await res.json()) as CandleWindowResponse;
  if (!isLiveWindow) {
    lruSet(windowLru, cacheKey, data.candles, MAX_WINDOW_CACHE);
  }

  if (data.candles.length > 0 && (isLiveWindow || effectiveAsOf === data.meta.maxTs)) {
    const last = data.candles[data.candles.length - 1];
    const prev = data.candles.length > 1 ? data.candles[data.candles.length - 2] : last;
    latestCloseCache.set(symbol, { price: last.close, prevClose: prev.close, time: last.time });
  }

  return data;
}

export async function fetchChartCandlesRange(params: {
  symbol: SymbolId;
  tf: Timeframe;
  from: number;
  to: number;
  signal?: AbortSignal;
}): Promise<{ candles: Candle[]; capped: boolean }> {
  const { symbol, tf, from, to, signal } = params;
  if (staticHostingMode) {
    if (symbol === 'BTCUSD') {
      const live = await fetchDirectBinanceKlines(tf, 1000, {
        startTimeSec: from,
        endTimeSec: to,
        signal,
      });
      const filtered = live.filter((c) => c.time >= from && c.time <= to);
      return { candles: filtered, capped: filtered.length >= 1000 };
    }
    const allStatic = await fetchStaticTfCandles(symbol, tf, signal);
    let combined = allStatic.filter((c) => c.time >= from && c.time <= to);
    const earliestStatic = allStatic[0]?.time ?? Infinity;
    if (supportsBrowserDukascopy(symbol) && (from < earliestStatic || combined.length < 5)) {
      try {
        const duka = await fetchBrowserDukascopyMidCandles(symbol, tf, 1500, {
          cursorSec: to,
          maxAgeMs: 120_000,
          signal,
        });
        if (duka.bars.length > 0) {
          const olderInRange = duka.bars.filter((c) => c.time >= from && c.time <= to);
          combined = mergeCandlesByTimestamp(olderInRange, combined);
        }
      } catch {
        // Keep static slice on transient network error
      }
    }
    return { candles: combined, capped: false };
  }

  const qs = new URLSearchParams({
    symbol,
    tf,
    from: String(Math.floor(from)),
    to: String(Math.floor(to)),
  });
  const res = await fetch(`/api/candles/range?${qs.toString()}`, { signal });
  if (!res.ok) {
    throw new Error(`Failed to fetch candle range (HTTP ${res.status})`);
  }
  return (await res.json()) as { candles: Candle[]; capped: boolean };
}

/**
 * Fetches and caches one UTC day of raw 1m execution bars (`[dayStart, dayStart + 86399]`).
 * Uses in-memory LRU -> IndexedDB v5 -> `/api/exec-bars`.
 */
async function loadExecDayChunk(symbol: SymbolId, dayStart: number): Promise<Candle[]> {
  const ds = datasetRegistry.get(symbol);
  const syncedAt = ds?.syncedAt ?? 0;
  const key = `v5:1m:${symbol}:${dayStart}:${syncedAt}`;

  const mem = lruGet(execDayLru, key);
  if (mem) return mem;

  const existingPromise = inFlightDayFetches.get(key);
  if (existingPromise) return existingPromise;

  const work = (async (): Promise<Candle[]> => {
    try {
      const idb = await loadHistoryChunk(key);
      if (idb && idb.length > 0) {
        lruSet(execDayLru, key, idb, MAX_DAY_CHUNK_CACHE);
        return idb;
      }

      const qs = new URLSearchParams({
        symbol,
        from: String(dayStart - 1),
        to: String(dayStart + 86399),
      });
      const res = await fetch(`/api/exec-bars?${qs.toString()}`);
      if (!res.ok) {
        throw new Error(`GET /api/exec-bars failed (HTTP ${res.status})`);
      }
      const data = (await res.json()) as { bars: Candle[] };
      const bars = data.bars ?? [];
      // Only cache non-empty day chunks so a transient live fetch hiccup never permanently poisons a day
      if (bars.length > 0) {
        lruSet(execDayLru, key, bars, MAX_DAY_CHUNK_CACHE);
      }

      const maxDayStart = ds?.maxTs != null ? Math.floor(ds.maxTs / 86400) * 86400 : 0;
      if (bars.length > 0 && dayStart < maxDayStart) {
        void saveHistoryChunk(key, symbol, '1m', bars);
      }
      return bars;
    } finally {
      inFlightDayFetches.delete(key);
    }
  })();

  inFlightDayFetches.set(key, work);
  return work;
}

export function prefetchExecDaysAhead(symbol: SymbolId, currentTs: number, days = 2): void {
  if (staticHostingMode) return;
  const ds = datasetRegistry.get(symbol);
  if (!ds || ds.maxTs == null) return;
  const baseDay = Math.floor(currentTs / 86400) * 86400;
  const maxDay = Math.floor(ds.maxTs / 86400) * 86400;

  for (let offset = 1; offset <= days; offset++) {
    const nextDay = baseDay + offset * 86400;
    if (nextDay > maxDay) break;
    const key = `v5:1m:${symbol}:${nextDay}:${ds.syncedAt ?? 0}`;
    if (!execDayLru.has(key) && !inFlightDayFetches.has(key)) {
      void loadExecDayChunk(symbol, nextDay).catch(() => {});
    }
  }
}

const ORDERED_EXEC_TFS: Timeframe[] = ['1m', '5m', '15m', '30m', '1H', '4H', '1D'];

function pickStaticBufferFetchTf(preferredTf: Timeframe, spanSec: number): Timeframe {
  const prefSec = TIMEFRAME_SECONDS[preferredTf];
  // Choose finest resolution that fits comfortably in one ~1500-bar forward buffer
  if (prefSec <= 300 && spanSec <= 12 * 3600) return '1m';
  if (prefSec <= 900 && spanSec <= 2 * 86400) return '5m';
  if (prefSec <= 1800 && spanSec <= 5 * 86400) return '15m';
  if (prefSec <= 3600 && spanSec <= 10 * 86400) return '15m';
  if (prefSec <= 14400 && spanSec <= 30 * 86400) return '1H';
  return '1H';
}

async function fetchStaticBufferedExecBars(
  symbol: SymbolId,
  fromExclusive: number,
  toInclusive: number,
  preferredTf: Timeframe = '1m'
): Promise<Candle[]> {
  const spanSec = Math.max(60, toInclusive - fromExclusive);
  const prefSec = TIMEFRAME_SECONDS[preferredTf];
  const fetchTf = pickStaticBufferFetchTf(preferredTf, spanSec);
  const fetchTfSec = TIMEFRAME_SECONDS[fetchTf];
  const cacheKey = `${symbol}:${fetchTf}`;

  // 1. Check in-memory forward buffer first (0ms hit during Play / Step Forward!)
  const cached = staticExecBufferCache.get(cacheKey);
  if (cached && cached.length > 0) {
    const firstTs = cached[0].time;
    const lastTs = cached[cached.length - 1].time;
    if (firstTs <= fromExclusive + fetchTfSec && lastTs >= toInclusive - fetchTfSec) {
      const hit = cached.filter((b) => b.time > fromExclusive && b.time <= toInclusive);
      if (hit.length > 0) return hit;
    }
  }

  // 2. Check static JSON files ONLY at resolution <= preferredTf so fine steps (e.g. 15m after 4H) never stall on coarser files
  const fineStaticTfs = ORDERED_EXEC_TFS.filter((tf) => TIMEFRAME_SECONDS[tf] <= Math.max(60, prefSec));
  for (const tf of fineStaticTfs) {
    const bars = await fetchStaticTfCandles(symbol, tf);
    if (bars.length === 0) continue;
    if (bars[0].time <= toInclusive && bars[bars.length - 1].time >= fromExclusive + 1) {
      const match = bars.filter((b) => b.time > fromExclusive && b.time <= toInclusive);
      if (match.length > 0) return match;
    }
  }

  // 3. Fetch a generous forward-buffered chunk directly from Binance (BTCUSD) or Dukascopy JSONP (FX/Gold/Indices)
  const ds = datasetRegistry.get(symbol);
  const nowSec = Math.floor(Date.now() / 1000);
  const maxBound = Math.max(ds?.maxTs ?? nowSec, toInclusive);

  if (symbol === 'BTCUSD') {
    const binanceTf: Timeframe =
      spanSec <= 600 * 60 ? '1m' : spanSec <= 2 * 86400 ? '5m' : spanSec <= 7 * 86400 ? '15m' : '1H';
    const bKey = `${symbol}:${binanceTf}`;
    const bCached = staticExecBufferCache.get(bKey);
    if (bCached && bCached.length > 0) {
      const bTfSec = TIMEFRAME_SECONDS[binanceTf];
      if (bCached[0].time <= fromExclusive + bTfSec && bCached[bCached.length - 1].time >= toInclusive - bTfSec) {
        const hit = bCached.filter((b) => b.time > fromExclusive && b.time <= toInclusive);
        if (hit.length > 0) return hit;
      }
    }
    const startSec = Math.max(0, fromExclusive - TIMEFRAME_SECONDS[binanceTf] * 5);
    const live = await fetchDirectBinanceKlines(binanceTf, 1000, {
      startTimeSec: startSec,
    });
    if (live.length > 0) {
      const merged = mergeCandlesByTimestamp(bCached ?? [], live);
      staticExecBufferCache.set(bKey, merged.length > 6000 ? merged.slice(merged.length - 6000) : merged);
      const out = merged.filter((b) => b.time > fromExclusive && b.time <= toInclusive);
      if (out.length > 0) return out;
    }
  } else if (supportsBrowserDukascopy(symbol)) {
    const inflightKey = `${cacheKey}:${Math.floor(toInclusive / Math.max(3600, fetchTfSec * 60))}`;
    let pending = staticExecBufferInFlight.get(inflightKey);
    if (!pending) {
      pending = (async () => {
        try {
          // Fetch ~1,500 bars ending well ahead of toInclusive so subsequent Play ticks hit RAM
          const forwardPad = Math.min(fetchTfSec * 900, Math.max(fetchTfSec * 200, spanSec * 6));
          const cursorSec = Math.min(maxBound, toInclusive + forwardPad);
          const duka = await fetchBrowserDukascopyMidCandles(symbol, fetchTf, 1500, {
            cursorSec,
            maxAgeMs: 120_000,
          });
          if (duka.bars.length > 0) {
            const prevBuf = staticExecBufferCache.get(cacheKey) ?? [];
            const merged = mergeCandlesByTimestamp(prevBuf, duka.bars);
            staticExecBufferCache.set(
              cacheKey,
              merged.length > 6000 ? merged.slice(merged.length - 6000) : merged
            );
            return merged;
          }
          return prevBufFallback(cacheKey);
        } catch {
          return prevBufFallback(cacheKey);
        } finally {
          staticExecBufferInFlight.delete(inflightKey);
        }
      })();
      staticExecBufferInFlight.set(inflightKey, pending);
    }
    const buf = await pending;
    const hit = buf.filter((b) => b.time > fromExclusive && b.time <= toInclusive);
    if (hit.length > 0) return hit;

    // If fetchTf wasn't available that far back (e.g. 1m older than Dukascopy's 1m archive), try coarser TFs up to preferredTf
    const fallbackTfs = ORDERED_EXEC_TFS.filter(
      (tf) => TIMEFRAME_SECONDS[tf] > fetchTfSec && TIMEFRAME_SECONDS[tf] <= Math.max(fetchTfSec, prefSec)
    );
    for (const fbTf of fallbackTfs) {
      try {
        const fbSec = TIMEFRAME_SECONDS[fbTf];
        const cursorSec = Math.min(maxBound, toInclusive + fbSec * 400);
        const dukaFb = await fetchBrowserDukascopyMidCandles(symbol, fbTf, 1500, {
          cursorSec,
          maxAgeMs: 120_000,
        });
        if (dukaFb.bars.length > 0) {
          const fbKey = `${symbol}:${fbTf}`;
          const mergedFb = mergeCandlesByTimestamp(staticExecBufferCache.get(fbKey) ?? [], dukaFb.bars);
          staticExecBufferCache.set(fbKey, mergedFb.length > 6000 ? mergedFb.slice(mergedFb.length - 6000) : mergedFb);
          const fbHit = mergedFb.filter((b) => b.time > fromExclusive && b.time <= toInclusive);
          if (fbHit.length > 0) return fbHit;
        }
      } catch {
        // try next fallback TF
      }
    }
  }

  // 4. Final fallback: check any remaining coarser static files
  for (const tf of ORDERED_EXEC_TFS) {
    const bars = await fetchStaticTfCandles(symbol, tf);
    if (bars.length === 0) continue;
    if (bars[0].time <= toInclusive) {
      const match = bars.filter((b) => b.time > fromExclusive && b.time <= toInclusive);
      if (match.length > 0) return match;
    }
  }
  return [];
}

function prevBufFallback(cacheKey: string): Candle[] {
  return staticExecBufferCache.get(cacheKey) ?? [];
}

export async function fetchExecBarsBuffered(
  symbol: SymbolId,
  fromExclusive: number,
  toInclusive: number,
  preferredTf: Timeframe = '1m'
): Promise<Candle[]> {
  if (toInclusive <= fromExclusive) return [];

  if (staticHostingMode) {
    return fetchStaticBufferedExecBars(symbol, fromExclusive, toInclusive, preferredTf);
  }

  const spanDays = Math.ceil((toInclusive - fromExclusive) / 86400);

  if (spanDays > 10) {
    const qs = new URLSearchParams({
      symbol,
      from: String(Math.floor(fromExclusive)),
      to: String(Math.floor(toInclusive)),
      tf: preferredTf,
    });
    const res = await fetch(`/api/exec-bars?${qs.toString()}`);
    if (!res.ok) throw new Error(`GET /api/exec-bars failed (HTTP ${res.status})`);
    const data = (await res.json()) as { bars: Candle[] };
    return data.bars ?? [];
  }

  const firstDay = Math.floor((fromExclusive + 1) / 86400) * 86400;
  const lastDay = Math.floor(toInclusive / 86400) * 86400;
  const days: number[] = [];
  for (let d = firstDay; d <= lastDay; d += 86400) {
    days.push(d);
  }

  const chunks = await Promise.all(days.map((d) => loadExecDayChunk(symbol, d)));
  const out: Candle[] = [];
  for (const bars of chunks) {
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      if (b.time > fromExclusive && b.time <= toInclusive) {
        out.push(b);
      }
    }
  }

  // Fallback query with preferredTf hint if 1m day chunks had no bars in this window
  if (out.length === 0) {
    try {
      const qs = new URLSearchParams({
        symbol,
        from: String(Math.floor(fromExclusive)),
        to: String(Math.floor(toInclusive)),
        tf: preferredTf,
      });
      const res = await fetch(`/api/exec-bars?${qs.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as { bars: Candle[] };
        if (data.bars && data.bars.length > 0) {
          return data.bars;
        }
      }
    } catch {
      // ignore fallback error
    }
  }

  prefetchExecDaysAhead(symbol, toInclusive, 2);
  return out;
}

export async function fetchNextBarTs(
  symbol: SymbolId,
  afterTs: number,
  preferredTf: Timeframe = '1m'
): Promise<number | null> {
  const ds = datasetRegistry.get(symbol);
  if (!ds || ds.maxTs == null || afterTs >= ds.maxTs) return null;

  if (staticHostingMode) {
    if (symbol === 'BTCUSD') {
      const live1m = await fetchDirectBinanceKlines('1m', 10, { startTimeSec: afterTs + 1 });
      const found = live1m.find((b) => b.time > afterTs);
      if (found) return found.time;
    }

    // Check in-memory staticExecBufferCache first
    let earliest: number | null = null;
    for (const [k, buf] of staticExecBufferCache.entries()) {
      if (!k.startsWith(`${symbol}:`)) continue;
      const found = buf.find((b) => b.time > afterTs);
      if (found && (earliest == null || found.time < earliest)) {
        earliest = found.time;
      }
    }

    // Scan ALL static TF files and pick the true earliest bar > afterTs (never jump weeks ahead to 1m.json[0]!)
    for (const tf of ORDERED_EXEC_TFS) {
      const bars = await fetchStaticTfCandles(symbol, tf);
      const found = bars.find((b) => b.time > afterTs);
      if (found && (earliest == null || found.time < earliest)) {
        earliest = found.time;
      }
    }

    // If browser Dukascopy is supported and no nearby bar was found in static files, probe Dukascopy forward
    if (supportsBrowserDukascopy(symbol) && (earliest == null || earliest - afterTs > 4 * 3600)) {
      try {
        const probeTf: Timeframe = TIMEFRAME_SECONDS[preferredTf] <= 900 ? '5m' : '15m';
        const probeEnd = Math.min(ds.maxTs, afterTs + 5 * 86400);
        const duka = await fetchBrowserDukascopyMidCandles(symbol, probeTf, 1500, {
          cursorSec: probeEnd,
          maxAgeMs: 120_000,
        });
        const found = duka.bars.find((b) => b.time > afterTs);
        if (found && (earliest == null || found.time < earliest)) {
          earliest = found.time;
        }
      } catch {
        // keep static earliest
      }
    }

    return earliest;
  }

  const dayStart = Math.floor(afterTs / 86400) * 86400;
  const key = `v5:1m:${symbol}:${dayStart}:${ds.syncedAt ?? 0}`;
  const cachedDay = lruGet(execDayLru, key);
  if (cachedDay && cachedDay.length > 0) {
    for (let i = 0; i < cachedDay.length; i++) {
      if (cachedDay[i].time > afterTs) {
        return cachedDay[i].time;
      }
    }
  }

  const qs = new URLSearchParams({
    symbol,
    after: String(Math.floor(afterTs)),
    tf: preferredTf,
  });
  const res = await fetch(`/api/next-bar?${qs.toString()}`);
  if (!res.ok) return null;
  const data = (await res.json()) as { nextTs: number | null };
  return data.nextTs;
}

export async function fetchDatasetIssues(
  symbol: SymbolId,
  limit = 200
): Promise<{ symbol: SymbolId; total: number; issues: DataIssueItem[] }> {
  if (staticHostingMode) {
    return { symbol, total: 0, issues: [] };
  }
  const res = await fetch(
    `/api/datasets/${encodeURIComponent(symbol)}/issues?limit=${Math.min(500, Math.max(1, limit))}`
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch data issues (HTTP ${res.status})`);
  }
  return (await res.json()) as { symbol: SymbolId; total: number; issues: DataIssueItem[] };
}

export async function triggerServerSync(opts?: {
  symbols?: SymbolId[];
  years?: number;
  force?: boolean;
}): Promise<void> {
  if (staticHostingMode) {
    throw new Error('Server sync requires running the local Node server (`npm run dev`). Static GitHub Pages updates automatically via GitHub Actions.');
  }
  const res = await fetch('/api/data/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts ?? {}),
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const j = (await res.json()) as { error?: string };
      if (j.error) msg = j.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
}

export async function cancelServerSync(): Promise<void> {
  if (staticHostingMode) return;
  await fetch('/api/data/sync/cancel', { method: 'POST' });
}

export async function triggerServerVerify(): Promise<VerifyResponse> {
  if (staticHostingMode) {
    const datasets = Array.from(datasetRegistry.values());
    const totalBars = datasets.reduce((sum, d) => sum + d.barCount, 0);
    return {
      dbExists: false,
      dbBytes: 0,
      totalBars,
      totalViolations: 0,
      passed: true,
      symbols: datasets.map((d) => ({
        symbol: d.symbol,
        barCount: d.barCount,
        minTs: d.minTs,
        maxTs: d.maxTs,
        invalidOhlcRows: 0,
        badTimestampRows: 0,
        nonMonotonicRows: 0,
        issueCounts: {},
        passed: true,
      })),
    };
  }
  const res = await fetch('/api/data/verify', { method: 'POST' });
  if (!res.ok) {
    throw new Error(`Verify failed (HTTP ${res.status})`);
  }
  return (await res.json()) as VerifyResponse;
}
