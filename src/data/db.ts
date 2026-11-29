import {
  Candle,
  ChartSettings,
  ClosedTrade,
  DrawingObject,
  DrawingTemplate,
  DrawingToolId,
  IndicatorInstance,
  OpenPosition,
  PendingOrder,
  StrategyDefinition,
  SymbolId,
  Timeframe,
} from './types';

const DB_NAME = 'QuantReplayDB';
const DB_VERSION = 4;

export type StoreName =
  | 'datasets'
  | 'drawings'
  | 'templates'
  | 'sessions'
  | 'strategies'
  | 'preferences'
  | 'history_chunks';

export interface HistoryChunkRecord {
  key: string;
  symbol: SymbolId;
  resolution: '1D' | '1H' | '1m';
  barCount: number;
  /** Packed flat Float64Array: [time, open, high, low, close, volume, ...] (6 values per candle) */
  buffer: ArrayBuffer;
  lastAccess: number;
}

export interface SyncedMarketMeta {
  symbol: SymbolId;
  source: 'binance' | 'yahoo' | 'local';
  dailyCount: number;
  hourlyCount: number;
  minTime: number;
  maxTime: number;
  syncedAt: number;
}

const MAX_IDB_HISTORY_CHUNKS = 600;
const CANDLE_STRIDE = 6;

let dbPromise: Promise<IDBDatabase> | null = null;
let idbChunkWriteCounter = 0;

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDB(): Promise<IDBDatabase> {
  if (!isIndexedDbAvailable()) {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const oldVersion = event.oldVersion || 0;
      const stores: StoreName[] = [
        'datasets',
        'drawings',
        'templates',
        'sessions',
        'strategies',
        'preferences',
        'history_chunks',
      ];
      for (const name of stores) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name);
        }
      }
      // Purge obsolete pre-v4 history chunks so upgraded real market data hydrates cleanly
      if (oldVersion > 0 && oldVersion < 4 && req.transaction) {
        try {
          req.transaction.objectStore('history_chunks').clear();
        } catch {
          // Ignore if freshly created
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });

  return dbPromise;
}

export async function dbSet<T>(storeName: StoreName, key: string, value: T): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful degradation if quota/private mode blocks IDB
  }
}

export async function dbGet<T>(storeName: StoreName, key: string): Promise<T | null> {
  if (!isIndexedDbAvailable()) return null;
  try {
    const db = await openDB();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

/**
 * Lossless compact binary packing for OHLCV candles (~48 bytes/candle vs ~200+ bytes as JS objects).
 */
export function packCandles(candles: Candle[]): ArrayBuffer {
  const arr = new Float64Array(candles.length * CANDLE_STRIDE);
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const base = i * CANDLE_STRIDE;
    arr[base] = c.time;
    arr[base + 1] = c.open;
    arr[base + 2] = c.high;
    arr[base + 3] = c.low;
    arr[base + 4] = c.close;
    arr[base + 5] = c.volume;
  }
  return arr.buffer;
}

/**
 * Fast zero-copy-view unpack from packed ArrayBuffer back to Candle[].
 */
export function unpackCandles(buffer: ArrayBuffer): Candle[] {
  const arr = new Float64Array(buffer);
  const count = Math.floor(arr.length / CANDLE_STRIDE);
  const out: Candle[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const base = i * CANDLE_STRIDE;
    out[i] = {
      time: arr[base],
      open: arr[base + 1],
      high: arr[base + 2],
      low: arr[base + 3],
      close: arr[base + 4],
      volume: arr[base + 5],
    };
  }
  return out;
}

/**
 * Enforces strict IndexedDB chunk storage cap using LRU eviction on `lastAccess`,
 * keeping all 1D and 1H permanent market histories pinned and only pruning old 1m day chunks.
 */
export async function pruneHistoryChunks(maxChunks = MAX_IDB_HISTORY_CHUNKS): Promise<number> {
  if (!isIndexedDbAvailable()) return 0;
  try {
    const db = await openDB();
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction('history_chunks', 'readwrite');
      const store = tx.objectStore('history_chunks');
      const entries: Array<{ key: IDBValidKey; lastAccess: number; resolution: string }> = [];
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          const val = cursor.value as HistoryChunkRecord | undefined;
          entries.push({
            key: cursor.key,
            lastAccess: val?.lastAccess ?? 0,
            resolution: val?.resolution ?? '1m',
          });
          cursor.continue();
        } else {
          if (entries.length <= maxChunks) {
            resolve(0);
            return;
          }
          // Protect permanent 1D and 1H market chunks; evict oldest 1m chunks first
          entries.sort((a, b) => {
            const aPin = a.resolution === '1D' || a.resolution === '1H' ? 1 : 0;
            const bPin = b.resolution === '1D' || b.resolution === '1H' ? 1 : 0;
            if (aPin !== bPin) return aPin - bPin;
            return a.lastAccess - b.lastAccess;
          });
          const toDelete = entries.length - maxChunks;
          for (let i = 0; i < toDelete; i++) {
            store.delete(entries[i].key);
          }
          tx.oncomplete = () => resolve(toDelete);
        }
      };
      cursorReq.onerror = () => reject(cursorReq.error);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return 0;
  }
}

export async function saveHistoryChunk(
  key: string,
  symbol: SymbolId,
  resolution: '1D' | '1H' | '1m',
  candles: Candle[]
): Promise<void> {
  if (!isIndexedDbAvailable() || candles.length === 0) return;
  const record: HistoryChunkRecord = {
    key,
    symbol,
    resolution,
    barCount: candles.length,
    buffer: packCandles(candles),
    lastAccess: Date.now(),
  };
  await dbSet('history_chunks', key, record);
  idbChunkWriteCounter++;
  if (idbChunkWriteCounter % 32 === 0) {
    void pruneHistoryChunks(MAX_IDB_HISTORY_CHUNKS);
  }
}

export async function loadHistoryChunk(key: string): Promise<Candle[] | null> {
  if (!isIndexedDbAvailable()) return null;
  const record = await dbGet<HistoryChunkRecord>('history_chunks', key);
  if (!record || !(record.buffer instanceof ArrayBuffer)) return null;
  return unpackCandles(record.buffer);
}

export async function saveMarketSyncMeta(meta: Record<string, SyncedMarketMeta>): Promise<void> {
  await dbSet('preferences', 'market_sync_meta_v3', meta);
}

export async function loadMarketSyncMeta(): Promise<Record<string, SyncedMarketMeta> | null> {
  return dbGet<Record<string, SyncedMarketMeta>>('preferences', 'market_sync_meta_v3');
}

export async function getHistoryChunkStats(): Promise<{ count: number; totalBytes: number }> {
  if (!isIndexedDbAvailable()) return { count: 0, totalBytes: 0 };
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('history_chunks', 'readonly');
      const store = tx.objectStore('history_chunks');
      let count = 0;
      let totalBytes = 0;
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const val = cursor.value as HistoryChunkRecord | undefined;
          count++;
          totalBytes += val?.buffer?.byteLength ?? 0;
          cursor.continue();
        } else {
          resolve({ count, totalBytes });
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return { count: 0, totalBytes: 0 };
  }
}

export interface PersistedSession {
  startingBalance: number;
  balance: number;
  positions: OpenPosition[];
  pendingOrders: PendingOrder[];
  closedTrades: ClosedTrade[];
  updatedAt: number;
}

export interface PersistedPreferences {
  chartSettings?: ChartSettings;
  favoriteTimeframes?: Timeframe[];
  favoriteTools?: DrawingToolId[];
  indicators?: IndicatorInstance[];
}

export const persistence = {
  saveDrawings: (drawings: DrawingObject[]) => dbSet('drawings', 'all', drawings),
  loadDrawings: () => dbGet<DrawingObject[]>('drawings', 'all'),

  saveTemplates: (templates: DrawingTemplate[]) => dbSet('templates', 'all', templates),
  loadTemplates: () => dbGet<DrawingTemplate[]>('templates', 'all'),

  saveSession: (session: PersistedSession) => dbSet('sessions', 'active', session),
  loadSession: () => dbGet<PersistedSession>('sessions', 'active'),

  saveStrategies: (strategies: StrategyDefinition[]) => dbSet('strategies', 'all', strategies),
  loadStrategies: () => dbGet<StrategyDefinition[]>('strategies', 'all'),

  saveCustomDataset: (symbol: SymbolId, candles: Candle[]) => dbSet('datasets', symbol, candles),
  loadCustomDataset: (symbol: SymbolId) => dbGet<Candle[]>('datasets', symbol),

  savePreferences: (prefs: PersistedPreferences) => dbSet('preferences', 'user', prefs),
  loadPreferences: () => dbGet<PersistedPreferences>('preferences', 'user'),

  saveHistoryChunk,
  loadHistoryChunk,
  pruneHistoryChunks,
  getHistoryChunkStats,
};
