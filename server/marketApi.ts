import type { Express, Request, Response } from 'express';
import type Database from 'better-sqlite3';
import fs from 'fs';
import {
  ALL_SYMBOLS,
  DatasetRow,
  MARKET_DB_PATH,
  SYMBOL_SOURCES,
  openMarketDb,
} from '../scripts/data/db';
import { runMarketDataSync } from '../scripts/data/sync';
import { runDatabaseVerification } from '../scripts/data/verify';
import type { SyncProgressEvent } from '../scripts/data/sources/binance';
import type { SymbolId, Timeframe } from '../src/data/types';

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
  source: 'binance' | 'dukascopy';
  sourceSymbol: string;
  priceType: 'spot' | 'bid';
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
export function getUtcBucketStart(ts: number, tf: Timeframe): number {
  if (tf === '1W') {
    const mondayAnchor = 345600;
    return Math.floor((ts - mondayAnchor) / 604800) * 604800 + mondayAnchor;
  }
  if (tf === '1M') {
    const d = new Date(ts * 1000);
    return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000);
  }
  const sec = TF_SECONDS[tf];
  return Math.floor(ts / sec) * sec;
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
    const rows = db
      .prepare(
        `SELECT ts AS time, o AS open, h AS high, l AS low, c AS close, v AS volume
         FROM candles_1m
         WHERE symbol = ? AND ts >= ? AND ts <= ?
         ORDER BY ts ASC
         LIMIT ?`
      )
      .all(symbol, fromTs, toTs, safeLimit) as ApiCandle[];
    return rows;
  }

  const bucketExpr = getSqlBucketExpression(tf);
  const bucketAlignedFrom = getUtcBucketStart(fromTs, tf);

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

  return db
    .prepare(sql)
    .all(symbol, bucketAlignedFrom, toTs, safeLimit, symbol, symbol) as ApiCandle[];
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
    const rows = db
      .prepare(
        `SELECT ts AS time, o AS open, h AS high, l AS low, c AS close, v AS volume
         FROM candles_1m
         WHERE symbol = ? AND ts <= ?
         ORDER BY ts DESC
         LIMIT ?`
      )
      .all(symbol, asOf, safeLimit) as ApiCandle[];
    rows.reverse();
    return rows;
  }

  const bucketExpr = getSqlBucketExpression(tf);
  const cfg = SYMBOL_SOURCES[symbol];
  const tfSec = TF_SECONDS[tf];

  // Estimate a tight lower bound so we don't scan all 1.5M rows for small intraday windows.
  const calendarFactor = cfg.is24x7 ? 1.1 : 1.85;
  const estSpan = Math.ceil((safeLimit + 8) * tfSec * calendarFactor);
  const effectiveMin = minTs ?? 0;
  let scanFrom = Math.max(effectiveMin, getUtcBucketStart(Math.max(0, asOf - estSpan), tf));

  const runWindowQuery = (fromBound: number): ApiCandle[] => {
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
    return db
      .prepare(sql)
      .all(symbol, fromBound, asOf, safeLimit, symbol, symbol) as ApiCandle[];
  };

  let rows = runWindowQuery(scanFrom);

  // If market holidays/closures reduced bucket count below limit and earlier data exists, widen once to min_ts
  if (rows.length < safeLimit && scanFrom > effectiveMin) {
    rows = runWindowQuery(effectiveMin);
  }

  return rows;
}

class ReadOnlyMarketDbManager {
  private db: Database.Database | null = null;
  private lastIno = 0;
  private lastMtimeMs = 0;
  private dbPath: string;

  constructor(dbPath = MARKET_DB_PATH) {
    this.dbPath = dbPath;
  }

  getDb(): Database.Database | null {
    if (!fs.existsSync(this.dbPath)) {
      this.close();
      return null;
    }

    try {
      const stat = fs.statSync(this.dbPath);
      const walPath = `${this.dbPath}-wal`;
      const walMtime = fs.existsSync(walPath) ? fs.statSync(walPath).mtimeMs : 0;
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
  if (raw === undefined || raw === null || raw === '') return null;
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

export function registerMarketApi(app: Express, dbPath = MARKET_DB_PATH): { close: () => void } {
  const dbManager = new ReadOnlyMarketDbManager(dbPath);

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
      try {
        res.write(line);
      } catch {
        syncState.subscribers.delete(res);
      }
    }
  }

  function getDatasetRow(db: Database.Database, symbol: SymbolId): DatasetRow | undefined {
    return db
      .prepare(
        `SELECT symbol, source, source_symbol, price_type, min_ts, max_ts, bar_count, synced_at
         FROM datasets WHERE symbol = ?`
      )
      .get(symbol) as DatasetRow | undefined;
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

  // 1. GET /api/datasets
  app.get('/api/datasets', (_req: Request, res: Response) => {
    const db = dbManager.getDb();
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

    if (!db) {
      res.json({
        dbExists: false,
        dbBytes: 0,
        datasets: [],
        catalog,
        syncRunning: syncState.running,
      });
      return;
    }

    try {
      const dsRows = db
        .prepare(
          `SELECT symbol, source, source_symbol, price_type, min_ts, max_ts, bar_count, synced_at
           FROM datasets ORDER BY symbol ASC`
        )
        .all() as DatasetRow[];

      const issueStmt = db.prepare(
        `SELECT kind, COUNT(*) AS cnt FROM data_issues WHERE symbol = ? GROUP BY kind`
      );

      const datasets: ApiDatasetInfo[] = dsRows.map((row) => {
        const cfg = SYMBOL_SOURCES[row.symbol];
        const issueRows = issueStmt.all(row.symbol) as Array<{ kind: string; cnt: number }>;
        const issueCounts: Record<string, number> = {};
        let issueCount = 0;
        for (const item of issueRows) {
          issueCounts[item.kind] = item.cnt;
          issueCount += item.cnt;
        }
        return {
          symbol: row.symbol,
          source: row.source,
          sourceSymbol: row.source_symbol,
          priceType: row.price_type,
          note: cfg?.note ?? '',
          minTs: row.min_ts,
          maxTs: row.max_ts,
          barCount: row.bar_count ?? 0,
          issueCount,
          issueCounts,
          syncedAt: row.synced_at,
          isReal: true,
        };
      });

      const dbBytes = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
      res.json({
        dbExists: true,
        dbBytes,
        datasets,
        catalog,
        syncRunning: syncState.running,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to query datasets',
      });
    }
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
        db.prepare(`SELECT COUNT(*) AS cnt FROM data_issues WHERE symbol = ?`).get(symbol) as {
          cnt: number;
        }
      ).cnt;
      const issues = db
        .prepare(
          `SELECT ts, kind, detail FROM data_issues WHERE symbol = ? ORDER BY ts DESC LIMIT ?`
        )
        .all(symbol, limit) as Array<{ ts: number | null; kind: string; detail: string }>;

      res.json({ symbol, total, issues });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read issues' });
    }
  });

  // 2. GET /api/candles?symbol=&tf=&asOf=&limit=
  app.get('/api/candles', (req: Request, res: Response) => {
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

    const db = requireDb(res);
    if (!db) return;

    try {
      const ds = getDatasetRow(db, symbol);
      if (!ds || ds.bar_count === 0 || ds.max_ts == null || ds.min_ts == null) {
        res.status(404).json({
          error: `No historical data synced for ${symbol}. Run \`npm run data:sync -- --symbol ${symbol}\`.`,
          code: 'SYMBOL_NOT_SYNCED',
        });
        return;
      }

      const effectiveAsOf = asOfParam != null ? Math.min(asOfParam, ds.max_ts) : ds.max_ts;
      const candles = queryLatestCandlesAsOf(db, symbol, tf, effectiveAsOf, limit, ds.min_ts);

      if (asOfParam != null && asOfParam < ds.max_ts) {
        res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      } else {
        res.setHeader('Cache-Control', 'no-cache');
      }

      res.json({
        candles,
        meta: {
          symbol,
          source: ds.source,
          sourceSymbol: ds.source_symbol,
          priceType: ds.price_type,
          isReal: true,
          tf,
          asOf: effectiveAsOf,
          minTs: ds.min_ts,
          maxTs: ds.max_ts,
          syncedAt: ds.synced_at,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to query candles',
      });
    }
  });

  // 3. GET /api/candles/range?symbol=&tf=&from=&to=
  app.get('/api/candles/range', (req: Request, res: Response) => {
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

    const db = requireDb(res);
    if (!db) return;

    try {
      const ds = getDatasetRow(db, symbol);
      if (!ds || ds.bar_count === 0 || ds.max_ts == null) {
        res.status(404).json({
          error: `No historical data synced for ${symbol}.`,
          code: 'SYMBOL_NOT_SYNCED',
        });
        return;
      }

      const candles = queryAggregatedRange(db, symbol, tf, fromParam, toParam, MAX_CHART_CANDLES);
      if (toParam < ds.max_ts) {
        res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      } else {
        res.setHeader('Cache-Control', 'no-cache');
      }

      res.json({
        candles,
        capped: candles.length >= MAX_CHART_CANDLES,
        meta: {
          symbol,
          source: ds.source,
          sourceSymbol: ds.source_symbol,
          priceType: ds.price_type,
          isReal: true,
          tf,
          from: fromParam,
          to: toParam,
          syncedAt: ds.synced_at,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to query candle range',
      });
    }
  });

  // 4. GET /api/exec-bars?symbol=&from=&to=
  app.get('/api/exec-bars', (req: Request, res: Response) => {
    const symbol = parseSymbolParam(req.query.symbol);
    if (!symbol) {
      res.status(400).json({ error: 'Invalid or missing symbol' });
      return;
    }
    const fromParam = parseOptionalIntParam(req.query.from);
    const toParam = parseOptionalIntParam(req.query.to);
    if (fromParam == null || Number.isNaN(fromParam) || toParam == null || Number.isNaN(toParam)) {
      res.status(400).json({ error: 'Both from and to integer timestamps (UTC seconds) are required' });
      return;
    }

    const db = requireDb(res);
    if (!db) return;

    try {
      const ds = getDatasetRow(db, symbol);
      if (!ds || ds.bar_count === 0 || ds.max_ts == null) {
        res.status(404).json({
          error: `No historical data synced for ${symbol}.`,
          code: 'SYMBOL_NOT_SYNCED',
        });
        return;
      }

      const bars = db
        .prepare(
          `SELECT ts AS time, o AS open, h AS high, l AS low, c AS close, v AS volume
           FROM candles_1m
           WHERE symbol = ? AND ts > ? AND ts <= ?
           ORDER BY ts ASC
           LIMIT ?`
        )
        .all(symbol, fromParam, toParam, MAX_EXEC_BARS) as ApiCandle[];

      if (toParam < ds.max_ts) {
        res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      } else {
        res.setHeader('Cache-Control', 'no-cache');
      }

      res.json({
        bars,
        capped: bars.length >= MAX_EXEC_BARS,
        meta: {
          symbol,
          source: ds.source,
          sourceSymbol: ds.source_symbol,
          priceType: ds.price_type,
          isReal: true,
          from: fromParam,
          to: toParam,
          syncedAt: ds.synced_at,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to query execution bars',
      });
    }
  });

  // 5. GET /api/next-bar?symbol=&after=
  app.get('/api/next-bar', (req: Request, res: Response) => {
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

    const db = requireDb(res);
    if (!db) return;

    try {
      const ds = getDatasetRow(db, symbol);
      if (!ds || ds.bar_count === 0) {
        res.status(404).json({
          error: `No historical data synced for ${symbol}.`,
          code: 'SYMBOL_NOT_SYNCED',
        });
        return;
      }

      const row = db
        .prepare(
          `SELECT ts FROM candles_1m WHERE symbol = ? AND ts > ? ORDER BY ts ASC LIMIT 1`
        )
        .get(symbol, afterParam) as { ts: number } | undefined;

      res.json({
        nextTs: row ? row.ts : null,
        meta: {
          symbol,
          source: ds.source,
          sourceSymbol: ds.source_symbol,
          priceType: ds.price_type,
          isReal: true,
          minTs: ds.min_ts,
          maxTs: ds.max_ts,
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
      try {
        res.write(': heartbeat\n\n');
      } catch {
        clearInterval(heartbeat);
        syncState.subscribers.delete(res);
      }
    }, 15_000);

    req.on('close', () => {
      clearInterval(heartbeat);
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
      dbManager.close();
    },
  };
}
