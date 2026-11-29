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
import { registerRealDatasetBounds } from './historicalGenerator';

export interface ServerDatasetsResponse {
  dbExists: boolean;
  dbBytes: number;
  datasets: DatasetInfo[];
  catalog: DatasetCatalogItem[];
  syncRunning: boolean;
}

export interface CandleWindowResponse {
  candles: Candle[];
  meta: {
    symbol: SymbolId;
    source: 'binance' | 'dukascopy';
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

const MAX_WINDOW_CACHE = 40;
const MAX_DAY_CHUNK_CACHE = 45;

const datasetRegistry = new Map<SymbolId, DatasetInfo>();
const latestCloseCache = new Map<SymbolId, { price: number; prevClose: number; time: number }>();

const windowLru = new Map<string, Candle[]>();
const execDayLru = new Map<string, Candle[]>();
const inFlightDayFetches = new Map<string, Promise<Candle[]>>();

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
  demoModeEnabled: boolean
): DataProvenance | 'none' {
  const custom = customDatasets[symbol];
  if (custom && custom.length > 0) return 'imported';
  const ds = datasetRegistry.get(symbol);
  if (ds && ds.barCount > 0 && ds.minTs != null && ds.maxTs != null) return 'real';
  if (demoModeEnabled) return 'synthetic';
  return 'none';
}

export function clearMarketClientCaches(): void {
  windowLru.clear();
  execDayLru.clear();
}

export async function fetchServerDatasets(): Promise<ServerDatasetsResponse> {
  const res = await fetch('/api/datasets', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`GET /api/datasets failed with HTTP ${res.status}`);
  }
  const data = (await res.json()) as ServerDatasetsResponse;

  datasetRegistry.clear();
  for (const ds of data.datasets) {
    if (ds.barCount > 0 && ds.minTs != null && ds.maxTs != null) {
      datasetRegistry.set(ds.symbol, ds);
      registerRealDatasetBounds(ds.symbol, ds.minTs, ds.maxTs);
    }
  }
  return data;
}

export async function fetchLatestQuoteForSymbol(symbol: SymbolId): Promise<{
  price: number;
  prevClose: number;
  time: number;
} | null> {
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

  // Only serve from LRU cache for historical replay windows (asOf != null).
  // Live windows always fetch fresh up-to-the-second market candles from the server.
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
      lruSet(execDayLru, key, bars, MAX_DAY_CHUNK_CACHE);

      // Persist complete past UTC days into IndexedDB v5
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

/**
 * Prefetches the next 2 UTC days of 1m bars in the background so fast playback
 * steps without blocking on network round-trips (< 1 HTTP request per 10 steps).
 */
export function prefetchExecDaysAhead(symbol: SymbolId, currentTs: number, days = 2): void {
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

/**
 * Returns raw 1m execution bars strictly inside `(fromExclusive, toInclusive]`
 * using UTC day-chunk caching + background prefetching.
 */
export async function fetchExecBarsBuffered(
  symbol: SymbolId,
  fromExclusive: number,
  toInclusive: number
): Promise<Candle[]> {
  if (toInclusive <= fromExclusive) return [];
  const spanDays = Math.ceil((toInclusive - fromExclusive) / 86400);

  // For wide multi-week jumps (e.g. stepping 1W/1M), query directly in one request
  if (spanDays > 10) {
    const qs = new URLSearchParams({
      symbol,
      from: String(Math.floor(fromExclusive)),
      to: String(Math.floor(toInclusive)),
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

  prefetchExecDaysAhead(symbol, toInclusive, 2);
  return out;
}

/**
 * Returns the next available 1m bar timestamp strictly after `afterTs`.
 * Answers synchronously from cached day chunks when possible, falling back to `/api/next-bar`.
 */
export async function fetchNextBarTs(symbol: SymbolId, afterTs: number): Promise<number | null> {
  const ds = datasetRegistry.get(symbol);
  if (!ds || ds.maxTs == null || afterTs >= ds.maxTs) return null;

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
  await fetch('/api/data/sync/cancel', { method: 'POST' });
}

export async function triggerServerVerify(): Promise<VerifyResponse> {
  const res = await fetch('/api/data/verify', { method: 'POST' });
  if (!res.ok) {
    throw new Error(`Verify failed (HTTP ${res.status})`);
  }
  return (await res.json()) as VerifyResponse;
}
