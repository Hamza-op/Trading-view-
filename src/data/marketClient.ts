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
  hasTvScannerMapping,
  TV_SCANNER_NON_CRYPTO_SYMBOLS,
} from './tvScanner';
import { getStaticLive1mBars, recordStaticLive1mBar } from './liveFeedClient';
import {
  fetchBrowserDukascopyMidCandles,
  supportsBrowserDukascopy,
} from './dukascopyBrowser';
import {
  recordPrefetchHit,
  wasmMergeCandles,
} from '../engine/rustDataEngine';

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
  'SAXO:XAUUSD': 'xauusd',
  'SAXO:XAGUSD': 'xagusd',
  'SAXO:USOIL': 'usoil',
  'SAXO:EURUSD': 'eurusd',
  'SAXO:GBPUSD': 'gbpusd',
  'SAXO:USDJPY': 'usdjpy',
  'SAXO:AUDUSD': 'audusd',
  'SAXO:NZDUSD': 'nzdusd',
  'SAXO:USDCAD': 'usdcad',
  'SAXO:USDCHF': 'usdchf',
  'SAXO:EURGBP': 'eurgbp',
  'SAXO:US500': 'us500',
  'SAXO:US30': 'us30',
  'SAXO:NAS100': 'ustec',
  'SAXO:DE40': 'de30',
  'SAXO:UK100': 'uk100',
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

const MAX_WINDOW_CACHE = 80;
const MAX_RANGE_CACHE = 80;
const MAX_DAY_CHUNK_CACHE = 64;
const MAX_NEXT_BAR_CACHE = 128;
const MAX_EMPTY_DAY_CACHE = 256;
const RECENT_EMPTY_DAY_TTL_MS = 60_000;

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
const windowInFlight = new Map<string, Promise<CandleWindowResponse>>();
const rangeLru = new Map<string, { candles: Candle[]; capped: boolean }>();
const rangeInFlight = new Map<string, Promise<{ candles: Candle[]; capped: boolean }>>();
const execDayLru = new Map<string, Candle[]>();
/** Negative cache for empty UTC days (e.g. weekends/holidays): value is fetchedAt ms (Infinity for finalized historical days) */
const emptyDayCache = new Map<string, number>();
const inFlightDayFetches = new Map<string, Promise<Candle[]>>();
const nextBarLru = new Map<string, number | null>();
const nextBarInFlight = new Map<string, Promise<number | null>>();
const staticFileCache = new Map<string, Candle[]>();
const staticFileInFlight = new Map<string, Promise<Candle[]>>();
const staticExecBufferCache = new Map<string, Candle[]>();
const staticExecBufferInFlight = new Map<string, Promise<Candle[]>>();
const MAX_LIVE_WINDOW_CACHE = 64;
const liveWindowLru = new Map<string, { candles: Candle[]; fetchedAt: number }>();
const prefetchInFlight = new Map<string, Promise<void>>();

function findLastIndexAtOrBefore(bars: Candle[], ts: number): number {
  let lo = 0;
  let hi = bars.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (bars[mid].time <= ts) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

function findFirstIndexAtOrAfter(bars: Candle[], ts: number): number {
  let lo = 0;
  let hi = bars.length - 1;
  let best = bars.length;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (bars[mid].time >= ts) {
      best = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return best;
}

function findFirstIndexAfter(bars: Candle[], ts: number): number {
  let lo = 0;
  let hi = bars.length - 1;
  let best = bars.length;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (bars[mid].time > ts) {
      best = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return best;
}

function sliceBarsAfterUntil(bars: Candle[], fromExclusive: number, toInclusive: number): Candle[] {
  if (bars.length === 0 || toInclusive <= fromExclusive) return [];
  const start = findFirstIndexAfter(bars, fromExclusive);
  if (start >= bars.length) return [];
  const end = findLastIndexAtOrBefore(bars, toInclusive);
  if (end < start) return [];
  return bars.slice(start, end + 1);
}

function sliceBarsInRange(bars: Candle[], fromInclusive: number, toInclusive: number): Candle[] {
  if (bars.length === 0 || toInclusive < fromInclusive) return [];
  const start = findFirstIndexAtOrAfter(bars, fromInclusive);
  if (start >= bars.length) return [];
  const end = findLastIndexAtOrBefore(bars, toInclusive);
  if (end < start) return [];
  return bars.slice(start, end + 1);
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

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

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000
): Promise<Response> {
  const controller = new AbortController();
  const callerSignal = init.signal;
  if (callerSignal?.aborted) {
    controller.abort();
  }
  const onCallerAbort = () => controller.abort();
  callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
}

function withSoftTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, timeoutMs);
    promise.then(
      (val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      },
      () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      }
    );
  });
}

async function fetchDirectBinanceKlines(
  tf: Timeframe,
  limit: number,
  options?: { startTimeSec?: number; endTimeSec?: number; signal?: AbortSignal; timeoutMs?: number }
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

  const isFinalizedHistorical =
    options?.endTimeSec != null && options.endTimeSec < Math.floor(Date.now() / 1000) - 120;
  const perHostTimeoutMs = options?.timeoutMs ?? 4500;

  for (const host of BINANCE_REST_HOSTS) {
    try {
      const res = await fetchWithTimeout(
        `${host}/api/v3/klines?${qs.toString()}`,
        {
          signal: options?.signal,
          cache: isFinalizedHistorical ? 'default' : 'no-store',
        },
        perHostTimeoutMs
      );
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
          open > 0 &&
          high > 0 &&
          low > 0 &&
          close > 0
        ) {
          out.push({
            time,
            open,
            high: Math.max(open, high, low, close),
            low: Math.min(open, high, low, close),
            close,
            volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
          });
        }
      }
      if (out.length > 0) return out;
    } catch {
      if (options?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    }
  }
  return [];
}

const STATIC_FALLBACK_SOURCES: Partial<Record<Timeframe, Timeframe[]>> = {
  '3m': ['1m'],
  '5m': ['1m'],
  '15m': ['5m', '1m'],
  '30m': ['15m', '5m', '1m'],
  '1H': ['30m', '15m', '5m'],
  '4H': ['1H', '30m', '15m'],
  '1D': ['4H', '1H'],
  '1W': ['1D', '4H', '1H'],
  '1M': ['1D', '1W'],
};

async function fetchStaticTfFileRaw(
  symbol: SymbolId,
  tf: Timeframe,
  signal?: AbortSignal
): Promise<Candle[]> {
  const slug = STATIC_SYMBOL_SLUG[symbol];
  const cacheKey = `${slug}:${tf}`;
  const cached = staticFileCache.get(cacheKey);
  if (cached && cached.length > 0) return cached;

  let inflight = staticFileInFlight.get(cacheKey);
  if (!inflight) {
    // Do NOT bind a single caller's AbortSignal to the shared cache-populating fetch
    inflight = (async (): Promise<Candle[]> => {
      try {
        const url = `${getBasePath()}market-data/${slug}/${tf}.json`;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const res = await fetchWithTimeout(
              url,
              { cache: attempt > 0 ? 'reload' : 'default' },
              8000
            );
            if (!res.ok) {
              if (res.status >= 500 && attempt === 0) {
                await new Promise((r) => setTimeout(r, 350));
                continue;
              }
              return [];
            }
            const ct = res.headers.get('content-type') ?? '';
            if (ct.includes('text/html')) return [];
            const raw = (await res.json()) as Array<[number, number, number, number, number, number]>;
            if (!Array.isArray(raw)) return [];
            const parsed: Candle[] = [];
            for (let i = 0; i < raw.length; i++) {
              const r = raw[i];
              if (!Array.isArray(r) || r.length < 5) continue;
              const time = Math.floor(Number(r[0]));
              const open = Number(r[1]);
              const high = Number(r[2]);
              const low = Number(r[3]);
              const close = Number(r[4]);
              const volume = Number(r[5] ?? 0);
              if (
                !Number.isFinite(time) ||
                !Number.isFinite(open) ||
                !Number.isFinite(high) ||
                !Number.isFinite(low) ||
                !Number.isFinite(close) ||
                open <= 0 ||
                high <= 0 ||
                low <= 0 ||
                close <= 0
              ) {
                continue;
              }
              parsed.push({
                time,
                open,
                high: Math.max(open, high, low, close),
                low: Math.min(open, high, low, close),
                close,
                volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
              });
            }
            // Only cache non-empty snapshots so transient empty/failed fetches can recover later
            if (parsed.length > 0) {
              staticFileCache.set(cacheKey, parsed);
            }
            return parsed;
          } catch {
            if (attempt === 0) {
              await new Promise((r) => setTimeout(r, 350));
              continue;
            }
            return [];
          }
        }
        return [];
      } finally {
        staticFileInFlight.delete(cacheKey);
      }
    })();

    staticFileInFlight.set(cacheKey, inflight);
  }
  return raceWithAbort(inflight, signal);
}

async function fetchStaticTfCandles(
  symbol: SymbolId,
  tf: Timeframe,
  signal?: AbortSignal,
  allowFallback = true
): Promise<Candle[]> {
  if (tf === '3m') {
    const mins = await fetchStaticTfFileRaw(symbol, '1m', signal);
    return mins.length > 0 ? aggregateCandlesByTimeframe(mins, '3m', symbol) : [];
  }
  const direct = await fetchStaticTfFileRaw(symbol, tf, signal);
  if (direct.length > 0 || !allowFallback) {
    return direct;
  }
  // If this exact timeframe's static snapshot was empty/failed during export, synthesize it from a finer available snapshot
  const fallbacks = STATIC_FALLBACK_SOURCES[tf];
  if (fallbacks) {
    for (const srcTf of fallbacks) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const srcBars = await fetchStaticTfFileRaw(symbol, srcTf, signal);
      if (srcBars.length > 0) {
        const agg = aggregateCandlesByTimeframe(srcBars, tf, symbol);
        if (agg.length > 0) return agg;
      }
    }
  }
  return [];
}

function isFlatBar(c: Candle): boolean {
  return c.open === c.high && c.high === c.low && c.low === c.close;
}

function mergeCandlesByTimestamp(base: Candle[], overlay: Candle[]): Candle[] {
  if (overlay.length === 0) return base;
  if (base.length === 0) return overlay.slice().sort((a, b) => a.time - b.time);

  // Fast path: strictly disjoint ascending append or prepend avoids Map + sort allocations
  if (overlay[0].time > base[base.length - 1].time) {
    let sorted = true;
    for (let i = 1; i < overlay.length; i++) {
      if (overlay[i].time <= overlay[i - 1].time) {
        sorted = false;
        break;
      }
    }
    if (sorted) return base.concat(overlay);
  } else if (overlay[overlay.length - 1].time < base[0].time) {
    let sorted = true;
    for (let i = 1; i < overlay.length; i++) {
      if (overlay[i].time <= overlay[i - 1].time) {
        sorted = false;
        break;
      }
    }
    if (sorted) return overlay.concat(base);
  }

  // Rust WASM linear O(N+M) two-pointer merge avoids JS Map + Array.from + sort allocations
  if (base.length + overlay.length >= 128) {
    let baseAsc = true;
    for (let i = 1; i < base.length; i++) {
      if (base[i].time <= base[i - 1].time) {
        baseAsc = false;
        break;
      }
    }
    let overlayAsc = baseAsc;
    if (overlayAsc) {
      for (let i = 1; i < overlay.length; i++) {
        if (overlay[i].time <= overlay[i - 1].time) {
          overlayAsc = false;
          break;
        }
      }
    }
    if (baseAsc && overlayAsc) {
      const wasmMerged = wasmMergeCandles(base, overlay);
      if (wasmMerged) return wasmMerged;
    }
  }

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
    const lastIdx = findLastIndexAtOrBefore(allBars, asOf);
    if (lastIdx < 0) return [];
    const startIdx = Math.max(0, lastIdx + 1 - limit);
    return allBars.slice(startIdx, lastIdx + 1);
  }
  const bucketStart = getUtcBucketStart(asOf, tf, symbol);
  const sessionRange = getBucketSessionRange(bucketStart, tf, symbol);
  const completedEnd = findFirstIndexAtOrAfter(allBars, bucketStart);
  const completed = allBars.slice(Math.max(0, completedEnd - Math.max(0, limit - 1)), completedEnd);
  const mins = await fetchStaticTfCandles(symbol, '1m', signal);
  const inBucket = sliceBarsInRange(mins, sessionRange.startTs, asOf);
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
    const exactIdx = findFirstIndexAtOrAfter(allBars, bucketStart);
    if (exactIdx < allBars.length && allBars[exactIdx].time === bucketStart) {
      completed.push(allBars[exactIdx]);
    }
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
  windowInFlight.clear();
  rangeLru.clear();
  rangeInFlight.clear();
  execDayLru.clear();
  emptyDayCache.clear();
  nextBarLru.clear();
  nextBarInFlight.clear();
  staticExecBufferCache.clear();
  liveWindowLru.clear();
}

export async function fetchServerDatasets(): Promise<ServerDatasetsResponse> {
  let data: ServerDatasetsResponse | null = null;

  if (!staticHostingMode) {
    try {
      const res = await fetchWithTimeout('/api/datasets', { cache: 'no-store' }, 6000);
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
    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetchWithTimeout(
          staticUrl,
          { cache: attempt === 0 ? 'no-store' : 'reload' },
          8000
        );
        if (!res.ok) {
          lastErr = new Error(`Unable to load market datasets (HTTP ${res.status})`);
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 400 * Math.pow(3, attempt)));
            continue;
          }
          throw lastErr;
        }
        const ct = res.headers.get('content-type') ?? '';
        if (ct.includes('text/html')) {
          throw new Error('Market datasets JSON not found on static host');
        }
        data = (await res.json()) as ServerDatasetsResponse;
        staticHostingMode = true;
        break;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 400 * Math.pow(3, attempt)));
          continue;
        }
        throw lastErr;
      }
    }
    if (!data) {
      throw lastErr ?? new Error('Unable to load market datasets');
    }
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
    } else if (hasTvScannerMapping(symbol)) {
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

function liveWindowKey(symbol: SymbolId, tf: Timeframe): string {
  return `${symbol}:${tf}`;
}

function idbWindowKey(symbol: SymbolId, tf: Timeframe): string {
  return `win:v1:${symbol}:${tf}`;
}

function cacheLiveWindow(symbol: SymbolId, tf: Timeframe, candles: Candle[]): void {
  if (candles.length === 0) return;
  const bounded = candles.length > 2500 ? candles.slice(candles.length - 2500) : candles;
  lruSet(liveWindowLru, liveWindowKey(symbol, tf), { candles: bounded, fetchedAt: Date.now() }, MAX_LIVE_WINDOW_CACHE);
  const resTag: '1D' | '1H' | '1m' =
    tf === '1D' || tf === '1W' || tf === '1M' ? '1D' : tf === '1H' || tf === '4H' ? '1H' : '1m';
  void saveHistoryChunk(idbWindowKey(symbol, tf), symbol, resTag, bounded);
}

/**
 * Synchronous 0ms L1 RAM lookup for instant chart switching before async revalidation completes.
 */
export function getInstantCachedWindow(
  symbol: SymbolId,
  tf: Timeframe,
  maxAgeMs = 15 * 60_000
): Candle[] | null {
  const hit = lruGet(liveWindowLru, liveWindowKey(symbol, tf));
  if (hit && hit.candles.length > 0 && Date.now() - hit.fetchedAt <= maxAgeMs) {
    return hit.candles;
  }
  return null;
}

/**
 * Predictive background prefetcher (called on hover/focus or idle) so timeframe & symbol clicks hit L1 RAM in <1ms.
 */
export function prefetchChartWindow(symbol: SymbolId, tf: Timeframe, limit = 1200): void {
  if (!datasetRegistry.has(symbol)) return;
  const key = liveWindowKey(symbol, tf);
  const existing = liveWindowLru.get(key);
  if (existing && existing.candles.length > 0 && Date.now() - existing.fetchedAt < 30_000) {
    return;
  }
  if (prefetchInFlight.has(key)) return;

  const task = (async () => {
    try {
      const res = await fetchChartCandlesWindow({ symbol, tf, asOf: null, limit });
      if (res.candles.length > 0) {
        recordPrefetchHit(1);
      }
    } catch {
      // Silent background prefetch
    } finally {
      prefetchInFlight.delete(key);
    }
  })();

  prefetchInFlight.set(key, task);
}

const ADJACENT_PREFETCH_ORDER: Record<Timeframe, Timeframe[]> = {
  '1m': ['5m', '15m', '1H'],
  '3m': ['5m', '15m', '1m'],
  '5m': ['15m', '1H', '1m'],
  '15m': ['1H', '5m', '4H', '1D'],
  '30m': ['1H', '15m', '4H'],
  '1H': ['4H', '15m', '1D', '5m'],
  '4H': ['1D', '1H', '15m'],
  '1D': ['4H', '1H', '1W'],
  '1W': ['1D', '1M', '4H'],
  '1M': ['1W', '1D'],
};

let adjacentPrefetchTimer: ReturnType<typeof setTimeout> | null = null;

export function prefetchAdjacentTimeframes(symbol: SymbolId, currentTf: Timeframe): void {
  if (typeof window === 'undefined' || !datasetRegistry.has(symbol)) return;
  if (adjacentPrefetchTimer != null) {
    clearTimeout(adjacentPrefetchTimer);
    adjacentPrefetchTimer = null;
  }
  const neighbors = ADJACENT_PREFETCH_ORDER[currentTf] ?? ['15m', '1H', '4H'];
  adjacentPrefetchTimer = setTimeout(() => {
    adjacentPrefetchTimer = null;
    const schedule = (fn: () => void) => {
      const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void })
        .requestIdleCallback;
      if (typeof ric === 'function') {
        ric(fn, { timeout: 1200 });
      } else {
        setTimeout(fn, 150);
      }
    };
    neighbors.slice(0, 3).forEach((tf, idx) => {
      setTimeout(() => schedule(() => prefetchChartWindow(symbol, tf)), idx * 240);
    });
  }, 380);
}

export async function fetchChartCandlesWindow(params: {
  symbol: SymbolId;
  tf: Timeframe;
  asOf?: number | null;
  limit?: number;
  signal?: AbortSignal;
  onPreliminaryData?: (candles: Candle[], source: 'ram' | 'idb' | 'static') => void;
}): Promise<CandleWindowResponse> {
  const { symbol, tf, asOf, limit = 1200, signal, onPreliminaryData } = params;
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
    const existingWin = windowInFlight.get(cacheKey);
    if (existingWin) {
      return raceWithAbort(existingWin, signal);
    }
  }

  let deliveredPreliminary = false;
  if (isLiveWindow && onPreliminaryData && !signal?.aborted) {
    const ramHit = getInstantCachedWindow(symbol, tf);
    if (ramHit && ramHit.length > 0) {
      deliveredPreliminary = true;
      onPreliminaryData(ramHit.length > limit ? ramHit.slice(ramHit.length - limit) : ramHit, 'ram');
    } else {
      // Non-blocking L2 IndexedDB binary Float64Array fast-paint (~3-8ms across full reloads!)
      void loadHistoryChunk(idbWindowKey(symbol, tf))
        .then((idbBars) => {
          if (signal?.aborted || deliveredPreliminary || !idbBars || idbBars.length === 0) return;
          deliveredPreliminary = true;
          const sliced = idbBars.length > limit ? idbBars.slice(idbBars.length - limit) : idbBars;
          onPreliminaryData(sliced, 'idb');
        })
        .catch(() => {});
    }
  }

  const runWindowFetch = async (): Promise<CandleWindowResponse> => {
    if (staticHostingMode) {
      let candles: Candle[] = [];
      if (symbol === 'BTCUSD') {
        const liveBtc = await fetchDirectBinanceKlines(tf, Math.min(1000, limit), {
          endTimeSec: effectiveAsOf,
        });
        if (liveBtc.length > 0) {
          if (effectiveAsOf != null && tf !== '1m') {
            const bucketStart = getUtcBucketStart(effectiveAsOf, tf);
            const completed = liveBtc.filter((b) => b.time < bucketStart);
            const mins = await fetchDirectBinanceKlines('1m', 260, {
              startTimeSec: bucketStart,
              endTimeSec: effectiveAsOf,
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
        let allStatic = await fetchStaticTfCandles(symbol, tf);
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
                  { cursorSec: effectiveAsOf, maxAgeMs: 60_000 }
                );
                if (duka.bars.length > 0) {
                  allStatic = mergeCandlesByTimestamp(allStatic, duka.bars);
                }
              } catch {
                // Keep static bars on transient error
              }
            }
          }
          candles = await stitchStaticAsOf(symbol, tf, allStatic, effectiveAsOf, limit);
        } else {
          let mergedLive = allStatic;
          const hasStaticBase = mergedLive.length > 0;
          // Paint static snapshot immediately via SWR BEFORE waiting on Dukascopy/TV scanner!
          if (hasStaticBase && onPreliminaryData && !deliveredPreliminary && !signal?.aborted) {
            deliveredPreliminary = true;
            const prelimSlice = mergedLive.length > limit ? mergedLive.slice(mergedLive.length - limit) : mergedLive;
            onPreliminaryData(prelimSlice, 'static');
          }
          // When static bars already exist, cap live enrichment wait so slow/blocked third-party
          // endpoints (Dukascopy/TV scanner) never hold up chart rendering for 10-16+ seconds.
          const enrichTimeoutMs = hasStaticBase ? 3500 : 8500;

          const nowSec = Math.floor(Date.now() / 1000);
          const tfSec = TIMEFRAME_SECONDS[tf];
          const lastStaticTs = hasStaticBase ? mergedLive[mergedLive.length - 1].time : 0;
          const gapSec = Math.max(0, nowSec - lastStaticTs);
          const isIntraday =
            tf === '1m' || tf === '3m' || tf === '5m' || tf === '15m' || tf === '30m' || tf === '1H';
          const backfillLimit = isIntraday
            ? !hasStaticBase || gapSec > 12 * 3600
              ? Math.min(1800, limit)
              : Math.min(1800, Math.max(36, Math.ceil(gapSec / tfSec) + 24))
            : Math.min(80, Math.max(10, Math.ceil(gapSec / tfSec) + 6));

          const dukaTask = supportsBrowserDukascopy(symbol)
            ? withSoftTimeout(
                fetchBrowserDukascopyMidCandles(symbol, tf, backfillLimit, {
                  maxAgeMs: isIntraday ? 8_000 : 20_000,
                  priority: true,
                  timeoutMs: hasStaticBase ? 4500 : 8500,
                }).catch(() => ({ bars: [] as Candle[], bid: null, ask: null })),
                enrichTimeoutMs,
                { bars: [] as Candle[], bid: null, ask: null }
              )
            : Promise.resolve({ bars: [] as Candle[], bid: null, ask: null });

          const tvTask =
            symbol !== 'BTCUSD' && hasTvScannerMapping(symbol)
              ? withSoftTimeout(
                  fetchTvScannerQuotes(TV_SCANNER_NON_CRYPTO_SYMBOLS, 2500).catch(() => new Map()),
                  enrichTimeoutMs,
                  new Map()
                )
              : Promise.resolve(new Map());

          const [duka, quotes] = await Promise.all([dukaTask, tvTask]);

          if (duka.bars.length > 0) {
            // If USTEC/SAXO:NAS100 static LTF snapshot had stale cash-only bars, prefer clean 24/5 Dukascopy bars
            if (
              (symbol === 'USTEC' || symbol === 'SAXO:NAS100') &&
              isIntraday &&
              gapSec > 6 * 3600 &&
              duka.bars.length >= 200
            ) {
              const earliestDuka = duka.bars[0].time;
              const prefix = mergedLive.filter((b) => b.time < earliestDuka);
              mergedLive = mergeCandlesByTimestamp(prefix, duka.bars);
            } else {
              mergedLive = mergeCandlesByTimestamp(mergedLive, duka.bars);
            }
            if (!quotes.get(symbol)) {
              const lastDuka = duka.bars[duka.bars.length - 1];
              const prevClose = latestCloseCache.get(symbol)?.prevClose ?? lastDuka.open;
              latestCloseCache.set(symbol, {
                price: lastDuka.close,
                prevClose,
                time: lastDuka.time,
              });
            }
          }

          candles = mergedLive.length > limit ? mergedLive.slice(mergedLive.length - limit) : mergedLive;

          // Overlay live TradingView active candle on top of the gap-free Dukascopy/Yahoo tail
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

      if (isLiveWindow && candles.length > 0) {
        cacheLiveWindow(symbol, tf, candles);
      } else if (!isLiveWindow && candles.length > 0) {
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

    let res: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        res = await fetchWithTimeout(
          `/api/candles?${qs.toString()}`,
          {
            // Shared historical fetches don't take a single caller's AbortSignal
            signal: isLiveWindow ? signal : undefined,
            cache: isLiveWindow ? 'no-store' : 'default',
          },
          12_000
        );
        if (res.ok || (res.status < 500 && res.status !== 429)) break;
      } catch (err) {
        if (signal?.aborted) throw err;
        if (attempt === 1) throw err;
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
    if (!res) {
      throw new Error('Market data request failed');
    }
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
    if (isLiveWindow && data.candles.length > 0) {
      cacheLiveWindow(symbol, tf, data.candles);
    } else if (!isLiveWindow && data.candles.length > 0) {
      lruSet(windowLru, cacheKey, data.candles, MAX_WINDOW_CACHE);
    }

    if (data.candles.length > 0 && (isLiveWindow || effectiveAsOf === data.meta.maxTs)) {
      const last = data.candles[data.candles.length - 1];
      const prev = data.candles.length > 1 ? data.candles[data.candles.length - 2] : last;
      latestCloseCache.set(symbol, { price: last.close, prevClose: prev.close, time: last.time });
    }

    return data;
  };

  if (isLiveWindow) {
    return runWindowFetch();
  }

  const shared = runWindowFetch().finally(() => {
    windowInFlight.delete(cacheKey);
  });
  windowInFlight.set(cacheKey, shared);
  return raceWithAbort(shared, signal);
}

export async function fetchChartCandlesRange(params: {
  symbol: SymbolId;
  tf: Timeframe;
  from: number;
  to: number;
  signal?: AbortSignal;
}): Promise<{ candles: Candle[]; capped: boolean }> {
  const { symbol, tf, signal } = params;
  const from = Math.floor(params.from);
  const to = Math.floor(params.to);
  if (to < from) return { candles: [], capped: false };

  const ds = datasetRegistry.get(symbol);
  const syncStamp = ds?.syncedAt ?? 0;
  const isFinalizedHistorical = to < Math.floor(Date.now() / 1000) - 120;
  const rangeKey = `${symbol}:${tf}:${from}:${to}:${syncStamp}`;

  if (isFinalizedHistorical) {
    const cached = lruGet(rangeLru, rangeKey);
    if (cached) return cached;
  }

  const existing = rangeInFlight.get(rangeKey);
  if (existing) {
    return raceWithAbort(existing, signal);
  }

  const work = (async (): Promise<{ candles: Candle[]; capped: boolean }> => {
    try {
      let result: { candles: Candle[]; capped: boolean };
      if (staticHostingMode) {
        if (symbol === 'BTCUSD') {
          const live = await fetchDirectBinanceKlines(tf, 1000, {
            startTimeSec: from,
            endTimeSec: to,
          });
          const filtered = sliceBarsInRange(live, from, to);
          result = { candles: filtered, capped: filtered.length >= 1000 };
        } else {
          const allStatic = await fetchStaticTfCandles(symbol, tf);
          let combined = sliceBarsInRange(allStatic, from, to);
          const earliestStatic = allStatic[0]?.time ?? Infinity;
          if (supportsBrowserDukascopy(symbol) && (from < earliestStatic || combined.length < 5)) {
            try {
              const duka = await fetchBrowserDukascopyMidCandles(symbol, tf, 1500, {
                cursorSec: to,
                maxAgeMs: 120_000,
              });
              if (duka.bars.length > 0) {
                const olderInRange = sliceBarsInRange(duka.bars, from, to);
                combined = mergeCandlesByTimestamp(olderInRange, combined);
              }
            } catch {
              // Keep static slice on transient network error
            }
          }
          result = { candles: combined, capped: false };
        }
      } else {
        const qs = new URLSearchParams({
          symbol,
          tf,
          from: String(from),
          to: String(to),
        });
        const res = await fetch(`/api/candles/range?${qs.toString()}`, {
          cache: isFinalizedHistorical ? 'default' : 'no-store',
        });
        if (!res.ok) {
          throw new Error(`Failed to fetch candle range (HTTP ${res.status})`);
        }
        result = (await res.json()) as { candles: Candle[]; capped: boolean };
      }

      if (isFinalizedHistorical) {
        lruSet(rangeLru, rangeKey, result, MAX_RANGE_CACHE);
      }
      return result;
    } finally {
      rangeInFlight.delete(rangeKey);
    }
  })();

  rangeInFlight.set(rangeKey, work);
  return raceWithAbort(work, signal);
}

/**
 * Fetches and caches one UTC day of raw 1m execution bars (`[dayStart, dayStart + 86399]`).
 * Uses in-memory LRU -> IndexedDB v5 -> `/api/exec-bars`.
 */
function isCachedEmptyDay(key: string): boolean {
  const stampedAt = emptyDayCache.get(key);
  if (stampedAt === undefined) return false;
  if (stampedAt === Infinity || Date.now() - stampedAt < RECENT_EMPTY_DAY_TTL_MS) {
    return true;
  }
  emptyDayCache.delete(key);
  return false;
}

function recordEmptyDay(key: string, finalizedHistorical: boolean): void {
  lruSet(
    emptyDayCache,
    key,
    finalizedHistorical ? Infinity : Date.now(),
    MAX_EMPTY_DAY_CACHE
  );
}

function trimExecBufferAroundTarget(merged: Candle[], targetTs: number, maxLen = 6000): Candle[] {
  if (merged.length <= maxLen) return merged;
  const idx = findLastIndexAtOrBefore(merged, targetTs);
  if (idx < 0) return merged.slice(0, maxLen);
  const start = Math.max(0, Math.min(merged.length - maxLen, idx - Math.floor(maxLen / 2)));
  return merged.slice(start, start + maxLen);
}

async function loadExecDayChunk(symbol: SymbolId, dayStart: number): Promise<Candle[]> {
  const ds = datasetRegistry.get(symbol);
  const syncedAt = ds?.syncedAt ?? 0;
  const key = `v5:1m:${symbol}:${dayStart}:${syncedAt}`;

  const mem = lruGet(execDayLru, key);
  if (mem) return mem;

  if (isCachedEmptyDay(key)) return [];

  const existingPromise = inFlightDayFetches.get(key);
  if (existingPromise) return existingPromise;

  const maxDayStart = ds?.maxTs != null ? Math.floor(ds.maxTs / 86400) * 86400 : 0;
  const isFinalizedHistorical = maxDayStart > 0 && dayStart < maxDayStart - 86400;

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
      const res = await fetch(`/api/exec-bars?${qs.toString()}`, {
        cache: isFinalizedHistorical ? 'default' : 'no-store',
      });
      if (!res.ok) {
        throw new Error(`GET /api/exec-bars failed (HTTP ${res.status})`);
      }
      const data = (await res.json()) as { bars: Candle[] };
      const bars = data.bars ?? [];
      if (bars.length > 0) {
        lruSet(execDayLru, key, bars, MAX_DAY_CHUNK_CACHE);
        if (dayStart < maxDayStart) {
          void saveHistoryChunk(key, symbol, '1m', bars);
        }
      } else {
        // Negative-cache weekends/holidays so prefetchExecDaysAhead never spams /api/exec-bars on every tick
        recordEmptyDay(key, isFinalizedHistorical);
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
    if (!execDayLru.has(key) && !isCachedEmptyDay(key) && !inFlightDayFetches.has(key)) {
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

  // 1. Check in-memory forward buffer first (0ms binary-search hit during Play / Step Forward / Rewind!)
  const cached = staticExecBufferCache.get(cacheKey);
  if (cached && cached.length > 0) {
    const firstTs = cached[0].time;
    const lastTs = cached[cached.length - 1].time;
    if (firstTs <= fromExclusive + fetchTfSec && lastTs >= toInclusive - fetchTfSec) {
      const hit = sliceBarsAfterUntil(cached, fromExclusive, toInclusive);
      if (hit.length > 0) return hit;
    }
  }

  // 2. Check static JSON files ONLY at resolution <= preferredTf so fine steps (e.g. 15m after 4H) never stall on coarser files
  const fineStaticTfs = ORDERED_EXEC_TFS.filter((tf) => TIMEFRAME_SECONDS[tf] <= Math.max(60, prefSec));
  for (const tf of fineStaticTfs) {
    const bars = await fetchStaticTfCandles(symbol, tf);
    if (bars.length === 0) continue;
    if (bars[0].time <= toInclusive && bars[bars.length - 1].time >= fromExclusive + 1) {
      const match = sliceBarsAfterUntil(bars, fromExclusive, toInclusive);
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
        const hit = sliceBarsAfterUntil(bCached, fromExclusive, toInclusive);
        if (hit.length > 0) return hit;
      }
    }
    const startSec = Math.max(0, fromExclusive - TIMEFRAME_SECONDS[binanceTf] * 5);
    const live = await fetchDirectBinanceKlines(binanceTf, 1000, {
      startTimeSec: startSec,
    });
    if (live.length > 0) {
      const merged = mergeCandlesByTimestamp(bCached ?? [], live);
      staticExecBufferCache.set(bKey, trimExecBufferAroundTarget(merged, toInclusive, 6000));
      const out = sliceBarsAfterUntil(merged, fromExclusive, toInclusive);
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
            // Center retention around toInclusive so rewinding far back never evicts the newly fetched older bars!
            const trimmed = trimExecBufferAroundTarget(merged, toInclusive, 6000);
            staticExecBufferCache.set(cacheKey, trimmed);
            return trimmed;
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
    const hit = sliceBarsAfterUntil(buf, fromExclusive, toInclusive);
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
          const trimmedFb = trimExecBufferAroundTarget(mergedFb, toInclusive, 6000);
          staticExecBufferCache.set(fbKey, trimmedFb);
          const fbHit = sliceBarsAfterUntil(trimmedFb, fromExclusive, toInclusive);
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
      const match = sliceBarsAfterUntil(bars, fromExclusive, toInclusive);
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
  let anyDayHadBars = false;
  for (const bars of chunks) {
    if (bars.length === 0) continue;
    anyDayHadBars = true;
    const slice = sliceBarsAfterUntil(bars, fromExclusive, toInclusive);
    for (let i = 0; i < slice.length; i++) {
      out.push(slice[i]);
    }
  }

  // Only fire fallback preferredTf query when day chunks returned ZERO bars at all (never for known historical gaps inside a populated SQLite day!)
  const ds = datasetRegistry.get(symbol);
  const maxDayStart = ds?.maxTs != null ? Math.floor(ds.maxTs / 86400) * 86400 : 0;
  const isFinalizedHistorical = maxDayStart > 0 && lastDay < maxDayStart - 86400;
  const hasRealSqliteArchive = (ds?.barCount ?? 0) > 50_000;
  if (out.length === 0 && !anyDayHadBars && !(isFinalizedHistorical && hasRealSqliteArchive)) {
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
      const foundIdx = findFirstIndexAfter(live1m, afterTs);
      if (foundIdx < live1m.length) return live1m[foundIdx].time;
    }

    // Check in-memory staticExecBufferCache first using binary search
    let earliest: number | null = null;
    for (const [k, buf] of staticExecBufferCache.entries()) {
      if (!k.startsWith(`${symbol}:`)) continue;
      const idx = findFirstIndexAfter(buf, afterTs);
      if (idx < buf.length && (earliest == null || buf[idx].time < earliest)) {
        earliest = buf[idx].time;
      }
    }

    // Scan static TF files concurrently and pick the true earliest bar > afterTs
    if (earliest == null || earliest - afterTs > 60) {
      const allStaticLists = await Promise.all(
        ORDERED_EXEC_TFS.map((tf) => fetchStaticTfCandles(symbol, tf))
      );
      for (const bars of allStaticLists) {
        const idx = findFirstIndexAfter(bars, afterTs);
        if (idx < bars.length && (earliest == null || bars[idx].time < earliest)) {
          earliest = bars[idx].time;
        }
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
        const idx = findFirstIndexAfter(duka.bars, afterTs);
        if (idx < duka.bars.length && (earliest == null || duka.bars[idx].time < earliest)) {
          earliest = duka.bars[idx].time;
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
    const idx = findFirstIndexAfter(cachedDay, afterTs);
    if (idx < cachedDay.length) {
      return cachedDay[idx].time;
    }
  }

  const flooredAfter = Math.floor(afterTs);
  const nextBarKey = `${symbol}:${flooredAfter}:${preferredTf}:${ds.syncedAt ?? 0}`;
  const isFinalizedHistorical = flooredAfter < ds.maxTs - 120;
  if (isFinalizedHistorical && nextBarLru.has(nextBarKey)) {
    return lruGet(nextBarLru, nextBarKey) ?? null;
  }

  const inflight = nextBarInFlight.get(nextBarKey);
  if (inflight) return inflight;

  const work = (async (): Promise<number | null> => {
    try {
      const qs = new URLSearchParams({
        symbol,
        after: String(flooredAfter),
        tf: preferredTf,
      });
      const res = await fetch(`/api/next-bar?${qs.toString()}`, {
        cache: isFinalizedHistorical ? 'default' : 'no-store',
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { nextTs: number | null };
      const val = data.nextTs ?? null;
      if (isFinalizedHistorical && val != null) {
        lruSet(nextBarLru, nextBarKey, val, MAX_NEXT_BAR_CACHE);
      }
      return val;
    } finally {
      nextBarInFlight.delete(nextBarKey);
    }
  })();

  nextBarInFlight.set(nextBarKey, work);
  return work;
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
