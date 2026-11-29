import fs from 'fs';
import {
  ALL_SYMBOLS,
  DatasetRow,
  MARKET_DB_PATH,
  SYMBOL_SOURCES,
  openMarketDb,
} from './db';

const isMain =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('status.ts') || process.argv[1].endsWith('status.js'));

if (isMain) {
  if (!fs.existsSync(MARKET_DB_PATH)) {
    console.log(`No market database found at ${MARKET_DB_PATH}.`);
    console.log('Run: npm run data:sync');
    process.exit(0);
  }

  const dbBytes = fs.statSync(MARKET_DB_PATH).size;
  const db = openMarketDb({ readonly: true });

  try {
    const rows = db
      .prepare(
        `SELECT symbol, source, source_symbol, price_type, min_ts, max_ts, bar_count, synced_at FROM datasets`
      )
      .all() as DatasetRow[];
    const bySymbol = new Map(rows.map((r) => [r.symbol, r]));
    const issueCountStmt = db.prepare(`SELECT COUNT(*) AS cnt FROM data_issues WHERE symbol = ?`);

    console.log(
      `QuantReplay Market DB Status — ${(dbBytes / (1024 * 1024)).toFixed(2)} MB (${MARKET_DB_PATH})`
    );
    console.log(
      `${'Symbol'.padEnd(14)} ${'Source'.padEnd(16)} ${'Bars'.padStart(10)} ${'First Bar (UTC)'.padEnd(
        22
      )} ${'Last Bar (UTC)'.padEnd(22)} ${'Issues'.padStart(7)}`
    );
    console.log('-'.repeat(96));

    let totalBars = 0;
    for (const sym of ALL_SYMBOLS) {
      const cfg = SYMBOL_SOURCES[sym];
      const row = bySymbol.get(sym);
      const issues = (issueCountStmt.get(sym) as { cnt: number }).cnt;
      totalBars += row?.bar_count ?? 0;

      const srcLabel = `${cfg.source}/${cfg.priceType}`;
      const minStr = row?.min_ts ? new Date(row.min_ts * 1000).toISOString().slice(0, 19) + 'Z' : '—';
      const maxStr = row?.max_ts ? new Date(row.max_ts * 1000).toISOString().slice(0, 19) + 'Z' : '—';

      console.log(
        `${sym.padEnd(14)} ${srcLabel.padEnd(16)} ${String(row?.bar_count ?? 0).padStart(10)} ${minStr.padEnd(
          22
        )} ${maxStr.padEnd(22)} ${String(issues).padStart(7)}`
      );
    }
    console.log('-'.repeat(96));
    console.log(`Total 1m bars: ${totalBars.toLocaleString()}`);
  } finally {
    db.close();
  }
}
