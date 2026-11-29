import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ALL_SYMBOLS, SYMBOL_SOURCES } from './db.ts';
import { fetchLiveCandlesForSymbol, type LiveCandleBar } from '../../server/liveMarketFeed.ts';
import { fetchTvScannerQuotes } from '../../src/data/tvScanner.ts';
import type { SymbolId, Timeframe } from '../../src/data/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUT_DIR = path.resolve(__dirname, '../../public/market-data');

export const STATIC_SYMBOL_SLUG: Record<SymbolId, string> = {
  BTCUSD: 'btcusd',
  'OANDA:XAUUSD': 'xauusd',
  EURUSD: 'eurusd',
  USDJPY: 'usdjpy',
  USTEC: 'ustec',
  DE30: 'de30',
};

const EXPORT_TIMEFRAMES: Array<{ tf: Timeframe; btcLimit: number; otherLimit: number }> = [
  { tf: '1m', btcLimit: 1000, otherLimit: 2500 },
  { tf: '5m', btcLimit: 1000, otherLimit: 2500 },
  { tf: '15m', btcLimit: 1000, otherLimit: 2000 },
  { tf: '30m', btcLimit: 1000, otherLimit: 1000 },
  { tf: '1H', btcLimit: 1000, otherLimit: 2500 },
  { tf: '4H', btcLimit: 1000, otherLimit: 2500 },
  { tf: '1D', btcLimit: 1000, otherLimit: 1200 },
  { tf: '1W', btcLimit: 300, otherLimit: 300 },
  { tf: '1M', btcLimit: 120, otherLimit: 120 },
];

type CompactTuple = [number, number, number, number, number, number];

function toTuples(bars: LiveCandleBar[]): CompactTuple[] {
  return bars.map((b) => [
    b.time,
    b.open,
    b.high,
    b.low,
    b.close,
    Number.isFinite(b.volume) ? Number(b.volume.toFixed(4)) : 0,
  ]);
}

async function exportAll(): Promise<void> {
  const startedAt = Date.now();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const nowSec = Math.floor(Date.now() / 1000);
  const datasets: Array<{
    symbol: SymbolId;
    source: 'binance' | 'dukascopy';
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
  }> = [];

  const latestQuotes: Partial<Record<SymbolId, { price: number; prevClose: number; time: number }>> = {};
  const tvQuotes = !process.env.OANDA_API_KEY
    ? await fetchTvScannerQuotes(['OANDA:XAUUSD', 'EURUSD', 'USDJPY', 'DE30'], 0)
    : new Map();
  let totalBars = 0;
  let totalBytes = 0;

  for (const symbol of ALL_SYMBOLS) {
    const cfg = SYMBOL_SOURCES[symbol];
    const slug = STATIC_SYMBOL_SLUG[symbol];
    const symDir = path.join(OUT_DIR, slug);
    fs.mkdirSync(symDir, { recursive: true });

    let minTs: number | null = null;
    let maxTs: number | null = null;
    let symBars = 0;
    let dailyBars: LiveCandleBar[] = [];
    let last1mBar: LiveCandleBar | null = null;

    for (const { tf, btcLimit, otherLimit } of EXPORT_TIMEFRAMES) {
      const limit = symbol === 'BTCUSD' ? btcLimit : otherLimit;
      try {
        const bars = await fetchLiveCandlesForSymbol(symbol, tf, limit);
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
        const outFile = path.join(symDir, `${tf}.json`);
        fs.writeFileSync(outFile, payload, 'utf8');
        totalBytes += Buffer.byteLength(payload, 'utf8');
      } catch (err) {
        console.warn(`[export-static] Warning: failed ${symbol} ${tf}:`, err instanceof Error ? err.message : err);
        fs.writeFileSync(path.join(symDir, `${tf}.json`), '[]', 'utf8');
      }
    }

    // Compute accurate Watchlist latest quote + previous completed UTC day close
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
      minTs: minTs ?? nowSec - 365 * 86400,
      maxTs: maxTs ?? nowSec,
      barCount: Math.max(symBars, 1),
      issueCount: 0,
      issueCounts: {},
      syncedAt: nowSec,
      isReal: true,
    });

    console.log(
      `[export-static] ${symbol.padEnd(13)} ${String(symBars).padStart(6)} bars | ${
        minTs ? new Date(minTs * 1000).toISOString().slice(0, 10) : 'n/a'
      } -> ${maxTs ? new Date(maxTs * 1000).toISOString().slice(0, 16) : 'n/a'}`
    );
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
  console.log(
    `[export-static] Done in ${elapsedSec}s: ${datasets.length} symbols, ${totalBars.toLocaleString()} bars, ${(
      totalBytes /
      (1024 * 1024)
    ).toFixed(2)} MB`
  );
}

void exportAll().catch((err) => {
  console.error('[export-static] Fatal error:', err);
  process.exit(1);
});
