# QuantReplay Real 3-Year Market Data Plan

## 1. Verified Source Facts

### SQLite Store
- `better-sqlite3` (v12+) installed cleanly on Node `v22.23.5` and verified in-memory.
- Database location: `data/market.db` (gitignored, WAL mode for sync, opened read-only by `server.ts`).
- Tables: `candles_1m (symbol, ts, o, h, l, c, v) WITHOUT ROWID`, `datasets`, `data_issues`.

### Binance Public Data (`BTCUSD` -> `BTCUSDT` spot)
- Verified monthly archive URL:
  `https://data.binance.vision/data/spot/monthly/klines/BTCUSDT/1m/BTCUSDT-1m-YYYY-MM.zip` (+ `.CHECKSUM`, HTTP 200 verified).
- Verified daily archive URL (current incomplete month):
  `https://data.binance.vision/data/spot/daily/klines/BTCUSDT/1m/BTCUSDT-1m-YYYY-MM-DD.zip` (+ `.CHECKSUM`, HTTP 200 verified).
- Verified REST fallback for partial current day: `https://api.binance.com/api/v3/klines`.
- Timestamp normalization: 16-digit open times (microseconds, from 2025-01-01 onward) are divided by `1_000_000`; 13-digit open times (milliseconds) are divided by `1_000`. All timestamps stored as integer UTC seconds.

### Dukascopy (`dukascopy-node`, bid prices, 1m bars)
Verified from `dukascopy-node` (`Instrument` & `instrumentMetaData` & `defaultConfig`):
- `OANDA:XAUUSD` -> `xauusd` (`XAU/USD`, minute candles since 2003-05-05)
- `EURUSD` -> `eurusd` (`EUR/USD`, minute candles since 2003-05-04)
- `USDJPY` -> `usdjpy` (`USD/JPY`, minute candles since 2003-05-04)
- `USTEC` -> `usatechidxusd` (`USATECH.IDX/USD`, US 100 Tech Index, minute candles since 2011-09-18)
- `DE30` -> `deuidxeur` (`DEU.IDX/EUR`, Germany 40 Index, quoted in EUR, minute candles since 2013-09-30)

Verified `getHistoricalRates` options:
- `instrument`: instrument id above
- `dates`: `{ from: Date, to: Date }`
- `timeframe`: `'m1'`
- `priceType`: `'bid'`
- `volumes`: `true`
- `format`: `'json'`
- `batchSize`: `10`, `pauseBetweenBatchesMs`: `1000`, `retryCount`: `3`, `pauseBetweenRetriesMs`: `1500`
- `useCache`: `true`, `cacheFolderPath`: `data/raw/dukascopy`

> **Environment note**: Cloud datacenter IPs (such as hosted container previews) may receive HTTP 403/429 from Dukascopy's WAF (`jetta.dukascopy.com` / `datafeed.dukascopy.com`). No data is ever fabricated or interpolated when a download fails; running `npm run data:sync` from a residential/local machine fetches all 5 Dukascopy instruments cleanly into `data/market.db`.

## 2. Files to Add
- `docs/DATA_PLAN.md`
- `scripts/data/db.ts`
- `scripts/data/sources/binance.ts`
- `scripts/data/sources/dukascopy.ts`
- `scripts/data/sync.ts`
- `scripts/data/verify.ts`
- `scripts/data/status.ts`
- `data/README.md` and generated `data/manifest.json`
- `server/marketApi.ts`
- `src/data/marketClient.ts`
- `src/components/DataManagerModal.tsx`
- `src/components/ShortcutsModal.tsx`
- `src/components/ConfirmDialog.tsx`
- `src/backtest/strategyWorker.ts`
- `.github/workflows/ci.yml`
- `README.md`

## 3. Files to Change
- `.gitignore`, `package.json`, `tsconfig.json`, `vite.config.ts`, `metadata.json`
- `server.ts`
- `src/data/types.ts`, `src/data/db.ts`, `src/data/instruments.ts`, `src/data/historicalGenerator.ts`, `src/data/mtf.test.ts`
- `src/backtest/broker.ts`, `src/backtest/analytics.ts`, `src/backtest/strategyRunner.ts`, `src/backtest/engine.test.ts`
- `src/store/useTradingStore.ts`
- `src/chart/ChartViewport.tsx`
- `src/components/TopToolbar.tsx`, `src/components/ReplayBar.tsx`, `src/components/BottomDrawer.tsx`, `src/components/OrderPanel.tsx`, `src/components/RightSidebar.tsx`, `src/components/Modals.tsx`
- `src/App.tsx`, `src/index.css`

## 4. Client Window-Loading Strategy
- On boot, the client queries `GET /api/datasets` to obtain real dataset bounds (`minTs`, `maxTs`, `syncedAt`, `source`, `priceType`, `barCount`, `issueCount`).
- Chart panes request aggregated windows via `GET /api/candles?symbol=&tf=&asOf=&limit=` (and `GET /api/candles/range?symbol=&tf=&from=&to=` when scrolling left). Previous candles remain rendered while a thin top progress bar indicates loading.
- During Bar Replay, execution bars (raw 1m) are prefetched in UTC day chunks via `GET /api/exec-bars?symbol=&from=&to=` and stored in IndexedDB `history_chunks` keyed by `v5:1m:<symbol>:<dayStart>:<syncedAt>` as packed Float64 buffers. Playing at 25x reads from the prefetched in-memory/IDB day cache so requests stay well below 1 per 10 steps.
- Weekend/closure skipping calls `GET /api/next-bar?symbol=&after=`.
- If a symbol has no real dataset in `data/market.db`, the client never mixes synthetic and real bars; explicit Demo Mode uses the local generator and renders an amber `SYNTHETIC (demo)` badge on every chart and toolbar.
