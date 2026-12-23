import type { SymbolId } from '../../src/data/types.ts';
import {
  ALL_SYMBOLS,
  type DatasetRow,
  MARKET_DB_PATH,
  SYMBOL_SOURCES,
  ensureDataDirs,
  finalizeSymbolMetadataAndDiagnostics,
  insertBarsBatch,
  openMarketDb,
  writeManifest,
} from './db.ts';
import { type SyncProgressEvent, syncBinanceSymbol } from './sources/binance.ts';
import { syncDukascopySymbol } from './sources/dukascopy.ts';
import { syncYahooSymbol } from './sources/yahoo.ts';
import fs from 'fs';

export interface RunSyncOptions {
  symbols?: SymbolId[];
  fromSec?: number;
  toSec?: number;
  years?: number;
  force?: boolean;
  resume?: boolean;
  signal?: AbortSignal;
  onProgress?: (ev: SyncProgressEvent) => void;
}

export interface SymbolSyncResult {
  symbol: SymbolId;
  ok: boolean;
  inserted: number;
  skippedDuplicates: number;
  rejected: number;
  barCount: number;
  minTs: number | null;
  maxTs: number | null;
  durationMs: number;
  error?: string;
}

export function getDefaultSyncRange(years = 3): { fromSec: number; toSec: number } {
  const now = new Date();
  const todayUtcStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0);
  const toSec = Math.floor(todayUtcStartMs / 1000);
  const fromDate = new Date(todayUtcStartMs);
  fromDate.setUTCFullYear(fromDate.getUTCFullYear() - years);
  const fromSec = Math.floor(fromDate.getTime() / 1000);
  return { fromSec, toSec };
}

export async function runMarketDataSync(opts: RunSyncOptions = {}): Promise<{
  results: SymbolSyncResult[];
  dbBytes: number;
  anyFailed: boolean;
}> {
  ensureDataDirs();
  const years = opts.years ?? 3;
  const defaultRange = getDefaultSyncRange(years);
  const targetFrom = opts.fromSec ?? defaultRange.fromSec;
  const targetTo = opts.toSec ?? defaultRange.toSec;
  const symbols = opts.symbols && opts.symbols.length > 0 ? opts.symbols : ALL_SYMBOLS;
  const force = opts.force ?? false;

  const db = openMarketDb({ readonly: false });
  const results: SymbolSyncResult[] = [];

  try {
    const existingStmt = db.prepare(
      `SELECT symbol, source, source_symbol, price_type, min_ts, max_ts, bar_count, synced_at FROM datasets WHERE symbol = ?`
    );

    for (const symbol of symbols) {
      if (opts.signal?.aborted) {
        results.push({
          symbol,
          ok: false,
          inserted: 0,
          skippedDuplicates: 0,
          rejected: 0,
          barCount: 0,
          minTs: null,
          maxTs: null,
          durationMs: 0,
          error: 'Sync cancelled',
        });
        continue;
      }

      const t0 = Date.now();
      const cfg = SYMBOL_SOURCES[symbol];
      const existing = existingStmt.get(symbol) as DatasetRow | undefined;

      // Incremental range selection: never refetch already-stored ranges unless --force
      const rangesToFetch: Array<{ from: number; to: number }> = [];
      if (force || !existing || existing.min_ts == null || existing.max_ts == null || existing.bar_count === 0) {
        rangesToFetch.push({ from: targetFrom, to: targetTo });
      } else {
        // Backfill earlier range if requested --from precedes stored min_ts by > 1 day
        if (targetFrom < existing.min_ts - 86400) {
          rangesToFetch.push({ from: targetFrom, to: existing.min_ts });
        }
        // Extend forward from the last stored bar (+60s) to latest complete UTC day
        const nextExpected = existing.max_ts + 60;
        if (nextExpected < targetTo) {
          rangesToFetch.push({ from: nextExpected, to: targetTo });
        }
      }

      let inserted = 0;
      let skippedDuplicates = 0;
      let rejected = 0;

      try {
        for (const rng of rangesToFetch) {
          if (opts.signal?.aborted) throw new Error('Sync cancelled');
          const onBatch = (bars: Parameters<typeof insertBarsBatch>[2]) => {
            const res = insertBarsBatch(db, symbol, bars);
            inserted += res.inserted;
            skippedDuplicates += res.skippedDuplicates;
            rejected += res.rejected;
          };

          if (cfg.source === 'binance') {
            await syncBinanceSymbol({
              sourceSymbol: cfg.sourceSymbol,
              fromSec: rng.from,
              toSec: rng.to,
              force,
              resume: opts.resume,
              signal: opts.signal,
              onBatch,
              onProgress: opts.onProgress,
            });
          } else if (cfg.source === 'yahoo') {
            await syncYahooSymbol({
              appSymbol: symbol,
              sourceSymbol: cfg.sourceSymbol,
              fromSec: rng.from,
              toSec: rng.to,
              signal: opts.signal,
              onBatch,
              onProgress: opts.onProgress,
            });
          } else {
            await syncDukascopySymbol({
              appSymbol: symbol,
              sourceSymbol: cfg.sourceSymbol,
              fromSec: rng.from,
              toSec: rng.to,
              force,
              resume: opts.resume,
              signal: opts.signal,
              onBatch,
              onProgress: opts.onProgress,
            });
          }
        }

        opts.onProgress?.({
          symbol,
          phase: 'validating',
          completedSteps: 1,
          totalSteps: 1,
          detail: 'Running gap & anomaly scan...',
        });

        const updated = finalizeSymbolMetadataAndDiagnostics(db, symbol);

        opts.onProgress?.({
          symbol,
          phase: 'done',
          completedSteps: 1,
          totalSteps: 1,
          detail: `${updated.bar_count.toLocaleString()} bars (+${inserted.toLocaleString()} new)`,
        });

        results.push({
          symbol,
          ok: true,
          inserted,
          skippedDuplicates,
          rejected,
          barCount: updated.bar_count,
          minTs: updated.min_ts,
          maxTs: updated.max_ts,
          durationMs: Date.now() - t0,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        opts.onProgress?.({
          symbol,
          phase: 'error',
          completedSteps: 0,
          totalSteps: 1,
          detail: message,
        });
        results.push({
          symbol,
          ok: false,
          inserted,
          skippedDuplicates,
          rejected,
          barCount: existing?.bar_count ?? 0,
          minTs: existing?.min_ts ?? null,
          maxTs: existing?.max_ts ?? null,
          durationMs: Date.now() - t0,
          error: message,
        });
      }
    }

    writeManifest(db);
  } finally {
    db.close();
  }

  const dbBytes = fs.existsSync(MARKET_DB_PATH) ? fs.statSync(MARKET_DB_PATH).size : 0;
  return {
    results,
    dbBytes,
    anyFailed: results.some((r) => !r.ok),
  };
}

function parseArgs(argv: string[]): RunSyncOptions {
  const opts: RunSyncOptions = { years: 3, resume: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--symbol' && argv[i + 1]) {
      const val = argv[++i];
      if (val.toLowerCase() === 'all') {
        opts.symbols = ALL_SYMBOLS;
      } else {
        const requested = val.split(',').map((s) => s.trim()) as SymbolId[];
        for (const s of requested) {
          if (!SYMBOL_SOURCES[s]) {
            throw new Error(`Unknown symbol "${s}". Valid symbols: ${ALL_SYMBOLS.join(', ')}`);
          }
        }
        opts.symbols = requested;
      }
    } else if (arg === '--from' && argv[i + 1]) {
      const ms = Date.parse(argv[++i]);
      if (Number.isNaN(ms)) throw new Error('Invalid --from date');
      opts.fromSec = Math.floor(ms / 1000);
    } else if (arg === '--to' && argv[i + 1]) {
      const ms = Date.parse(argv[++i]);
      if (Number.isNaN(ms)) throw new Error('Invalid --to date');
      opts.toSec = Math.floor(ms / 1000);
    } else if (arg === '--years' && argv[i + 1]) {
      opts.years = Math.max(1, Number(argv[++i]));
    } else if (arg === '--force') {
      opts.force = true;
    } else if (arg === '--resume') {
      opts.resume = true;
    }
  }
  return opts;
}

const isMain =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('sync.ts') || process.argv[1].endsWith('sync.js'));

if (isMain) {
  (async () => {
    const opts = parseArgs(process.argv.slice(2));
    const range = getDefaultSyncRange(opts.years ?? 3);
    const fromIso = new Date((opts.fromSec ?? range.fromSec) * 1000).toISOString();
    const toIso = new Date((opts.toSec ?? range.toSec) * 1000).toISOString();
    console.log(`QuantReplay Market Data Sync`);
    console.log(`Window: ${fromIso} -> ${toIso} (UTC)`);
    console.log(`Symbols: ${(opts.symbols ?? ALL_SYMBOLS).join(', ')}`);
    console.log('---');

    const { results, dbBytes, anyFailed } = await runMarketDataSync({
      ...opts,
      onProgress: (ev) => {
        if (ev.phase === 'done' || ev.phase === 'error') {
          console.log(`[${ev.symbol}] ${ev.phase.toUpperCase()}: ${ev.detail}`);
        } else if (ev.completedSteps === ev.totalSteps || ev.completedSteps % 6 === 0) {
          console.log(
            `[${ev.symbol}] ${ev.phase} ${ev.completedSteps}/${ev.totalSteps}: ${ev.detail}`
          );
        }
      },
    });

    console.log('\n=== Sync Summary ===');
    for (const r of results) {
      const span =
        r.minTs != null && r.maxTs != null
          ? `${new Date(r.minTs * 1000).toISOString().slice(0, 10)} -> ${new Date(
              r.maxTs * 1000
            )
              .toISOString()
              .slice(0, 10)}`
          : 'no data';
      console.log(
        `${r.ok ? 'OK  ' : 'FAIL'} | ${r.symbol.padEnd(13)} | bars=${String(r.barCount).padStart(9)} | +${String(
          r.inserted
        ).padStart(8)} new | rejected=${r.rejected} | ${span} | ${(r.durationMs / 1000).toFixed(1)}s${
          r.error ? ` | ERROR: ${r.error}` : ''
        }`
      );
    }
    console.log(`DB size: ${(dbBytes / (1024 * 1024)).toFixed(2)} MB (${MARKET_DB_PATH})`);

    if (anyFailed) {
      process.exit(1);
    }
  })().catch((err) => {
    console.error('Sync fatal error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
