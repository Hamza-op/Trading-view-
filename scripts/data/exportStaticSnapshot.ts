import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ALL_SYMBOLS, SYMBOL_SOURCES } from './db.ts';
import {
  fetchLiveCandlesForSymbol,
  mergeCandlesByTime,
  type LiveCandleBar,
} from '../../server/liveMarketFeed.ts';
import { fetchTvScannerQuotes, TV_SCANNER_NON_CRYPTO_SYMBOLS } from '../../src/data/tvScanner.ts';
import {
  getEngineStats,
  initRustDataEngineFromBytes,
  wasmMergeCandles,
} from '../../src/engine/rustDataEngine.ts';
import type { SymbolId, Timeframe } from '../../src/data/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUT_DIR = path.resolve(__dirname, '../../public/market-data');
const WASM_PATH = path.resolve(__dirname, '../../public/wasm/quant_engine.wasm');

export type ExportMode = 'auto' | 'quotes-only' | 'incremental' | 'full';

export const STATIC_SYMBOL_SLUG: Record<SymbolId, string> = {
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

// Order 1D before 4H/1W/1M so Dukascopy's 1HOUR cache is populated once and reused by 4H/1W/1M
const EXPORT_TIMEFRAMES: Array<{
  tf: Timeframe;
  btcLimit: number;
  otherLimit: number;
  deltaLimit: number;
  minCachedBars: number;
}> = [
  { tf: '1m', btcLimit: 1000, otherLimit: 2500, deltaLimit: 180, minCachedBars: 200 },
  { tf: '5m', btcLimit: 1000, otherLimit: 2500, deltaLimit: 96, minCachedBars: 200 },
  { tf: '15m', btcLimit: 1000, otherLimit: 2000, deltaLimit: 64, minCachedBars: 200 },
  { tf: '30m', btcLimit: 1000, otherLimit: 1000, deltaLimit: 48, minCachedBars: 150 },
  { tf: '1H', btcLimit: 1000, otherLimit: 2500, deltaLimit: 96, minCachedBars: 200 },
  { tf: '1D', btcLimit: 1000, otherLimit: 1200, deltaLimit: 14, minCachedBars: 80 },
  { tf: '4H', btcLimit: 1000, otherLimit: 2500, deltaLimit: 36, minCachedBars: 150 },
  { tf: '1W', btcLimit: 300, otherLimit: 300, deltaLimit: 6, minCachedBars: 40 },
  { tf: '1M', btcLimit: 120, otherLimit: 120, deltaLimit: 4, minCachedBars: 18 },
];

type CompactTuple = [number, number, number, number, number, number];

interface SnapshotManifest {
  dbExists: boolean;
  dbBytes: number;
  datasets: Array<{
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
    syncedAt: number;
    isReal: true;
  }>;
  catalog: Array<{
    symbol: SymbolId;
    source: 'binance' | 'dukascopy' | 'yahoo';
    sourceSymbol: string;
    priceType: 'spot' | 'mid' | 'bid';
    note: string;
  }>;
  syncRunning: boolean;
  latestQuotes: Partial<Record<SymbolId, { price: number; prevClose: number; time: number }>>;
  generatedAt: string;
}

export function toTuples(bars: LiveCandleBar[]): CompactTuple[] {
  return bars.map((b) => [
    b.time,
    b.open,
    b.high,
    b.low,
    b.close,
    Number.isFinite(b.volume) ? Number(b.volume.toFixed(4)) : 0,
  ]);
}

export function parseTuplesToBars(raw: unknown): LiveCandleBar[] {
  if (!Array.isArray(raw)) return [];
  const out: LiveCandleBar[] = [];
  for (let i = 0; i < raw.length; i++) {
    const row = raw[i];
    if (!Array.isArray(row) || row.length < 5) continue;
    const t = Number(row[0]);
    const o = Number(row[1]);
    const h = Number(row[2]);
    const l = Number(row[3]);
    const c = Number(row[4]);
    const v = row.length >= 6 ? Number(row[5]) : 0;
    if (
      !Number.isFinite(t) ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c) ||
      t <= 0 ||
      o <= 0
    ) {
      continue;
    }
    out.push({
      time: Math.floor(t),
      open: o,
      high: h,
      low: l,
      close: c,
      volume: Number.isFinite(v) && v >= 0 ? v : 0,
    });
  }
  return out;
}

function readCachedBars(filePath: string): LiveCandleBar[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parseTuplesToBars(raw);
  } catch {
    return [];
  }
}

export function readExistingManifest(outDir = OUT_DIR): SnapshotManifest | null {
  try {
    const p = path.join(outDir, 'datasets.json');
    if (!fs.existsSync(p)) return null;
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as SnapshotManifest;
    if (!parsed || !Array.isArray(parsed.datasets) || parsed.datasets.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Checks whether a restored snapshot directory already contains a complete, recent snapshot
 * across all symbols so code-only pushes can skip the full upstream history download.
 */
export function isSnapshotFreshAndComplete(
  outDir: string,
  maxAgeMinutes: number,
  nowMs = Date.now()
): { fresh: boolean; hasAllFiles: boolean; ageMinutes: number | null; manifest: SnapshotManifest | null } {
  const manifest = readExistingManifest(outDir);
  if (!manifest) return { fresh: false, hasAllFiles: false, ageMinutes: null, manifest: null };

  const genTs = Date.parse(manifest.generatedAt);
  const ageMinutes = Number.isFinite(genTs) ? Math.max(0, (nowMs - genTs) / 60_000) : null;

  let hasAllFiles = manifest.datasets.length >= ALL_SYMBOLS.length;
  if (hasAllFiles) {
    for (const sym of ALL_SYMBOLS) {
      const slug = STATIC_SYMBOL_SLUG[sym];
      const checkFile = path.join(outDir, slug, '15m.json');
      try {
        const st = fs.statSync(checkFile);
        if (!st.isFile() || st.size < 64) {
          hasAllFiles = false;
          break;
        }
      } catch {
        hasAllFiles = false;
        break;
      }
    }
  }

  const fresh = hasAllFiles && ageMinutes !== null && ageMinutes <= maxAgeMinutes;
  return { fresh, hasAllFiles, ageMinutes, manifest };
}

/**
 * Merges cached candle history with a freshly fetched delta tail using our compiled
 * Rust WebAssembly linear O(N+M) kernel when available, capping cleanly to `maxLimit`.
 */
export function mergeSnapshotDelta(
  cached: LiveCandleBar[],
  delta: LiveCandleBar[],
  maxLimit: number
): LiveCandleBar[] {
  const merged =
    cached.length === 0
      ? delta
      : delta.length === 0
        ? cached
        : (wasmMergeCandles(cached, delta) ?? mergeCandlesByTime(cached, delta));
  return merged.length > maxLimit ? merged.slice(merged.length - maxLimit) : merged;
}

function parseCliMode(): ExportMode {
  const arg = process.argv.find((a) => a.startsWith('--mode='));
  const raw = (arg ? arg.slice('--mode='.length) : process.env.EXPORT_MODE ?? 'auto')
    .trim()
    .toLowerCase();
  if (raw === 'quotes-only' || raw === 'incremental' || raw === 'full' || raw === 'auto') {
    return raw;
  }
  return 'auto';
}

async function initNodeRustWasm(): Promise<boolean> {
  try {
    if (!fs.existsSync(WASM_PATH)) return false;
    const bytes = fs.readFileSync(WASM_PATH);
    return await initRustDataEngineFromBytes(bytes);
  } catch {
    return false;
  }
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let nextIdx = 0;
  const count = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (nextIdx < items.length) {
        const idx = nextIdx++;
        await worker(items[idx]);
      }
    })
  );
}

async function hydrateSnapshotFromLivePages(outDir: string, baseUrl: string): Promise<boolean> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const t0 = Date.now();
  try {
    const manifestRes = await fetch(`${cleanBase}/datasets.json`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!manifestRes.ok) return false;
    const manifestText = await manifestRes.text();
    const manifest = JSON.parse(manifestText) as SnapshotManifest;
    if (!manifest || !Array.isArray(manifest.datasets) || manifest.datasets.length < ALL_SYMBOLS.length) {
      return false;
    }

    const tasks: Array<{ slug: string; tf: Timeframe }> = [];
    const seenSlugs = new Set<string>();
    for (const sym of ALL_SYMBOLS) {
      const slug = STATIC_SYMBOL_SLUG[sym];
      if (seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);
      fs.mkdirSync(path.join(outDir, slug), { recursive: true });
      for (const { tf } of EXPORT_TIMEFRAMES) {
        tasks.push({ slug, tf });
      }
    }

    let okCount = 0;
    await runWithConcurrency(tasks, 24, async ({ slug, tf }) => {
      try {
        const res = await fetch(`${cleanBase}/${slug}/${tf}.json`, {
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) return;
        const body = await res.text();
        if (body.length >= 2 && body.startsWith('[')) {
          fs.writeFileSync(path.join(outDir, slug, `${tf}.json`), body, 'utf8');
          okCount++;
        }
      } catch {
        // Skip failed file; incremental/full will backfill it if needed
      }
    });

    if (okCount >= Math.floor(tasks.length * 0.9)) {
      fs.writeFileSync(path.join(outDir, 'datasets.json'), manifestText, 'utf8');
      const sec = ((Date.now() - t0) / 1000).toFixed(2);
      console.log(
        `[export-static] Hydrated ${okCount}/${tasks.length} snapshot files from live Pages CDN in ${sec}s`
      );
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function exportAll(): Promise<void> {
  const startedAt = Date.now();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const rustOk = await initNodeRustWasm();
  if (rustOk) {
    const st = getEngineStats();
    console.log(`[export-static] Rust WASM v${st.version} ready in ${st.loadTimeMs.toFixed(1)}ms`);
  }

  const requestedMode = parseCliMode();
  const maxAgeMin = Math.max(5, Number(process.env.SNAPSHOT_MAX_AGE_MINUTES) || 60);
  let cacheProbe = isSnapshotFreshAndComplete(OUT_DIR, maxAgeMin);

  // If GitHub Actions cache was empty (e.g. first run or cache eviction), mirror the already-live
  // GitHub Pages CDN snapshot in ~1.5s instead of blocking the deploy for 5 minutes!
  const fallbackBaseUrl = process.env.STATIC_FALLBACK_BASE_URL?.trim();
  if (!cacheProbe.hasAllFiles && requestedMode !== 'full' && fallbackBaseUrl) {
    const hydrated = await hydrateSnapshotFromLivePages(OUT_DIR, fallbackBaseUrl);
    if (hydrated) {
      cacheProbe = isSnapshotFreshAndComplete(OUT_DIR, maxAgeMin);
    }
  }

  let effectiveMode: Exclude<ExportMode, 'auto'>;
  if (requestedMode === 'auto') {
    if (cacheProbe.fresh) {
      effectiveMode = 'quotes-only';
    } else if (cacheProbe.hasAllFiles) {
      effectiveMode = 'incremental';
    } else {
      effectiveMode = 'full';
    }
  } else if (requestedMode === 'quotes-only' && !cacheProbe.hasAllFiles) {
    effectiveMode = 'incremental';
  } else {
    effectiveMode = requestedMode;
  }

  console.log(
    `[export-static] Mode: ${effectiveMode} (requested=${requestedMode}, cached=${cacheProbe.hasAllFiles}, age=${
      cacheProbe.ageMinutes != null ? `${cacheProbe.ageMinutes.toFixed(1)}m` : 'none'
    })`
  );

  // Fast path: cached snapshot is already fresh (<60m) -> refresh only live quotes + BTC 1m tail (~1-2s!)
  if (effectiveMode === 'quotes-only' && cacheProbe.manifest) {
    const manifest = cacheProbe.manifest;
    const nowSec = Math.floor(Date.now() / 1000);
    const [tvQuotes, btc1m] = await Promise.all([
      !process.env.OANDA_API_KEY
        ? fetchTvScannerQuotes(TV_SCANNER_NON_CRYPTO_SYMBOLS, 0).catch(() => new Map())
        : Promise.resolve(new Map()),
      fetchLiveCandlesForSymbol('BTCUSD', '1m', 30).catch(() => []),
    ]);

    const nextQuotes = { ...(manifest.latestQuotes ?? {}) };
    for (const [sym, q] of tvQuotes.entries()) {
      nextQuotes[sym as SymbolId] = {
        price: q.price,
        prevClose: q.prevClose,
        time: q.candle1m.time,
      };
    }

    if (btc1m.length > 0) {
      const btcFile = path.join(OUT_DIR, STATIC_SYMBOL_SLUG.BTCUSD, '1m.json');
      const mergedBtc = mergeSnapshotDelta(readCachedBars(btcFile), btc1m, 1000);
      fs.writeFileSync(btcFile, JSON.stringify(toTuples(mergedBtc)), 'utf8');
      const last = mergedBtc[mergedBtc.length - 1];
      nextQuotes.BTCUSD = {
        price: last.close,
        prevClose: nextQuotes.BTCUSD?.prevClose ?? last.open,
        time: last.time,
      };
    }

    const updatedManifest: SnapshotManifest = {
      ...manifest,
      datasets: manifest.datasets.map((d) => ({ ...d, syncedAt: nowSec })),
      latestQuotes: nextQuotes,
      generatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(OUT_DIR, 'datasets.json'), JSON.stringify(updatedManifest), 'utf8');
    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
    console.log(
      `[export-static] Quotes-only fast refresh done in ${elapsedSec}s (${manifest.datasets.length} cached symbols reused)`
    );
    return;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const datasets: SnapshotManifest['datasets'] = [];
  const latestQuotes: Partial<Record<SymbolId, { price: number; prevClose: number; time: number }>> = {};
  const tvQuotes = await fetchTvScannerQuotes(TV_SCANNER_NON_CRYPTO_SYMBOLS, 0);
  let totalBars = 0;
  let totalBytes = 0;
  let incrementalHits = 0;

  interface SlugExportSummary {
    minTs: number | null;
    maxTs: number | null;
    symBars: number;
    dailyBars: LiveCandleBar[];
    last1mBar: LiveCandleBar | null;
  }

  // Group symbols sharing an underlying static archive slug (e.g. OANDA:XAUUSD + SAXO:XAUUSD -> xauusd)
  // so we export 21 unique static directories instead of 35 while emitting all 35 manifest & live quote entries.
  const symbolsBySlug = new Map<string, SymbolId[]>();
  for (const sym of ALL_SYMBOLS) {
    const slug = STATIC_SYMBOL_SLUG[sym];
    const list = symbolsBySlug.get(slug) ?? [];
    list.push(sym);
    symbolsBySlug.set(slug, list);
  }

  const exportSlug = async (primarySymbol: SymbolId): Promise<SlugExportSummary> => {
    const slug = STATIC_SYMBOL_SLUG[primarySymbol];
    const symDir = path.join(OUT_DIR, slug);
    fs.mkdirSync(symDir, { recursive: true });

    let minTs: number | null = null;
    let maxTs: number | null = null;
    let symBars = 0;
    let dailyBars: LiveCandleBar[] = [];
    let last1mBar: LiveCandleBar | null = null;

    for (const { tf, btcLimit, otherLimit, deltaLimit, minCachedBars } of EXPORT_TIMEFRAMES) {
      const fullLimit = primarySymbol === 'BTCUSD' ? btcLimit : otherLimit;
      const outFile = path.join(symDir, `${tf}.json`);
      const cachedBars = effectiveMode === 'incremental' ? readCachedBars(outFile) : [];
      const useDelta = effectiveMode === 'incremental' && cachedBars.length >= minCachedBars;
      const fetchLimit = useDelta ? deltaLimit : fullLimit;
      if (useDelta) incrementalHits++;

      try {
        const fetched = await fetchLiveCandlesForSymbol(primarySymbol, tf, fetchLimit);
        const bars = useDelta
          ? mergeSnapshotDelta(cachedBars, fetched, fullLimit)
          : fetched.length > 0
            ? fetched
            : cachedBars;

        if (bars.length > 0) {
          const first = bars[0].time;
          const last = bars[bars.length - 1].time;
          if (minTs == null || first < minTs) minTs = first;
          if (maxTs == null || last > maxTs) maxTs = last;
          if (tf === '1D') dailyBars = bars;
          if (tf === '1m') last1mBar = bars[bars.length - 1];
          symBars += bars.length;
          totalBars += bars.length;
        }
        const payload = JSON.stringify(toTuples(bars));
        fs.writeFileSync(outFile, payload, 'utf8');
        totalBytes += Buffer.byteLength(payload, 'utf8');
      } catch (err) {
        console.warn(`[export-static] Warning: failed ${primarySymbol} ${tf}:`, err instanceof Error ? err.message : err);
        if (cachedBars.length > 0) {
          symBars += cachedBars.length;
          totalBars += cachedBars.length;
          if (tf === '1D') dailyBars = cachedBars;
          if (tf === '1m') last1mBar = cachedBars[cachedBars.length - 1];
        } else {
          fs.writeFileSync(outFile, '[]', 'utf8');
        }
      }
    }

    console.log(
      `[export-static] ${primarySymbol.padEnd(13)} ${String(symBars).padStart(6)} bars | ${
        minTs ? new Date(minTs * 1000).toISOString().slice(0, 10) : 'n/a'
      } -> ${maxTs ? new Date(maxTs * 1000).toISOString().slice(0, 16) : 'n/a'}`
    );

    return { minTs, maxTs, symBars, dailyBars, last1mBar };
  };

  // Run distinct upstream providers concurrently AND run multiple unique Dukascopy slugs concurrently
  // (bounded by DUKASCOPY_SYMBOL_WORKERS + adaptive slot throttle in liveMarketFeed.ts).
  const slugSummaries = new Map<string, SlugExportSummary>();
  const uniquePrimarySymbols = Array.from(symbolsBySlug.values()).map((syms) => syms[0]);
  const binanceSyms = uniquePrimarySymbols.filter((s) => SYMBOL_SOURCES[s].source === 'binance');
  const yahooSyms = uniquePrimarySymbols.filter((s) => SYMBOL_SOURCES[s].source === 'yahoo');
  const dukaSyms = uniquePrimarySymbols.filter((s) => SYMBOL_SOURCES[s].source === 'dukascopy');
  const dukaWorkers = Math.max(1, Math.min(4, Number(process.env.DUKASCOPY_SYMBOL_WORKERS) || 3));

  await Promise.all([
    runWithConcurrency(binanceSyms, 2, async (sym) => {
      slugSummaries.set(STATIC_SYMBOL_SLUG[sym], await exportSlug(sym));
    }),
    runWithConcurrency(yahooSyms, 2, async (sym) => {
      slugSummaries.set(STATIC_SYMBOL_SLUG[sym], await exportSlug(sym));
    }),
    runWithConcurrency(dukaSyms, dukaWorkers, async (sym) => {
      slugSummaries.set(STATIC_SYMBOL_SLUG[sym], await exportSlug(sym));
    }),
  ]);

  for (const symbol of ALL_SYMBOLS) {
    const cfg = SYMBOL_SOURCES[symbol];
    const summary = slugSummaries.get(STATIC_SYMBOL_SLUG[symbol]);
    const dailyBars = summary?.dailyBars ?? [];
    const last1mBar = summary?.last1mBar ?? null;

    // Compute accurate Watchlist latest quote + previous completed UTC day close (per broker via TV scanner)
    const tvQ = tvQuotes.get(symbol);
    if (tvQ) {
      latestQuotes[symbol] = {
        price: tvQ.price,
        prevClose: tvQ.prevClose,
        time: tvQ.candle1m.time,
      };
    } else if (dailyBars.length > 0) {
      const lastDay = dailyBars[dailyBars.length - 1];
      const prevDay = dailyBars.length > 1 ? dailyBars[dailyBars.length - 2] : lastDay;
      const latestBar = last1mBar ?? lastDay;
      latestQuotes[symbol] = {
        price: latestBar.close,
        prevClose: prevDay.close,
        time: latestBar.time,
      };
    } else if (last1mBar) {
      latestQuotes[symbol] = {
        price: last1mBar.close,
        prevClose: last1mBar.open,
        time: last1mBar.time,
      };
    }

    datasets.push({
      symbol: cfg.symbol,
      source: cfg.source,
      sourceSymbol: cfg.sourceSymbol,
      priceType: cfg.priceType,
      note: `${cfg.note} · Static GitHub Pages Snapshot`,
      minTs: summary?.minTs ?? nowSec - 365 * 86400,
      maxTs: summary?.maxTs ?? nowSec,
      barCount: Math.max(summary?.symBars ?? 0, 1),
      issueCount: 0,
      issueCounts: {},
      syncedAt: nowSec,
      isReal: true as const,
    });
  }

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

  const manifestPayload = JSON.stringify({
    dbExists: false,
    dbBytes: totalBytes,
    datasets,
    catalog,
    syncRunning: false,
    latestQuotes,
    generatedAt: new Date().toISOString(),
  });
  fs.writeFileSync(path.join(OUT_DIR, 'datasets.json'), manifestPayload, 'utf8');
  totalBytes += Buffer.byteLength(manifestPayload, 'utf8');

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  const wasmStats = getEngineStats();
  console.log(
    `[export-static] Done in ${elapsedSec}s (${effectiveMode}, ${incrementalHits} delta merges, ${
      wasmStats.ready ? `${wasmStats.opsCount} Rust WASM ops` : 'JS mode'
    }): ${datasets.length} symbols, ${totalBars.toLocaleString()} bars, ${(
      totalBytes /
      (1024 * 1024)
    ).toFixed(2)} MB`
  );
}

const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] != null &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  void exportAll().catch((err) => {
    console.error('[export-static] Fatal error:', err);
    process.exit(1);
  });
}
