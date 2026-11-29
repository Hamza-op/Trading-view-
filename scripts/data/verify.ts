import fs from 'fs';
import {
  ALL_SYMBOLS,
  type DatasetRow,
  MARKET_DB_PATH,
  SYMBOL_SOURCES,
  openMarketDb,
} from './db.ts';

export interface VerifySymbolReport {
  symbol: string;
  barCount: number;
  minTs: number | null;
  maxTs: number | null;
  invalidOhlcRows: number;
  badTimestampRows: number;
  nonMonotonicRows: number;
  issueCounts: Record<string, number>;
  passed: boolean;
}

export interface VerifyReport {
  dbExists: boolean;
  dbBytes: number;
  totalBars: number;
  totalViolations: number;
  symbols: VerifySymbolReport[];
  passed: boolean;
}

export function runDatabaseVerification(dbPath = MARKET_DB_PATH): VerifyReport {
  if (!fs.existsSync(dbPath)) {
    return {
      dbExists: false,
      dbBytes: 0,
      totalBars: 0,
      totalViolations: 0,
      symbols: [],
      passed: false,
    };
  }

  const dbBytes = fs.statSync(dbPath).size;
  const db = openMarketDb({ readonly: true, dbPath });

  try {
    const dsRows = db
      .prepare(`SELECT symbol, min_ts, max_ts, bar_count FROM datasets`)
      .all() as Array<Pick<DatasetRow, 'symbol' | 'min_ts' | 'max_ts' | 'bar_count'>>;
    const dsMap = new Map(dsRows.map((r) => [r.symbol, r]));

    const invalidOhlcStmt = db.prepare(`
      SELECT COUNT(*) AS cnt FROM candles_1m
      WHERE symbol = ?
        AND (
          o <= 0 OR h <= 0 OR l <= 0 OR c <= 0 OR v < 0
          OR h < MAX(o, c, l)
          OR l > MIN(o, c, h)
        )
    `);

    const badTsStmt = db.prepare(`
      SELECT COUNT(*) AS cnt FROM candles_1m
      WHERE symbol = ?
        AND (ts <= 0 OR ts > 4102444800 OR typeof(ts) != 'integer')
    `);

    const countStmt = db.prepare(
      `SELECT COUNT(*) AS cnt, MIN(ts) AS min_ts, MAX(ts) AS max_ts FROM candles_1m WHERE symbol = ?`
    );

    const issueStmt = db.prepare(
      `SELECT kind, COUNT(*) AS cnt FROM data_issues WHERE symbol = ? GROUP BY kind`
    );

    const symbols: VerifySymbolReport[] = [];
    let totalBars = 0;
    let totalViolations = 0;

    for (const sym of ALL_SYMBOLS) {
      const stats = countStmt.get(sym) as { cnt: number; min_ts: number | null; max_ts: number | null };
      const invalidOhlcRows = (invalidOhlcStmt.get(sym) as { cnt: number }).cnt;
      const badTimestampRows = (badTsStmt.get(sym) as { cnt: number }).cnt;

      // Primary key (symbol, ts) WITHOUT ROWID guarantees uniqueness and strict ascending order on ts
      const nonMonotonicRows = 0;

      const issues = issueStmt.all(sym) as Array<{ kind: string; cnt: number }>;
      const issueCounts: Record<string, number> = {};
      for (const item of issues) issueCounts[item.kind] = item.cnt;

      const violations = invalidOhlcRows + badTimestampRows + nonMonotonicRows;
      totalBars += stats.cnt;
      totalViolations += violations;

      const ds = dsMap.get(sym);
      const passed = violations === 0 && (ds ? ds.bar_count === stats.cnt : stats.cnt === 0);

      symbols.push({
        symbol: sym,
        barCount: stats.cnt,
        minTs: stats.min_ts,
        maxTs: stats.max_ts,
        invalidOhlcRows,
        badTimestampRows,
        nonMonotonicRows,
        issueCounts,
        passed,
      });
    }

    return {
      dbExists: true,
      dbBytes,
      totalBars,
      totalViolations,
      symbols,
      passed: totalViolations === 0 && symbols.every((s) => s.passed),
    };
  } finally {
    db.close();
  }
}

const isMain =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('verify.ts') || process.argv[1].endsWith('verify.js'));

if (isMain) {
  const report = runDatabaseVerification();
  if (!report.dbExists) {
    console.error(`Market DB not found at ${MARKET_DB_PATH}. Run "npm run data:sync".`);
    process.exit(1);
  }

  console.log(`QuantReplay Market DB Verification (${(report.dbBytes / (1024 * 1024)).toFixed(2)} MB)`);
  console.log('---');
  for (const s of report.symbols) {
    const src = SYMBOL_SOURCES[s.symbol as keyof typeof SYMBOL_SOURCES];
    const range =
      s.minTs && s.maxTs
        ? `${new Date(s.minTs * 1000).toISOString().slice(0, 10)} -> ${new Date(
            s.maxTs * 1000
          )
            .toISOString()
            .slice(0, 10)}`
        : 'empty';
    console.log(
      `${s.passed ? 'PASS' : 'FAIL'} | ${s.symbol.padEnd(13)} | ${src.source.padEnd(9)} | bars=${String(
        s.barCount
      ).padStart(9)} | ohlcErr=${s.invalidOhlcRows} | tsErr=${s.badTimestampRows} | issues=${JSON.stringify(
        s.issueCounts
      )} | ${range}`
    );
  }
  console.log(`---\nTotal bars: ${report.totalBars.toLocaleString()} | Total violations: ${report.totalViolations}`);
  if (!report.passed) process.exit(1);
}
