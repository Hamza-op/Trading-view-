import type { Express, Request, Response } from 'express';
import type Database from 'better-sqlite3';
import fs from 'fs';
import {
  ALL_SYMBOLS,
  type DatasetRow,
  MARKET_DB_PATH,
  SYMBOL_SOURCES,
  openMarketDb,
} from '../scripts/data/db.ts';
import { runMarketDataSync } from '../scripts/data/sync.ts';
import { runDatabaseVerification } from '../scripts/data/verify.ts';
import type { SyncProgressEvent } from '../scripts/data/sources/binance.ts';
import type { SymbolId, Timeframe } from '../src/data/types.ts';
import {
  LiveMarketFeedManager,
  aggregateLiveBars,
  fetchLiveCandlesForSymbol,
  mergeCandlesByTime,
} from './liveMarketFeed.ts';
import {
  aggregateCandlesByTimeframe,
  getBucketSessionRange,
  getUtcBucketStart as getSessionBucketStart,
  usesNySessionRollover,
} from '../src/data/replayHelpers.ts';

export const VALID_TIMEFRAMES: Timeframe[] = [
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1H',
  '4H',
  '1D',
  '1W',
  '1M',
];

export const TF_SECONDS: Record<Timeframe, number> = {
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

const MAX_CHART_CANDLES = 5000;
const MAX_EXEC_BARS = 20000;

export interface ApiCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ApiDatasetInfo {
  symbol: SymbolId;
  source: 'binance' | 'dukascopy' | 'yahoo';
  sourceSymbol: string;
  priceType: 'spot' | 'mid' | 'bid';
  note: string;
  minTs: number | null;
  maxTs: number | null;
  barCount: number;
  issueCount: number;
  issueCounts: Record<string, number>;
  syncedAt: number | null;
  isReal: true;
}

/**
 * Computes the UTC bucket start (in seconds) for a timestamp and timeframe.
 * - Sub-weekly: floor(ts / tfSec) * tfSec
 * - 1W: Monday 00:00:00 UTC (1970-01-05T00:00:00Z = 345600)
 * - 1M: 1st of the UTC month at 00:00:00 UTC
 */
export function getUtcBucketStart(ts: number, tf: Timeframe, symbol?: SymbolId): number {
  return getSessionBucketStart(ts, tf, symbol);
}

function getSqlBucketExpression(tf: Timeframe): string {
  switch (tf) {
    case '1m':
      return 'ts';
    case '3m':
      return '(ts / 180) * 180';
    case '5m':
      return '(ts / 300) * 300';
    case '15m':
      return '(ts / 900) * 900';
    case '30m':
      return '(ts / 1800) * 1800';
    case '1H':
      return '(ts / 3600) * 3600';
    case '4H':
      return '(ts / 14400) * 14400';
    case '1D':
      return '(ts / 86400) * 86400';
    case '1W':
      // 1970-01-05T00:00:00Z (Monday) = 345600
      return '((ts - 345600) / 604800) * 604800 + 345600';
    case '1M':
      return "CAST(strftime('%s', strftime('%Y-%m-01', ts, 'unixepoch')) AS INTEGER)";
  }
}

const stmtCache = new WeakMap<Database.Database, Map<string, Database.Statement>>();

function getStmt(db: Database.Database, sql: string): Database.Statement {
  let map = stmtCache.get(db);
  if (!map) {
    map = new Map();
    stmtCache.set(db, map);
  }
  let stmt = map.get(sql);
  if (!stmt) {
    stmt = db.prepare(sql);
    map.set(sql, stmt);
  }
  return stmt;
}

const HOURLY_BARS_SQL = `
  WITH agg AS (
    SELECT
      (ts / 3600) * 3600 AS bucket,
      MIN(ts) AS first_ts,
      MAX(ts) AS last_ts,
      MAX(h) AS high,
      MIN(l) AS low,
      SUM(v) AS volume
    FROM candles_1m
    WHERE symbol = ? AND ts >= ? AND ts <= ?
    GROUP BY bucket
    ORDER BY bucket ASC
  )
  SELECT
    agg.bucket AS time,
    c_open.o AS open,
    agg.high AS high,
    agg.low AS low,
    c_close.c AS close,
    agg.volume AS volume
  FROM agg
  JOIN candles_1m c_open ON c_open.symbol = ? AND c_open.ts = agg.first_ts
  JOIN candles_1m c_close ON c_close.symbol = ? AND c_close.ts = agg.last_ts
  ORDER BY agg.bucket ASC
`;

function queryHourlyBarsFromDb(
  db: Database.Database,
  symbol: SymbolId,
  fromTs: number,
  toTs: number
): ApiCandle[] {
  return getStmt(db, HOURLY_BARS_SQL).all(symbol, fromTs, toTs, symbol, symbol) as ApiCandle[];
}

/**
 * Aggregates candles directly inside SQLite from raw 1m rows with strict no-look-ahead (`ts <= toTs`).
 * Exported so unit tests can verify SQL aggregation parity against JS aggregation.
 */
export function queryAggregatedRange(
  db: Database.Database,
  symbol: SymbolId,
  tf: Timeframe,
  fromTs: number,
  toTs: number,
  limit = MAX_CHART_CANDLES
): ApiCandle[] {
  const safeLimit = Math.min(MAX_CHART_CANDLES, Math.max(1, Math.floor(limit)));
  if (toTs < fromTs) return [];

  if (tf === '1m') {
    return getStmt(
      db,
      `SELECT ts AS time, o AS open, h AS high, l AS low, c AS close, v AS volume
       FROM candles_1m
       WHERE symbol = ? AND ts >= ? AND ts <= ?
       ORDER BY ts ASC
       LIMIT ?`
    ).all(symbol, fromTs, toTs, safeLimit) as ApiCandle[];
  }

  if (
    usesNySessionRollover(symbol) &&
    (tf === '4H' || tf === '1D' || tf === '1W' || tf === '1M')
  ) {
    const bucketAlignedFrom = getSessionBucketStart(fromTs, tf, symbol);
    const sessionFrom = getBucketSessionRange(bucketAlignedFrom, tf, symbol).startTs;
    const hourlyRows = queryHourlyBarsFromDb(db, symbol, sessionFrom, toTs);
    const agg = aggregateCandlesByTimeframe(hourlyRows, tf, symbol);
    return agg.length > safeLimit ? agg.slice(0, safeLimit) : agg;
  }

  const bucketExpr = getSqlBucketExpression(tf);
  const bucketAlignedFrom = getUtcBucketStart(fromTs, tf, symbol);

  const sql = `
    WITH agg AS (
      SELECT
        ${bucketExpr} AS bucket,
        MIN(ts) AS first_ts,
        MAX(ts) AS last_ts,
        MAX(h) AS high,
        MIN(l) AS low,
        SUM(v) AS volume
      FROM candles_1m
      WHERE symbol = ? AND ts >= ? AND ts <= ?
      GROUP BY bucket
      ORDER BY bucket ASC
      LIMIT ?
    )
    SELECT
      agg.bucket AS time,
      c_open.o AS open,
      agg.high AS high,
      agg.low AS low,
      c_close.c AS close,
      agg.volume AS volume
    FROM agg
    JOIN candles_1m c_open ON c_open.symbol = ? AND c_open.ts = agg.first_ts
    JOIN candles_1m c_close ON c_close.symbol = ? AND c_close.ts = agg.last_ts
    ORDER BY agg.bucket ASC
  `;

  return getStmt(db, sql).all(
    symbol,
    bucketAlignedFrom,
    toTs,
    safeLimit,
    symbol,
    symbol
  ) as ApiCandle[];
}

/**
 * Queries the last `limit` candles for `(symbol, tf)` ending at `asOf` (no look-ahead: `ts <= asOf`).
 */
export function queryLatestCandlesAsOf(
  db: Database.Database,
  symbol: SymbolId,
  tf: Timeframe,
  asOf: number,
  limit: number,
  minTs: number | null
): ApiCandle[] {
  const safeLimit = Math.min(MAX_CHART_CANDLES, Math.max(1, Math.floor(limit)));

  if (tf === '1m') {
    const rows = getStmt(
      db,
      `SELECT ts AS time, o AS open, h AS high, l AS low, c AS close, v AS volume
       FROM candles_1m
       WHERE symbol = ? AND ts <= ?
       ORDER BY ts DESC
       LIMIT ?`
    ).all(symbol, asOf, safeLimit) as ApiCandle[];
    rows.reverse();
    return rows;
  }

  if (
    usesNySessionRollover(symbol) &&
    (tf === '4H' || tf === '1D' || tf === '1W' || tf === '1M')
  ) {
    const cfg = SYMBOL_SOURCES[symbol];
    const tfSec = TF_SECONDS[tf];
    const calendarFactor = cfg.is24x7 ? 1.1 : 1.85;
    const estSpan = Math.ceil((safeLimit + 8) * tfSec * calendarFactor);
    const effectiveMin = minTs ?? 0;
    const estBucket = getSessionBucketStart(Math.max(0, asOf - estSpan), tf, symbol);
    const scanFrom = Math.max(effectiveMin, getBucketSessionRange(estBucket, tf, symbol).startTs);

    const runNyQuery = (fromBound: number): ApiCandle[] => {
      const hourlyRows = queryHourlyBarsFromDb(db, symbol, fromBound, asOf);
      const agg = aggregateCandlesByTimeframe(hourlyRows, tf, symbol);
      return agg.length > safeLimit ? agg.slice(agg.length - safeLimit) : agg;
    };

    let rows = runNyQuery(scanFrom);
    if (rows.length < safeLimit && scanFrom > effectiveMin) {
      rows = runNyQuery(effectiveMin);
    }
    return rows;
  }

  const bucketExpr = getSqlBucketExpression(tf);
  const cfg = SYMBOL_SOURCES[symbol];
  const tfSec = TF_SECONDS[tf];

  // Estimate a tight lower bound so we don't scan all 1.5M rows for small intraday windows.
  const calendarFactor = cfg.is24x7 ? 1.1 : 1.85;
  const estSpan = Math.ceil((safeLimit + 8) * tfSec * calendarFactor);
  const effectiveMin = minTs ?? 0;
  let scanFrom = Math.max(effectiveMin, getUtcBucketStart(Math.max(0, asOf - estSpan), tf, symbol));

  const sql = `
    WITH agg AS (
      SELECT
        ${bucketExpr} AS bucket,
        MIN(ts) AS first_ts,
        MAX(ts) AS last_ts,
        MAX(h) AS high,
        MIN(l) AS low,
        SUM(v) AS volume
      FROM candles_1m
      WHERE symbol = ? AND ts >= ? AND ts <= ?
      GROUP BY bucket
      ORDER BY bucket DESC
      LIMIT ?
    )
    SELECT
      agg.bucket AS time,
      c_open.o AS open,
      agg.high AS high,
      agg.low AS low,
      c_close.c AS close,
      agg.volume AS volume
    FROM agg
    JOIN candles_1m c_open ON c_open.symbol = ? AND c_open.ts = agg.first_ts
    JOIN candles_1m c_close ON c_close.symbol = ? AND c_close.ts = agg.last_ts
    ORDER BY agg.bucket ASC
  `;
  const stmt = getStmt(db, sql);

  let rows = stmt.all(symbol, scanFrom, asOf, safeLimit, symbol, symbol) as ApiCandle[];

  // If market holidays/closures reduced bucket count below limit and earlier data exists, widen once to min_ts
  if (rows.length < safeLimit && scanFrom > effectiveMin) {
    rows = stmt.all(symbol, effectiveMin, asOf, safeLimit, symbol, symbol) as ApiCandle[];
  }

  return rows;
}

class ReadOnlyMarketDbManager {
  private db: Database.Database | null = null;
  private lastIno = 0;
  private lastMtimeMs = 0;
  private lastStatCheckAt = 0;
  private dbPath: string;

  constructor(dbPath = MARKET_DB_PATH) {
    this.dbPath = dbPath;
  }

  getDb(): Database.Database | null {
    const now = Date.now();
    // Avoid 4 synchronous filesystem stat syscalls on every candle request
    if (this.db && now - this.lastStatCheckAt < 1000) {
      return this.db;
    }
    this.lastStatCheckAt = now;

    if (!fs.existsSync(this.dbPath)) {
      this.close();
      return null;
    }

    try {
      const stat = fs.statSync(this.dbPath);
      const walPath = `${this.dbPath}-wal`;
      let walMtime = 0;
      try {
        walMtime = fs.statSync(walPath).mtimeMs;
      } catch {
        walMtime = 0;
      }
      const effectiveMtime = Math.max(stat.mtimeMs, walMtime);

      if (this.db && this.lastIno === stat.ino && this.lastMtimeMs === effectiveMtime) {
        return this.db;
      }

      if (this.db && this.lastIno !== stat.ino) {
        this.close();
      }

      if (!this.db) {
        this.db = openMarketDb({ readonly: true, dbPath: this.dbPath });
      }
      this.lastIno = stat.ino;
      this.lastMtimeMs = effectiveMtime;
      return this.db;
    } catch {
      this.close();
      return null;
    }
  }

  forceRefresh(): void {
    this.close();
  }

  close(): void {
    this.lastStatCheckAt = 0;
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // Ignore close errors
      }
      this.db = null;
      this.lastIno = 0;
      this.lastMtimeMs = 0;
    }
  }
}

function parseSymbolParam(raw: unknown): SymbolId | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim() as SymbolId;
  return SYMBOL_SOURCES[trimmed] ? trimmed : null;
}

function parseTimeframeParam(raw: unknown): Timeframe | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim() as Timeframe;
  return VALID_TIMEFRAMES.includes(trimmed) ? trimmed : null;
}

function parseOptionalIntParam(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return NaN;
  return Math.floor(n);
}

interface ActiveSyncState {
  running: boolean;
  startedAt: number | null;
  abortController: AbortController | null;
  events: SyncProgressEvent[];
  subscribers: Set<Response>;
  lastError: string | null;
}

const MAX_HISTORICAL_API_CACHE = 120;

export function registerMarketApi(app: Express, dbPath = MARKET_DB_PATH): { close: () => void } {
  const dbManager = new ReadOnlyMarketDbManager(dbPath);
  const liveFeed = new LiveMarketFeedManager(dbPath, () => dbManager.forceRefresh());
  liveFeed.registerRoutes(app);

  const historicalQueryCache = new Map<string, ApiCandle[]>();
  const syncHeartbeats = new Set<ReturnType<typeof setInterval>>();

  function cacheGet(key: string): ApiCandle[] | undefined {
    const val = historicalQueryCache.get(key);
    if (val !== undefined) {
      historicalQueryCache.delete(key);
      historicalQueryCache.set(key, val);
    }
    return val;
  }

  function cacheSet(key: string, val: ApiCandle[]): void {
    if (historicalQueryCache.has(key)) historicalQueryCache.delete(key);
    while (historicalQueryCache.size >= MAX_HISTORICAL_API_CACHE) {
      const oldest = historicalQueryCache.keys().next().value;
      if (oldest === undefined) break;
      historicalQueryCache.delete(oldest);
    }
    historicalQueryCache.set(key, val);
  }

  function checkEtagNotModified(req: Request, res: Response, etag: string): boolean {
    res.setHeader('ETag', etag);
    const inm = req.headers['if-none-match'];
    if (typeof inm === 'string' && inm === etag) {
      res.status(304).end();
      return true;
    }
    return false;
  }

  const syncState: ActiveSyncState = {
    running: false,
    startedAt: null,
    abortController: null,
    events: [],
    subscribers: new Set<Response>(),
    lastError: null,
  };

  function broadcastSse(eventName: string, payload: unknown): void {
    const line = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of syncState.subscribers) {
      if (res.writableEnded || res.destroyed) {
        syncState.subscribers.delete(res);
        continue;
      }
      try {
        res.write(line);
      } catch {
        syncState.subscribers.delete(res);
      }
    }
  }

  function getDatasetRow(db: Database.Database, symbol: SymbolId): DatasetRow | undefined {
    return getStmt(
      db,
      `SELECT symbol, source, source_symbol, price_type, min_ts, max_ts, bar_count, synced_at
       FROM datasets WHERE symbol = ?`
    ).get(symbol) as DatasetRow | undefined;
  }

  function requireDb(res: Response): Database.Database | null {
    const db = dbManager.getDb();
    if (!db) {
      res.status(503).json({
        error: 'Market database not found. Run `npm run data:sync` to download historical data.',
        code: 'DB_NOT_FOUND',
      });
      return null;
    }
    return db;
  }

  // 1. GET /api/datasets — returns SQLite archive datasets + automatic live-feed coverage for all symbols
  app.get('/api/datasets', (_req: Request, res: Response) => {
    const db = dbManager.getDb();
    const nowSec = Math.floor(Date.now() / 1000);
    const catalog = ALL_SYMBOLS.map((sym) => {
      const cfg = SYMBOL_SOURCES[sym];
      return {
        symbol: cfg.symbol,
        source: cfg.source,
        sourceSymbol: cfg.sourceSymbol,
        priceType: cfg.priceType,
        note: cfg.note,
      };
    });

    const syncedBySymbol = new Map<SymbolId, ApiDatasetInfo>();
    if (db) {
      try {
        const dsRows = getStmt(
          db,
          `SELECT symbol, source, source_symbol, price_type, min_ts, max_ts, bar_count, synced_at
           FROM datasets ORDER BY symbol ASC`
        ).all() as DatasetRow[];

        // Single batched GROUP BY replaces N+1 per-symbol issue queries
        const issueRowsAll = getStmt(
          db,
          `SELECT symbol, kind, COUNT(*) AS cnt FROM data_issues GROUP BY symbol, kind`
        ).all() as Array<{ symbol: SymbolId; kind: string; cnt: number }>;

        const issuesBySymbol = new Map<SymbolId, { counts: Record<string, number>; total: number }>();
        for (const item of issueRowsAll) {
          let entry = issuesBySymbol.get(item.symbol);
          if (!entry) {
            entry = { counts: {}, total: 0 };
            issuesBySymbol.set(item.symbol, entry);
          }
          entry.counts[item.kind] = item.cnt;
          entry.total += item.cnt;
        }

        for (const row of dsRows) {
          const cfg = SYMBOL_SOURCES[row.symbol];
          const issueEntry = issuesBySymbol.get(row.symbol);
          const liveTick = liveFeed.getLatestTick(row.symbol);
          const effectiveMaxTs =
            row.max_ts != null
              ? Math.max(row.max_ts, liveTick?.candle.time ?? row.max_ts, nowSec)
              : nowSec;
          syncedBySymbol.set(row.symbol, {
            symbol: row.symbol,
            source: row.source,
            sourceSymbol: row.source_symbol,
            priceType: row.price_type,
            note: cfg?.note ?? '',
            minTs: row.min_ts,
            maxTs: effectiveMaxTs,
            barCount: row.bar_count ?? 0,
            issueCount: issueEntry?.total ?? 0,
            issueCounts: issueEntry?.counts ?? {},
            syncedAt: row.synced_at,
            isReal: true,
          });
        }
      } catch {
        // Fall through to live-feed entries
      }
    }

    // Ensure every supported symbol is immediately available via live market API (zero manual sync needed)
    const datasets: ApiDatasetInfo[] = ALL_SYMBOLS.map((sym) => {
      const existing = syncedBySymbol.get(sym);
      if (existing && existing.barCount > 0) return existing;
      const cfg = SYMBOL_SOURCES[sym];
      const liveTick = liveFeed.getLatestTick(sym);
      const maxTs = Math.max(nowSec, liveTick?.candle.time ?? nowSec);
      // Live REST history provides 3y+ intraday/daily automatically via Binance Spot & Dukascopy MID
      const minTs = maxTs - 3 * 365 * 86400;
      return {
        symbol: cfg.symbol,
        source: cfg.source,
        sourceSymbol: cfg.sourceSymbol,
        priceType: cfg.priceType,
        note: `${cfg.note} · Live Auto-Feed`,
        minTs,
        maxTs,
        barCount: 1000,
        issueCount: 0,
        issueCounts: {},
        syncedAt: nowSec,
        isReal: true,
      };
    });

    let dbBytes = 0;
    if (db) {
      try {
        dbBytes = fs.statSync(dbPath).size;
      } catch {
        dbBytes = 0;
      }
    }
    const latestQuotes: Partial<Record<SymbolId, { price: number; prevClose: number; time: number }>> = {};
    for (const tick of liveFeed.getAllLatestTicks()) {
      latestQuotes[tick.symbol] = {
        price: tick.price,
        prevClose: tick.prevClose,
        time: tick.candle.time,
      };
    }
    res.json({
      dbExists: Boolean(db),
      dbBytes,
      datasets,
      catalog,
      syncRunning: syncState.running,
      latestQuotes,
    });
  });

  // 1b. GET /api/datasets/:symbol/issues
  app.get('/api/datasets/:symbol/issues', (req: Request, res: Response) => {
    const symbol = parseSymbolParam(req.params.symbol);
    if (!symbol) {
      res.status(400).json({ error: `Unsupported symbol: ${String(req.params.symbol)}` });
      return;
    }

    const db = requireDb(res);
    if (!db) return;

    const limitParam = parseOptionalIntParam(req.query.limit);
    const limit = Number.isFinite(limitParam) && limitParam != null
      ? Math.min(500, Math.max(1, limitParam))
      : 200;

    try {
      const total = (
        getStmt(db, `SELECT COUNT(*) AS cnt FROM data_issues WHERE symbol = ?`).get(symbol) as {
          cnt: number;
        }
      ).cnt;
      const issues = getStmt(
        db,
        `SELECT ts, kind, detail FROM data_issues WHERE symbol = ? ORDER BY ts DESC LIMIT ?`
      ).all(symbol, limit) as Array<{ ts: number | null; kind: string; detail: string }>;

      res.json({ symbol, total, issues });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read issues' });
    }
  });

  // 2. GET /api/candles?symbol=&tf=&asOf=&limit=
  app.get('/api/candles', async (req: Request, res: Response) => {
    const symbol = parseSymbolParam(req.query.symbol);
    if (!symbol) {
      res.status(400).json({ error: `Invalid or missing symbol. Valid: ${ALL_SYMBOLS.join(', ')}` });
      return;
    }
    const tf = parseTimeframeParam(req.query.tf ?? '15m');
    if (!tf) {
      res.status(400).json({ error: `Invalid tf. Valid: ${VALID_TIMEFRAMES.join(', ')}` });
      return;
    }

    const asOfParam = parseOptionalIntParam(req.query.asOf);
    if (Number.isNaN(asOfParam)) {
      res.status(400).json({ error: 'Invalid asOf timestamp' });
      return;
    }
    const limitParam = parseOptionalIntParam(req.query.limit);
    if (Number.isNaN(limitParam)) {
      res.status(400).json({ error: 'Invalid limit parameter' });
      return;
    }
    const limit = Math.min(MAX_CHART_CANDLES, Math.max(1, limitParam ?? 500));
    const cfg = SYMBOL_SOURCES[symbol];
    const nowSec = Math.floor(Date.now() / 1000);
    const db = dbManager.getDb();

    try {
      const ds = db ? getDatasetRow(db, symbol) : undefined;
      const hasSqlite = Boolean(db && ds && ds.bar_count > 0 && ds.max_ts != null && ds.min_ts != null);
      const isHistoricalReplay = asOfParam != null;

      let candles: ApiCandle[] = [];
      let minTs = ds?.min_ts ?? nowSec - 365 * 86400;
      let maxTs = ds?.max_ts ?? nowSec;
      const syncedAt = ds?.synced_at ?? nowSec;

      if (hasSqlite && db && ds && ds.max_ts != null && ds.min_ts != null) {
        if (isHistoricalReplay && asOfParam <= ds.max_ts) {
          const isImmutable = asOfParam < ds.max_ts;
          if (isImmutable) {
            res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
            const etag = `"w:${symbol}:${tf}:${asOfParam}:${limit}:${syncedAt}"`;
            if (checkEtagNotModified(req, res, etag)) return;
          }
          // Strict historical replay window from SQLite (zero look-ahead) with LRU cache
          const qKey = `w:${symbol}:${tf}:${asOfParam}:${limit}:${syncedAt}`;
          const cached = cacheGet(qKey);
          if (cached) {
            candles = cached;
          } else {
            candles = queryLatestCandlesAsOf(db, symbol, tf, asOfParam, limit, ds.min_ts);
            if (isImmutable && candles.length > 0) {
              cacheSet(qKey, candles);
            }
          }
        } else {
          // Live chart OR replay past SQLite tail: query SQLite + automatically merge contiguous live bars up to NOW
          const baseKey = `w:${symbol}:${tf}:${ds.max_ts}:${limit}:${syncedAt}`;
          let baseCandles = cacheGet(baseKey);
          if (!baseCandles) {
            baseCandles = queryLatestCandlesAsOf(db, symbol, tf, ds.max_ts, limit, ds.min_ts);
            if (baseCandles.length > 0) cacheSet(baseKey, baseCandles);
          }
          const tfSec = TF_SECONDS[tf];
          const fetchStartedAt = Date.now();
          const liveTail = isHistoricalReplay
            ? await fetchLiveCandlesForSymbol(symbol, tf, Math.min(1000, limit), {
                afterTs: Math.max(0, ds.max_ts - tfSec * 2),
                asOf: asOfParam,
              })
            : await fetchLiveCandlesForSymbol(symbol, tf, Math.min(1000, limit));
          let merged = mergeCandlesByTime(baseCandles, liveTail);
          if (!isHistoricalReplay) {
            const latestTick = liveFeed.getLatestTick(symbol);
            if (latestTick && latestTick.source !== 'swissquote') {
              const directTf = latestTick.tfCandles?.[tf];
              const incomingList = directTf ? [directTf] : aggregateLiveBars([latestTick.candle], tf, symbol);
              if (incomingList.length > 0) {
                const last = merged[merged.length - 1];
                const incoming = incomingList[0];
                if (last && last.time === incoming.time && latestTick.updatedAt >= fetchStartedAt) {
                  merged = [
                    ...merged.slice(0, -1),
                    directTf
                      ? { ...incoming, volume: incoming.volume > 0 ? incoming.volume : last.volume }
                      : {
                          time: last.time,
                          open: last.open,
                          high: Math.max(last.high, incoming.high),
                          low: Math.min(last.low, incoming.low),
                          close: incoming.close,
                          volume: Math.max(last.volume, incoming.volume),
                        },
                  ];
                } else if (!last || incoming.time > last.time) {
                  merged = [...merged, incoming];
                }
              }
            }
          }
          candles = merged.length > limit ? merged.slice(merged.length - limit) : merged;
          if (candles.length > 0) {
            maxTs = Math.max(ds.max_ts, candles[candles.length - 1].time);
          }
        }
      } else {
        // Zero-sync on-demand live & historical feed (Binance Spot for BTCUSD, OANDA/Dukascopy Spot/CFD MID for Gold/FX/Indices)
        const maxLiveLimit = symbol === 'BTCUSD' ? 1000 : 2500;
        const fetchStartedAt = Date.now();
        const liveBars = await fetchLiveCandlesForSymbol(symbol, tf, Math.min(maxLiveLimit, limit), {
          asOf: isHistoricalReplay ? asOfParam : undefined,
        });
        candles = liveBars;
        if (!isHistoricalReplay) {
          const latestTick = liveFeed.getLatestTick(symbol);
          if (latestTick && latestTick.source !== 'swissquote') {
            const directTf = latestTick.tfCandles?.[tf];
            const incomingList = directTf ? [directTf] : aggregateLiveBars([latestTick.candle], tf, symbol);
            if (incomingList.length > 0) {
              const last = candles[candles.length - 1];
              const incoming = incomingList[0];
              if (last && last.time === incoming.time && latestTick.updatedAt >= fetchStartedAt) {
                candles = [
                  ...candles.slice(0, -1),
                  directTf
                    ? { ...incoming, volume: incoming.volume > 0 ? incoming.volume : last.volume }
                    : {
                        time: last.time,
                        open: last.open,
                        high: Math.max(last.high, incoming.high),
                        low: Math.min(last.low, incoming.low),
                        close: incoming.close,
                        volume: Math.max(last.volume, incoming.volume),
                      },
                ];
              } else if (!last || incoming.time > last.time) {
                candles = [...candles, incoming];
              }
            }
          }
        }
        if (candles.length > 0) {
          minTs = candles[0].time;
          maxTs = candles[candles.length - 1].time;
        }
      }

      if (isHistoricalReplay && asOfParam < nowSec - 120) {
        res.setHeader(
          'Cache-Control',
          hasSqlite && ds?.max_ts != null && asOfParam < ds.max_ts
            ? 'public, max-age=86400, immutable'
            : 'public, max-age=600'
        );
      } else {
        res.setHeader('Cache-Control', 'no-cache');
      }

      res.json({
        candles,
        meta: {
          symbol,
          source: cfg.source,
          sourceSymbol: cfg.sourceSymbol,
          priceType: cfg.priceType,
          isReal: true,
          tf,
          asOf: isHistoricalReplay ? asOfParam : maxTs,
          minTs,
          maxTs,
          syncedAt,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to query candles',
      });
    }
  });

  // 3. GET /api/candles/range?symbol=&tf=&from=&to=
  app.get('/api/candles/range', async (req: Request, res: Response) => {
    const symbol = parseSymbolParam(req.query.symbol);
    if (!symbol) {
      res.status(400).json({ error: `Invalid or missing symbol` });
      return;
    }
    const tf = parseTimeframeParam(req.query.tf ?? '15m');
    if (!tf) {
      res.status(400).json({ error: `Invalid tf` });
      return;
    }
    const fromParam = parseOptionalIntParam(req.query.from);
    const toParam = parseOptionalIntParam(req.query.to);
    if (fromParam == null || Number.isNaN(fromParam) || toParam == null || Number.isNaN(toParam)) {
      res.status(400).json({ error: 'Both from and to integer timestamps (UTC seconds) are required' });
      return;
    }
    if (toParam < fromParam) {
      res.status(400).json({ error: 'to must be >= from' });
      return;
    }

    const cfg = SYMBOL_SOURCES[symbol];
    const db = dbManager.getDb();

    try {
      const ds = db ? getDatasetRow(db, symbol) : undefined;
      const syncedAt = ds?.synced_at ?? Math.floor(Date.now() / 1000);
      const isSqliteImmutable = Boolean(db && ds && ds.bar_count > 0 && ds.max_ts != null && toParam < ds.max_ts);

      if (isSqliteImmutable) {
        res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
        const etag = `"r:${symbol}:${tf}:${fromParam}:${toParam}:${syncedAt}"`;
        if (checkEtagNotModified(req, res, etag)) return;
      }

      let candles: ApiCandle[] = [];
      if (db && ds && ds.bar_count > 0 && ds.max_ts != null) {
        if (isSqliteImmutable) {
          const rKey = `r:${symbol}:${tf}:${fromParam}:${toParam}:${syncedAt}`;
          const cached = cacheGet(rKey);
          if (cached) {
            candles = cached;
          } else {
            candles = queryAggregatedRange(db, symbol, tf, fromParam, toParam, MAX_CHART_CANDLES);
            if (candles.length > 0) cacheSet(rKey, candles);
          }
        } else {
          candles = queryAggregatedRange(db, symbol, tf, fromParam, toParam, MAX_CHART_CANDLES);
          if (toParam > ds.max_ts) {
            const tail = await fetchLiveCandlesForSymbol(symbol, tf, 1000, {
              afterTs: Math.max(fromParam, ds.max_ts - TF_SECONDS[tf] * 2),
              asOf: toParam,
            });
            candles = mergeCandlesByTime(candles, tail).filter(
              (c) => c.time >= fromParam && c.time <= toParam
            );
          }
        }
      } else {
        const live = await fetchLiveCandlesForSymbol(symbol, tf, 1000, {
          afterTs: fromParam,
          asOf: toParam,
        });
        candles = live.filter((c) => c.time >= fromParam && c.time <= toParam);
      }

      if (!isSqliteImmutable) {
        if (toParam < Math.floor(Date.now() / 1000) - 120) {
          res.setHeader('Cache-Control', 'public, max-age=600');
        } else {
          res.setHeader('Cache-Control', 'no-cache');
        }
      }

      res.json({
        candles,
        capped: candles.length >= MAX_CHART_CANDLES,
        meta: {
          symbol,
          source: cfg.source,
          sourceSymbol: cfg.sourceSymbol,
          priceType: cfg.priceType,
          isReal: true,
          tf,
          from: fromParam,
          to: toParam,
          syncedAt,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to query candle range',
      });
    }
  });

  // 4. GET /api/exec-bars?symbol=&from=&to=&tf=
  app.get('/api/exec-bars', async (req: Request, res: Response) => {
    const symbol = parseSymbolParam(req.query.symbol);
    if (!symbol) {
      res.status(400).json({ error: 'Invalid or missing symbol' });
      return;
    }
    const fromParam = parseOptionalIntParam(req.query.from);
    const toParam = parseOptionalIntParam(req.query.to);
    const preferredTf = parseTimeframeParam(req.query.tf ?? '1m') ?? '1m';
    if (fromParam == null || Number.isNaN(fromParam) || toParam == null || Number.isNaN(toParam)) {
      res.status(400).json({ error: 'Both from and to integer timestamps (UTC seconds) are required' });
      return;
    }

    const cfg = SYMBOL_SOURCES[symbol];
    const db = dbManager.getDb();

    try {
      const ds = db ? getDatasetRow(db, symbol) : undefined;
      const syncedAt = ds?.synced_at ?? Math.floor(Date.now() / 1000);
      const isSqliteImmutable = Boolean(db && ds && ds.bar_count > 0 && ds.max_ts != null && toParam < ds.max_ts);
      if (isSqliteImmutable) {
        res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
        const etag = `"e:${symbol}:${fromParam}:${toParam}:${syncedAt}"`;
        if (checkEtagNotModified(req, res, etag)) return;
      }

      let bars: ApiCandle[] = [];
      if (db && ds && ds.bar_count > 0 && ds.max_ts != null) {
        bars = getStmt(
          db,
          `SELECT ts AS time, o AS open, h AS high, l AS low, c AS close, v AS volume
           FROM candles_1m
           WHERE symbol = ? AND ts > ? AND ts <= ?
           ORDER BY ts ASC
           LIMIT ?`
        ).all(symbol, fromParam, toParam, MAX_EXEC_BARS) as ApiCandle[];

        if (toParam > ds.max_ts) {
          let liveTail = await fetchLiveCandlesForSymbol(symbol, '1m', 1500, {
            afterTs: Math.max(fromParam, ds.max_ts),
            asOf: toParam,
          });
          if (liveTail.length === 0 && preferredTf !== '1m') {
            liveTail = await fetchLiveCandlesForSymbol(symbol, preferredTf, 1500, {
              afterTs: Math.max(fromParam, ds.max_ts),
              asOf: toParam,
            });
          }
          bars = mergeCandlesByTime(bars, liveTail).filter(
            (b) => b.time > fromParam && b.time <= toParam
          );
        }
      } else {
        const spanSec = Math.max(60, toParam - fromParam);
        if (symbol === 'BTCUSD') {
          // Paginate Binance 1m cleanly when spanning > 900 minutes (e.g. a full 1,440-minute day chunk)
          if (spanSec <= 900 * 60) {
            const live1m = await fetchLiveCandlesForSymbol(symbol, '1m', 1000, {
              afterTs: fromParam + 1,
              asOf: toParam,
            });
            bars = live1m.filter((b) => b.time > fromParam && b.time <= toParam);
          } else if (spanSec <= 2 * 86400) {
            const mid = fromParam + Math.floor(spanSec / 2);
            const [part1, part2] = await Promise.all([
              fetchLiveCandlesForSymbol(symbol, '1m', 1000, { afterTs: fromParam + 1, asOf: mid }),
              fetchLiveCandlesForSymbol(symbol, '1m', 1000, { afterTs: mid + 1, asOf: toParam }),
            ]);
            bars = mergeCandlesByTime(part1, part2).filter(
              (b) => b.time > fromParam && b.time <= toParam
            );
          } else {
            const coarseTf: Timeframe =
              spanSec <= 5 * 86400 ? '5m' : spanSec <= 15 * 86400 ? '15m' : '1H';
            const liveCoarse = await fetchLiveCandlesForSymbol(symbol, coarseTf, 1000, {
              afterTs: fromParam + 1,
              asOf: toParam,
            });
            bars = liveCoarse.filter((b) => b.time > fromParam && b.time <= toParam);
          }
        } else {
          // Dukascopy / OANDA: request full day capacity (up to 5,000 bars) and fall back to coarser TFs if 1m is unavailable historically
          const tfCandidates: Timeframe[] = ['1m', '5m', '15m', '30m', '1H', '4H', '1D'];
          const startIdx =
            spanSec > 3 * 86400
              ? Math.max(0, tfCandidates.indexOf('5m'))
              : 0;
          const orderedTfs: Timeframe[] = [];
          for (let i = startIdx; i < tfCandidates.length; i++) {
            orderedTfs.push(tfCandidates[i]);
          }
          if (!orderedTfs.includes(preferredTf)) orderedTfs.unshift(preferredTf);

          for (const tryTf of orderedTfs) {
            const trySec = TF_SECONDS[tryTf];
            const needed = Math.min(5000, Math.max(1500, Math.ceil(spanSec / trySec) + 20));
            const liveBars = await fetchLiveCandlesForSymbol(symbol, tryTf, needed, {
              afterTs: fromParam,
              asOf: toParam,
            });
            const filtered = liveBars.filter((b) => b.time > fromParam && b.time <= toParam);
            if (filtered.length > 0) {
              bars = filtered;
              break;
            }
          }
        }
      }

      if (!isSqliteImmutable) {
        if (toParam < Math.floor(Date.now() / 1000) - 120) {
          res.setHeader('Cache-Control', 'public, max-age=600');
        } else {
          res.setHeader('Cache-Control', 'no-cache');
        }
      }

      res.json({
        bars,
        capped: bars.length >= MAX_EXEC_BARS,
        meta: {
          symbol,
          source: cfg.source,
          sourceSymbol: cfg.sourceSymbol,
          priceType: cfg.priceType,
          isReal: true,
          from: fromParam,
          to: toParam,
          syncedAt,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to query execution bars',
      });
    }
  });

  // 5. GET /api/next-bar?symbol=&after=
  app.get('/api/next-bar', async (req: Request, res: Response) => {
    const symbol = parseSymbolParam(req.query.symbol);
    if (!symbol) {
      res.status(400).json({ error: 'Invalid or missing symbol' });
      return;
    }
    const afterParam = parseOptionalIntParam(req.query.after);
    if (afterParam == null || Number.isNaN(afterParam)) {
      res.status(400).json({ error: 'after integer timestamp (UTC seconds) is required' });
      return;
    }

    const cfg = SYMBOL_SOURCES[symbol];
    const db = dbManager.getDb();

    try {
      const ds = db ? getDatasetRow(db, symbol) : undefined;
      let nextTs: number | null = null;
      if (db && ds && ds.bar_count > 0) {
        const row = getStmt(
          db,
          `SELECT ts FROM candles_1m WHERE symbol = ? AND ts > ? ORDER BY ts ASC LIMIT 1`
        ).get(symbol, afterParam) as { ts: number } | undefined;
        nextTs = row ? row.ts : null;
      }

      if (nextTs == null) {
        const nowSec = Math.floor(Date.now() / 1000);
        const probeEnd = Math.min(nowSec, afterParam + 5 * 86400);
        const preferredTf = parseTimeframeParam(req.query.tf ?? '1m') ?? '1m';
        const tryTfs: Timeframe[] =
          symbol === 'BTCUSD'
            ? ['1m', '5m', '1H']
            : Array.from(new Set<Timeframe>([preferredTf, '1m', '5m', '15m', '1H', '4H', '1D']));
        for (const tryTf of tryTfs) {
          const liveBars = await fetchLiveCandlesForSymbol(symbol, tryTf, 2000, {
            afterTs: afterParam + 1,
            asOf: probeEnd,
          });
          const found = liveBars.find((b) => b.time > afterParam);
          if (found) {
            nextTs = found.time;
            break;
          }
        }
      }

      if (nextTs != null && ds?.max_ts != null && afterParam < ds.max_ts && nextTs <= ds.max_ts) {
        res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      } else {
        res.setHeader('Cache-Control', 'no-cache');
      }

      res.json({
        nextTs,
        meta: {
          symbol,
          source: cfg.source,
          sourceSymbol: cfg.sourceSymbol,
          priceType: cfg.priceType,
          isReal: true,
          minTs: ds?.min_ts ?? null,
          maxTs: ds?.max_ts ?? null,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to query next bar',
      });
    }
  });

  // 6. POST /api/data/sync — start incremental sync with progress streaming
  app.post('/api/data/sync', (req: Request, res: Response) => {
    if (syncState.running) {
      res.status(409).json({ error: 'A market data sync is already running.' });
      return;
    }

    const body = (req.body ?? {}) as {
      symbols?: string[];
      years?: number;
      force?: boolean;
    };

    let symbols: SymbolId[] = ALL_SYMBOLS;
    if (Array.isArray(body.symbols) && body.symbols.length > 0) {
      const valid: SymbolId[] = [];
      for (const s of body.symbols) {
        const parsed = parseSymbolParam(s);
        if (!parsed) {
          res.status(400).json({ error: `Invalid symbol in sync request: ${String(s)}` });
          return;
        }
        valid.push(parsed);
      }
      symbols = valid;
    }

    const years =
      typeof body.years === 'number' && Number.isFinite(body.years)
        ? Math.min(5, Math.max(1, Math.floor(body.years)))
        : 3;

    const ac = new AbortController();
    syncState.running = true;
    syncState.startedAt = Date.now();
    syncState.abortController = ac;
    syncState.events = [];
    syncState.lastError = null;

    broadcastSse('start', { symbols, years, startedAt: syncState.startedAt });

    void runMarketDataSync({
      symbols,
      years,
      force: Boolean(body.force),
      resume: true,
      signal: ac.signal,
      onProgress: (ev) => {
        syncState.events.push(ev);
        if (syncState.events.length > 200) syncState.events.shift();
        broadcastSse('progress', ev);
      },
    })
      .then((summary) => {
        historicalQueryCache.clear();
        dbManager.forceRefresh();
        syncState.running = false;
        syncState.abortController = null;
        broadcastSse('complete', summary);
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        syncState.running = false;
        syncState.abortController = null;
        syncState.lastError = msg;
        broadcastSse('error', { error: msg });
      });

    res.status(202).json({ started: true, symbols, years });
  });

  app.post('/api/data/sync/cancel', (_req: Request, res: Response) => {
    if (!syncState.running || !syncState.abortController) {
      res.json({ cancelled: false, running: false });
      return;
    }
    syncState.abortController.abort();
    broadcastSse('cancelled', { timestamp: Date.now() });
    res.json({ cancelled: true });
  });

  app.get('/api/data/sync/stream', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    syncState.subscribers.add(res);
    res.write(
      `event: status\ndata: ${JSON.stringify({
        running: syncState.running,
        startedAt: syncState.startedAt,
        recentEvents: syncState.events.slice(-20),
      })}\n\n`
    );

    const heartbeat = setInterval(() => {
      if (res.writableEnded || res.destroyed) {
        clearInterval(heartbeat);
        syncHeartbeats.delete(heartbeat);
        syncState.subscribers.delete(res);
        return;
      }
      try {
        res.write(': heartbeat\n\n');
      } catch {
        clearInterval(heartbeat);
        syncHeartbeats.delete(heartbeat);
        syncState.subscribers.delete(res);
      }
    }, 15_000);
    heartbeat.unref?.();
    syncHeartbeats.add(heartbeat);

    req.on('close', () => {
      clearInterval(heartbeat);
      syncHeartbeats.delete(heartbeat);
      syncState.subscribers.delete(res);
    });
  });

  // 7. POST /api/data/verify
  app.post('/api/data/verify', (_req: Request, res: Response) => {
    try {
      const report = runDatabaseVerification(dbPath);
      res.json(report);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Verification failed',
      });
    }
  });

  return {
    close: () => {
      syncState.abortController?.abort();
      for (const hb of syncHeartbeats) clearInterval(hb);
      syncHeartbeats.clear();
      for (const res of syncState.subscribers) {
        try {
          res.end();
        } catch {
          // Ignore
        }
      }
      syncState.subscribers.clear();
      historicalQueryCache.clear();
      liveFeed.close();
      dbManager.close();
    },
  };
}
