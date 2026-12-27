import {
  Candle,
  ChartSettings,
  ChartTemplate,
  ChartType,
  ChecklistItem,
  ClosedTrade,
  DrawingObject,
  DrawingTemplate,
  DrawingToolId,
  IndicatorInstance,
  OpenPosition,
  PendingOrder,
  ReplayedWindow,
  SavedRun,
  StrategyDefinition,
  SymbolId,
  Timeframe,
} from './types';

const DB_NAME = 'QuantReplayDB';
const DB_VERSION = 8;

export type StoreName =
  | 'datasets'
  | 'drawings'
  | 'templates'
  | 'sessions'
  | 'strategies'
  | 'preferences'
  | 'history_chunks'
  | 'screenshots'
  | 'runs'
  | 'replayed_windows'
  | 'profiles'
  | 'notebook';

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
  source: 'binance' | 'dukascopy' | 'yahoo' | 'local';
  dailyCount: number;
  hourlyCount: number;
  minTime: number;
  maxTime: number;
  syncedAt: number;
}

const MAX_IDB_HISTORY_CHUNKS = 600;
const CANDLE_STRIDE = 6;
const BYTES_PER_CANDLE = CANDLE_STRIDE * 8;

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
        'screenshots',
        'runs',
        'replayed_windows',
        'profiles',
        'notebook',
      ];
      for (const name of stores) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name);
        }
      }
      if (req.transaction) {
        const historyStore = req.transaction.objectStore('history_chunks');
        if (!historyStore.indexNames.contains('by_lastAccess')) {
          try {
            historyStore.createIndex('by_lastAccess', 'lastAccess', { unique: false });
          } catch {
            // Ignore index creation failure in restricted environments
          }
        }
        // Purge pre-v5 history chunks (synthetic/Yahoo/v3 chunks) so real 1m chunks hydrate cleanly
        if (oldVersion > 0 && oldVersion < 5) {
          try {
            historyStore.clear();
          } catch {
            // Ignore if freshly created
          }
        }
      }
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error('IndexedDB upgrade blocked by another tab'));
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {
          // Ignore close error
        }
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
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
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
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
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  } catch {
    return null;
  }
}

export async function dbGetAll<T>(storeName: StoreName): Promise<T[]> {
  if (!isIndexedDbAvailable()) return [];
  try {
    const db = await openDB();
    return await new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  } catch {
    return [];
  }
}

export async function dbDelete(storeName: StoreName, key: string): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  } catch {
    // Ignore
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
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength === 0) return [];
  if (buffer.byteLength % BYTES_PER_CANDLE !== 0) {
    if (buffer.byteLength % 8 !== 0) return [];
  }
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

export async function pruneHistoryChunks(maxChunks = MAX_IDB_HISTORY_CHUNKS): Promise<number> {
  if (!isIndexedDbAvailable()) return 0;
  try {
    const db = await openDB();
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction('history_chunks', 'readwrite');
      const store = tx.objectStore('history_chunks');

      // Fast path: count + openKeyCursor on by_lastAccess avoids deserializing MBs of Float64Arrays
      if (store.indexNames.contains('by_lastAccess')) {
        const countReq = store.count();
        countReq.onsuccess = () => {
          const total = countReq.result;
          const toDelete = total - maxChunks;
          if (toDelete <= 0) {
            resolve(0);
            return;
          }
          let deleted = 0;
          const idx = store.index('by_lastAccess');
          const keyCursorReq = idx.openKeyCursor();
          keyCursorReq.onsuccess = () => {
            const cursor = keyCursorReq.result;
            if (cursor && deleted < toDelete) {
              store.delete(cursor.primaryKey);
              deleted++;
              cursor.continue();
            }
          };
          keyCursorReq.onerror = () => reject(keyCursorReq.error);
          tx.oncomplete = () => resolve(deleted);
        };
        countReq.onerror = () => reject(countReq.error);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
        return;
      }

      const entries: Array<{ key: IDBValidKey; lastAccess: number }> = [];
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          const val = cursor.value as HistoryChunkRecord | undefined;
          entries.push({
            key: cursor.key,
            lastAccess: val?.lastAccess ?? 0,
          });
          cursor.continue();
        } else {
          if (entries.length <= maxChunks) {
            resolve(0);
            return;
          }
          entries.sort((a, b) => a.lastAccess - b.lastAccess);
          const toDelete = entries.length - maxChunks;
          for (let i = 0; i < toDelete; i++) {
            store.delete(entries[i].key);
          }
          tx.oncomplete = () => resolve(toDelete);
        }
      };
      cursorReq.onerror = () => reject(cursorReq.error);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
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
  if (record.buffer.byteLength === 0 || record.buffer.byteLength % BYTES_PER_CANDLE !== 0) {
    return null;
  }
  return unpackCandles(record.buffer);
}

export async function clearHistoryChunks(): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('history_chunks', 'readwrite');
      tx.objectStore('history_chunks').clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  } catch {
    // Ignore
  }
}

// Screenshot Blob storage (keeps session JSON tiny and fast!)
export async function saveScreenshotDataUrlAsBlob(
  tradeOrPosId: string,
  kind: 'entry' | 'exit',
  dataUrl: string
): Promise<boolean> {
  if (!isIndexedDbAvailable() || !dataUrl) return false;
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    await dbSet('screenshots', `${tradeOrPosId}:${kind}`, blob);
    return true;
  } catch {
    return false;
  }
}

export async function saveScreenshotBlob(
  tradeOrPosId: string,
  kind: 'entry' | 'exit',
  blob: Blob
): Promise<void> {
  await dbSet('screenshots', `${tradeOrPosId}:${kind}`, blob);
}

export async function loadScreenshotBlob(
  tradeOrPosId: string,
  kind: 'entry' | 'exit'
): Promise<Blob | null> {
  return dbGet<Blob>('screenshots', `${tradeOrPosId}:${kind}`);
}

export async function deleteScreenshotsForId(tradeOrPosId: string): Promise<void> {
  await Promise.all([
    dbDelete('screenshots', `${tradeOrPosId}:entry`),
    dbDelete('screenshots', `${tradeOrPosId}:exit`),
  ]);
}

export async function saveMarketSyncMeta(meta: Record<string, SyncedMarketMeta>): Promise<void> {
  await dbSet('preferences', 'market_sync_meta_v5', meta);
}

export async function loadMarketSyncMeta(): Promise<Record<string, SyncedMarketMeta> | null> {
  return dbGet<Record<string, SyncedMarketMeta>>('preferences', 'market_sync_meta_v5');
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
  sessionId?: string;
  startingBalance: number;
  balance: number;
  positions: OpenPosition[];
  pendingOrders: PendingOrder[];
  closedTrades: ClosedTrade[];
  updatedAt: number;
}

export interface PersistedPreferences {
  chartSettings?: ChartSettings;
  chartTemplates?: ChartTemplate[];
  defaultChartTemplateId?: string | null;
  favoriteTimeframes?: Timeframe[];
  favoriteChartTypes?: ChartType[];
  favoriteTools?: DrawingToolId[];
  indicators?: IndicatorInstance[];
  checklistItems?: ChecklistItem[];
}

export const persistence = {
  saveDrawings: (drawings: DrawingObject[]) => dbSet('drawings', 'all', drawings),
  loadDrawings: () => dbGet<DrawingObject[]>('drawings', 'all'),

  saveTemplates: (templates: DrawingTemplate[]) => dbSet('templates', 'all', templates),
  loadTemplates: () => dbGet<DrawingTemplate[]>('templates', 'all'),

  saveSession: (session: PersistedSession) => dbSet('sessions', 'active', session),
  loadSession: () => dbGet<PersistedSession>('sessions', 'active'),

  saveRuns: (runs: SavedRun[]) => dbSet('runs', 'all', runs),
  loadRuns: () => dbGet<SavedRun[]>('runs', 'all'),

  saveReplayedWindows: (windows: ReplayedWindow[]) => dbSet('replayed_windows', 'all', windows),
  loadReplayedWindows: () => dbGet<ReplayedWindow[]>('replayed_windows', 'all'),

  saveStrategies: (strategies: StrategyDefinition[]) => dbSet('strategies', 'all', strategies),
  loadStrategies: () => dbGet<StrategyDefinition[]>('strategies', 'all'),

  saveCustomDataset: (symbol: SymbolId, candles: Candle[]) => dbSet('datasets', symbol, candles),
  loadCustomDataset: (symbol: SymbolId) => dbGet<Candle[]>('datasets', symbol),

  savePreferences: (prefs: PersistedPreferences) => dbSet('preferences', 'user', prefs),
  loadPreferences: () => dbGet<PersistedPreferences>('preferences', 'user'),

  saveWorkspace: (workspace: import('./browserStorage').PersistedWorkspaceSnapshot) =>
    dbSet('preferences', 'workspace_v1', workspace),
  loadWorkspace: () =>
    dbGet<import('./browserStorage').PersistedWorkspaceSnapshot>('preferences', 'workspace_v1'),

  saveProfile: (username: string, profile: import('./types').UserProfileData) =>
    dbSet('profiles', username, profile),
  loadProfile: (username: string) =>
    dbGet<import('./types').UserProfileData>('profiles', username),
  deleteProfile: (username: string) => dbDelete('profiles', username),
  listProfiles: () => dbGetAll<import('./types').UserProfileData>('profiles'),

  saveNotebook: (pages: import('./notebookTypes').NotebookPage[]) =>
    dbSet('notebook', 'pages_v1', pages),
  loadNotebook: () => dbGet<import('./notebookTypes').NotebookPage[]>('notebook', 'pages_v1'),

  saveHistoryChunk,
  loadHistoryChunk,
  pruneHistoryChunks,
  clearHistoryChunks,
  getHistoryChunkStats,

  saveScreenshotDataUrlAsBlob,
  saveScreenshotBlob,
  loadScreenshotBlob,
  deleteScreenshotsForId,
};
