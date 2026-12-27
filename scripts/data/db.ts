import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { SymbolId } from '../../src/data/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = path.resolve(__dirname, '../..');
export const DATA_DIR = path.join(PROJECT_ROOT, 'data');
export const RAW_DATA_DIR = path.join(DATA_DIR, 'raw');
export const MARKET_DB_PATH = path.join(DATA_DIR, 'market.db');
export const MANIFEST_PATH = path.join(DATA_DIR, 'manifest.json');

export interface SymbolSourceConfig {
  symbol: SymbolId;
  source: 'binance' | 'dukascopy' | 'yahoo';
  sourceSymbol: string;
  priceType: 'spot' | 'mid' | 'bid';
  note: string;
  is24x7: boolean;
  flagLargeMovePct: number | null;
}

export const SYMBOL_SOURCES: Record<SymbolId, SymbolSourceConfig> = {
  BTCUSD: {
    symbol: 'BTCUSD',
    source: 'binance',
    sourceSymbol: 'BTCUSDT',
    priceType: 'spot',
    note: 'Binance Spot BTCUSDT (Spot live & historical)',
    is24x7: true,
    flagLargeMovePct: null,
  },
  'OANDA:XAUUSD': {
    symbol: 'OANDA:XAUUSD',
    source: 'dukascopy',
    sourceSymbol: 'xauusd',
    priceType: 'mid',
    note: 'Dukascopy XAU/USD Spot Gold (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  XAGUSD: {
    symbol: 'XAGUSD',
    source: 'dukascopy',
    sourceSymbol: 'xagusd',
    priceType: 'mid',
    note: 'Dukascopy XAG/USD Spot Silver (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.08,
  },
  USOIL: {
    symbol: 'USOIL',
    source: 'dukascopy',
    sourceSymbol: 'lightcmdusd',
    priceType: 'mid',
    note: 'Dukascopy WTI Light Crude Oil / USD (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: null,
  },
  EURUSD: {
    symbol: 'EURUSD',
    source: 'dukascopy',
    sourceSymbol: 'eurusd',
    priceType: 'mid',
    note: 'Dukascopy EUR/USD Spot FX (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  USDJPY: {
    symbol: 'USDJPY',
    source: 'dukascopy',
    sourceSymbol: 'usdjpy',
    priceType: 'mid',
    note: 'Dukascopy USD/JPY Spot FX (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  NZDUSD: {
    symbol: 'NZDUSD',
    source: 'dukascopy',
    sourceSymbol: 'nzdusd',
    priceType: 'mid',
    note: 'Dukascopy NZD/USD Spot FX (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  USDCAD: {
    symbol: 'USDCAD',
    source: 'dukascopy',
    sourceSymbol: 'usdcad',
    priceType: 'mid',
    note: 'Dukascopy USD/CAD Spot FX (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  USDCHF: {
    symbol: 'USDCHF',
    source: 'dukascopy',
    sourceSymbol: 'usdchf',
    priceType: 'mid',
    note: 'Dukascopy USD/CHF Spot FX (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  EURGBP: {
    symbol: 'EURGBP',
    source: 'dukascopy',
    sourceSymbol: 'eurgbp',
    priceType: 'mid',
    note: 'Dukascopy EUR/GBP Spot FX (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  USTEC: {
    symbol: 'USTEC',
    source: 'dukascopy',
    sourceSymbol: 'usatechidxusd',
    priceType: 'mid',
    note: 'Dukascopy US Tech 100 Spot CFD (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: null,
  },
  US500: {
    symbol: 'US500',
    source: 'dukascopy',
    sourceSymbol: 'usa500idxusd',
    priceType: 'mid',
    note: 'Dukascopy US 500 (S&P 500) Spot CFD (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: null,
  },
  US30: {
    symbol: 'US30',
    source: 'dukascopy',
    sourceSymbol: 'usa30idxusd',
    priceType: 'mid',
    note: 'Dukascopy US 30 (Dow Jones) Spot CFD (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: null,
  },
  DE30: {
    symbol: 'DE30',
    source: 'dukascopy',
    sourceSymbol: 'deuidxeur',
    priceType: 'mid',
    note: 'Dukascopy Germany 40 (DAX 40) Spot CFD (Mid = (Bid+Ask)/2, EUR)',
    is24x7: false,
    flagLargeMovePct: null,
  },
  UK100: {
    symbol: 'UK100',
    source: 'dukascopy',
    sourceSymbol: 'gbridxgbp',
    priceType: 'mid',
    note: 'Dukascopy UK 100 (FTSE 100) Spot CFD (Mid = (Bid+Ask)/2, GBP)',
    is24x7: false,
    flagLargeMovePct: null,
  },
  SPY: {
    symbol: 'SPY',
    source: 'dukascopy',
    sourceSymbol: 'spyususd',
    priceType: 'mid',
    note: 'Dukascopy SPY US ETF (Mid = (Bid+Ask)/2, USD)',
    is24x7: false,
    flagLargeMovePct: null,
  },
  VOO: {
    symbol: 'VOO',
    source: 'yahoo',
    sourceSymbol: 'VOO',
    priceType: 'spot',
    note: 'Yahoo Finance NYSE ARCA VOO ETF (Real Exchange OHLCV)',
    is24x7: false,
    flagLargeMovePct: null,
  },
  DIA: {
    symbol: 'DIA',
    source: 'dukascopy',
    sourceSymbol: 'diaususd',
    priceType: 'mid',
    note: 'Dukascopy DIA US ETF (Mid = (Bid+Ask)/2, USD)',
    is24x7: false,
    flagLargeMovePct: null,
  },
  AGG: {
    symbol: 'AGG',
    source: 'yahoo',
    sourceSymbol: 'AGG',
    priceType: 'spot',
    note: 'Yahoo Finance NYSE ARCA AGG Bond ETF (Real Exchange OHLCV)',
    is24x7: false,
    flagLargeMovePct: null,
  },
  'SAXO:XAUUSD': {
    symbol: 'SAXO:XAUUSD',
    source: 'dukascopy',
    sourceSymbol: 'xauusd',
    priceType: 'mid',
    note: 'Saxo XAU/USD Live Scanner + Dukascopy Spot Gold History (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  'SAXO:XAGUSD': {
    symbol: 'SAXO:XAGUSD',
    source: 'dukascopy',
    sourceSymbol: 'xagusd',
    priceType: 'mid',
    note: 'Saxo XAG/USD Live Scanner + Dukascopy Spot Silver History (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.08,
  },
  'SAXO:USOIL': {
    symbol: 'SAXO:USOIL',
    source: 'dukascopy',
    sourceSymbol: 'lightcmdusd',
    priceType: 'mid',
    note: 'Saxo WTI Crude CFD + Dukascopy Light Crude Oil History (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: null,
  },
  'SAXO:EURUSD': {
    symbol: 'SAXO:EURUSD',
    source: 'dukascopy',
    sourceSymbol: 'eurusd',
    priceType: 'mid',
    note: 'Saxo EUR/USD Live Scanner + Dukascopy Spot FX History (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  'SAXO:GBPUSD': {
    symbol: 'SAXO:GBPUSD',
    source: 'dukascopy',
    sourceSymbol: 'gbpusd',
    priceType: 'mid',
    note: 'Saxo GBP/USD Live Scanner + Dukascopy Spot FX History (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  'SAXO:USDJPY': {
    symbol: 'SAXO:USDJPY',
    source: 'dukascopy',
    sourceSymbol: 'usdjpy',
    priceType: 'mid',
    note: 'Saxo USD/JPY Live Scanner + Dukascopy Spot FX History (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  'SAXO:AUDUSD': {
    symbol: 'SAXO:AUDUSD',
    source: 'dukascopy',
    sourceSymbol: 'audusd',
    priceType: 'mid',
    note: 'Saxo AUD/USD Live Scanner + Dukascopy Spot FX History (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  'SAXO:NZDUSD': {
    symbol: 'SAXO:NZDUSD',
    source: 'dukascopy',
    sourceSymbol: 'nzdusd',
    priceType: 'mid',
    note: 'Saxo NZD/USD Live Scanner + Dukascopy Spot FX History (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  'SAXO:USDCAD': {
    symbol: 'SAXO:USDCAD',
    source: 'dukascopy',
    sourceSymbol: 'usdcad',
    priceType: 'mid',
    note: 'Saxo USD/CAD Live Scanner + Dukascopy Spot FX History (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  'SAXO:USDCHF': {
    symbol: 'SAXO:USDCHF',
    source: 'dukascopy',
    sourceSymbol: 'usdchf',
    priceType: 'mid',
    note: 'Saxo USD/CHF Live Scanner + Dukascopy Spot FX History (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  'SAXO:EURGBP': {
    symbol: 'SAXO:EURGBP',
    source: 'dukascopy',
    sourceSymbol: 'eurgbp',
    priceType: 'mid',
    note: 'Saxo EUR/GBP Live Scanner + Dukascopy Spot FX History (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: 0.05,
  },
  'SAXO:US500': {
    symbol: 'SAXO:US500',
    source: 'dukascopy',
    sourceSymbol: 'usa500idxusd',
    priceType: 'mid',
    note: 'Saxo US 500 CFD + Dukascopy S&P 500 Spot CFD History (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: null,
  },
  'SAXO:US30': {
    symbol: 'SAXO:US30',
    source: 'dukascopy',
    sourceSymbol: 'usa30idxusd',
    priceType: 'mid',
    note: 'Saxo US 30 CFD + Dukascopy Dow Jones 30 Spot CFD History (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: null,
  },
  'SAXO:NAS100': {
    symbol: 'SAXO:NAS100',
    source: 'dukascopy',
    sourceSymbol: 'usatechidxusd',
    priceType: 'mid',
    note: 'Saxo Nasdaq 100 CFD + Dukascopy US Tech 100 Spot CFD History (Mid = (Bid+Ask)/2)',
    is24x7: false,
    flagLargeMovePct: null,
  },
  'SAXO:DE40': {
    symbol: 'SAXO:DE40',
    source: 'dukascopy',
    sourceSymbol: 'deuidxeur',
    priceType: 'mid',
    note: 'Saxo Germany 40 CFD + Dukascopy DAX 40 Spot CFD History (Mid = (Bid+Ask)/2, EUR)',
    is24x7: false,
    flagLargeMovePct: null,
  },
  'SAXO:UK100': {
    symbol: 'SAXO:UK100',
    source: 'dukascopy',
    sourceSymbol: 'gbridxgbp',
    priceType: 'mid',
    note: 'Saxo UK 100 CFD + Dukascopy FTSE 100 Spot CFD History (Mid = (Bid+Ask)/2, GBP)',
    is24x7: false,
    flagLargeMovePct: null,
  },
};

export const ALL_SYMBOLS: SymbolId[] = Object.keys(SYMBOL_SOURCES) as SymbolId[];

export interface RawBar1m {
  ts: number; // UTC seconds, integer bar open time
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface DatasetRow {
  symbol: SymbolId;
  source: 'binance' | 'dukascopy' | 'yahoo';
  source_symbol: string;
  price_type: 'spot' | 'mid' | 'bid';
  min_ts: number | null;
  max_ts: number | null;
  bar_count: number;
  synced_at: number;
}

export interface DataIssueRow {
  symbol: SymbolId;
  ts: number | null;
  kind: string;
  detail: string;
}

export interface ManifestEntry {
  symbol: SymbolId;
  source: 'binance' | 'dukascopy' | 'yahoo';
  sourceSymbol: string;
  priceType: 'spot' | 'mid' | 'bid';
  minTs: number | null;
  maxTs: number | null;
  minIso: string | null;
  maxIso: string | null;
  barCount: number;
  issueCounts: Record<string, number>;
  totalIssues: number;
  syncedAt: number;
  syncedAtIso: string;
}

export interface DataManifest {
  generatedAt: string;
  dbSchemaVersion: number;
  symbols: ManifestEntry[];
}

export function ensureDataDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(RAW_DATA_DIR, { recursive: true });
}

export function openMarketDb(options?: { readonly?: boolean; dbPath?: string }): Database.Database {
  const dbPath = options?.dbPath ?? MARKET_DB_PATH;
  const readonly = options?.readonly ?? false;

  if (!readonly) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath, {
    readonly,
    fileMustExist: readonly,
  });

  if (!readonly) {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('temp_store = MEMORY');
    db.pragma('cache_size = -64000'); // 64 MB page cache
    initSchema(db);
  } else {
    db.pragma('query_only = ON');
    db.pragma('cache_size = -32000');
  }

  return db;
}

export function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS candles_1m (
      symbol TEXT NOT NULL,
      ts     INTEGER NOT NULL,
      o REAL NOT NULL,
      h REAL NOT NULL,
      l REAL NOT NULL,
      c REAL NOT NULL,
      v REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (symbol, ts)
    ) WITHOUT ROWID;

    CREATE TABLE IF NOT EXISTS datasets (
      symbol TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      source_symbol TEXT NOT NULL,
      price_type TEXT NOT NULL,
      min_ts INTEGER,
      max_ts INTEGER,
      bar_count INTEGER,
      synced_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS data_issues (
      symbol TEXT NOT NULL,
      ts INTEGER,
      kind TEXT NOT NULL,
      detail TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_data_issues_symbol_kind ON data_issues(symbol, kind);
  `);
}

export function validateBar(bar: RawBar1m): string | null {
  if (!Number.isInteger(bar.ts) || bar.ts <= 0) {
    return `Non-integer or invalid ts: ${bar.ts}`;
  }
  // Guard against un-normalized millisecond or microsecond timestamps (> year 2100)
  if (bar.ts > 4_102_444_800) {
    return `Timestamp exceeds year 2100 (un-normalized ms/us?): ${bar.ts}`;
  }
  if (
    !Number.isFinite(bar.o) ||
    !Number.isFinite(bar.h) ||
    !Number.isFinite(bar.l) ||
    !Number.isFinite(bar.c) ||
    !Number.isFinite(bar.v)
  ) {
    return `Non-finite OHLCV values`;
  }
  if (bar.o <= 0 || bar.h <= 0 || bar.l <= 0 || bar.c <= 0) {
    return `Non-positive OHLC values: o=${bar.o}, h=${bar.h}, l=${bar.l}, c=${bar.c}`;
  }
  if (bar.h < Math.max(bar.o, bar.c, bar.l)) {
    return `High ${bar.h} < max(o=${bar.o}, c=${bar.c}, l=${bar.l})`;
  }
  if (bar.l > Math.min(bar.o, bar.c, bar.h)) {
    return `Low ${bar.l} > min(o=${bar.o}, c=${bar.c}, h=${bar.h})`;
  }
  if (bar.v < 0) {
    return `Negative volume: ${bar.v}`;
  }
  return null;
}

const INSERT_CHUNK_SIZE = 50_000;

export function insertBarsBatch(
  db: Database.Database,
  symbol: SymbolId,
  bars: RawBar1m[]
): { inserted: number; skippedDuplicates: number; rejected: number } {
  const insertCandle = db.prepare(
    `INSERT OR IGNORE INTO candles_1m (symbol, ts, o, h, l, c, v) VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const insertIssue = db.prepare(
    `INSERT INTO data_issues (symbol, ts, kind, detail) VALUES (?, ?, ?, ?)`
  );

  let inserted = 0;
  let skippedDuplicates = 0;
  let rejected = 0;

  const insertTx = db.transaction((slice: RawBar1m[]) => {
    for (let i = 0; i < slice.length; i++) {
      const b = slice[i];
      const err = validateBar(b);
      if (err) {
        rejected++;
        insertIssue.run(symbol, Number.isInteger(b.ts) ? b.ts : null, 'invalid_ohlc', err);
        continue;
      }
      const info = insertCandle.run(symbol, b.ts, b.o, b.h, b.l, b.c, b.v);
      if (info.changes > 0) inserted++;
      else skippedDuplicates++;
    }
  });

  for (let offset = 0; offset < bars.length; offset += INSERT_CHUNK_SIZE) {
    const slice = bars.slice(offset, offset + INSERT_CHUNK_SIZE);
    insertTx(slice);
  }

  return { inserted, skippedDuplicates, rejected };
}

/**
 * Checks whether a gap between `prevTs` and `currTs` is an expected market closure
 * (weekends or standard daily rollover / holiday closures for non-24/7 instruments).
 */
function isExpectedClosure(config: SymbolSourceConfig, prevTs: number, currTs: number): boolean {
  if (config.is24x7) return false;
  const gapSec = currTs - prevTs;
  const prevDate = new Date(prevTs * 1000);
  const currDate = new Date(currTs * 1000);
  const prevDow = prevDate.getUTCDay(); // 0=Sun..6=Sat
  const currDow = currDate.getUTCDay();
  const prevHour = prevDate.getUTCHours();
  const currHour = currDate.getUTCHours();

  // Weekend closure: Friday evening through Sunday evening / Monday morning
  if (prevDow === 5 && (currDow === 0 || currDow === 1) && gapSec <= 76 * 3600) {
    return true;
  }
  if (prevDow === 6 || currDow === 6) return true;

  // Daily rollover / index overnight closure (e.g. 21:00–23:05 UTC for FX/Gold, or overnight index close up to 16h)
  if (prevHour >= 20 || currHour <= 8) {
    if (gapSec <= 16 * 3600) return true;
  }

  // Known full-day market holidays (e.g., Christmas, New Year, Good Friday, US/EU holidays: >= 18h closure)
  if (gapSec >= 18 * 3600 && gapSec <= 100 * 3600) {
    return true;
  }

  return false;
}

/**
 * Recomputes gap & large-move diagnostics in `data_issues` and updates `datasets` metadata for a symbol.
 */
export function finalizeSymbolMetadataAndDiagnostics(
  db: Database.Database,
  symbol: SymbolId
): DatasetRow {
  const config = SYMBOL_SOURCES[symbol];

  // Clear previous computed gap / large_move diagnostics (keep invalid_ohlc from ingest)
  db.prepare(`DELETE FROM data_issues WHERE symbol = ? AND kind IN ('gap', 'large_move')`).run(symbol);

  const insertIssue = db.prepare(
    `INSERT INTO data_issues (symbol, ts, kind, detail) VALUES (?, ?, ?, ?)`
  );

  const scanStmt = db.prepare(
    `SELECT ts, o, h, l, c FROM candles_1m WHERE symbol = ? ORDER BY ts ASC`
  );

  const issuesToInsert: Array<{ ts: number; kind: string; detail: string }> = [];
  let prevTs: number | null = null;
  let minTs: number | null = null;
  let maxTs: number | null = null;
  let count = 0;

  for (const row of scanStmt.iterate(symbol) as Iterable<{
    ts: number;
    o: number;
    h: number;
    l: number;
    c: number;
  }>) {
    if (minTs === null) minTs = row.ts;
    maxTs = row.ts;
    count++;

    if (prevTs !== null) {
      const gapSec = row.ts - prevTs;
      if (gapSec > 300 && !isExpectedClosure(config, prevTs, row.ts)) {
        const gapMins = Math.round(gapSec / 60);
        issuesToInsert.push({
          ts: prevTs,
          kind: 'gap',
          detail: `Gap of ${gapMins}m (${new Date(prevTs * 1000).toISOString()} -> ${new Date(
            row.ts * 1000
          ).toISOString()})`,
        });
      }
    }

    if (config.flagLargeMovePct != null && row.o > 0 && row.l > 0) {
      const bodyPct = Math.abs(row.c - row.o) / row.o;
      const rangePct = (row.h - row.l) / row.l;
      const maxPct = Math.max(bodyPct, rangePct);
      if (maxPct > config.flagLargeMovePct) {
        issuesToInsert.push({
          ts: row.ts,
          kind: 'large_move',
          detail: `Single-bar move ${(maxPct * 100).toFixed(2)}% (o=${row.o}, h=${row.h}, l=${row.l}, c=${row.c})`,
        });
      }
    }

    prevTs = row.ts;
  }

  const writeIssuesTx = db.transaction((items: typeof issuesToInsert) => {
    for (const item of items) {
      insertIssue.run(symbol, item.ts, item.kind, item.detail);
    }
  });
  if (issuesToInsert.length > 0) {
    writeIssuesTx(issuesToInsert);
  }

  const syncedAt = Math.floor(Date.now() / 1000);
  db.prepare(
    `INSERT INTO datasets (symbol, source, source_symbol, price_type, min_ts, max_ts, bar_count, synced_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(symbol) DO UPDATE SET
       source = excluded.source,
       source_symbol = excluded.source_symbol,
       price_type = excluded.price_type,
       min_ts = excluded.min_ts,
       max_ts = excluded.max_ts,
       bar_count = excluded.bar_count,
       synced_at = excluded.synced_at`
  ).run(symbol, config.source, config.sourceSymbol, config.priceType, minTs, maxTs, count, syncedAt);

  return {
    symbol,
    source: config.source,
    source_symbol: config.sourceSymbol,
    price_type: config.priceType,
    min_ts: minTs,
    max_ts: maxTs,
    bar_count: count,
    synced_at: syncedAt,
  };
}

export function writeManifest(db: Database.Database): DataManifest {
  const dsRows = db
    .prepare(
      `SELECT symbol, source, source_symbol, price_type, min_ts, max_ts, bar_count, synced_at
       FROM datasets ORDER BY symbol ASC`
    )
    .all() as DatasetRow[];

  const issueStmt = db.prepare(
    `SELECT kind, COUNT(*) AS cnt FROM data_issues WHERE symbol = ? GROUP BY kind`
  );

  const symbols: ManifestEntry[] = dsRows.map((row) => {
    const counts = issueStmt.all(row.symbol) as Array<{ kind: string; cnt: number }>;
    const issueCounts: Record<string, number> = {};
    let totalIssues = 0;
    for (const c of counts) {
      issueCounts[c.kind] = c.cnt;
      totalIssues += c.cnt;
    }
    return {
      symbol: row.symbol,
      source: row.source,
      sourceSymbol: row.source_symbol,
      priceType: row.price_type,
      minTs: row.min_ts,
      maxTs: row.max_ts,
      minIso: row.min_ts != null ? new Date(row.min_ts * 1000).toISOString() : null,
      maxIso: row.max_ts != null ? new Date(row.max_ts * 1000).toISOString() : null,
      barCount: row.bar_count ?? 0,
      issueCounts,
      totalIssues,
      syncedAt: row.synced_at,
      syncedAtIso: new Date(row.synced_at * 1000).toISOString(),
    };
  });

  const manifest: DataManifest = {
    generatedAt: new Date().toISOString(),
    dbSchemaVersion: 1,
    symbols,
  };

  ensureDataDirs();
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return manifest;
}
