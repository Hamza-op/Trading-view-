# AGENT_PROMPT.md — Real 3-year market data, replay integrity and UI upgrades for QuantReplay

Paste this whole file to your coding agent, or save it in the repo root and say:
"Follow AGENT_PROMPT.md phase by phase. Stop after each phase and report."

---

## 0. Ground rules (read first)

- Repo: `Hamza-op/Trading-view-` (QuantReplay). Stack: Vite + React 19 + TypeScript, Zustand store, Tailwind v4, `lightweight-charts` v5, Express + `ws` in `server.ts`, run with `tsx`. Lockfile is `bun.lock`.
- Main goal of the app: **manual backtesting with Bar Replay** on real old data and real new data, so the owner can test their own trading skill. Everything below serves that.
- Work in the phases below, in order. Make one commit per phase. After each phase run `npx tsc --noEmit` and the tests, fix failures, then report.
- Change only what a phase asks. Do not rewrite unrelated files. Do not reformat files you are not editing.
- **Never invent, interpolate, smooth or "repair" market data.** If data is missing, record the gap and report it.
- Do not add dependencies other than the ones allowed in Phase 1. If you need another, stop and ask.
- If a fact in this file turns out wrong (an instrument id, a URL, an option name), stop, say what you found, and propose the fix. Do not guess.
- No secrets in the repo. Neither data source below needs an API key.

---

## 1. What is wrong today (context)

- Only daily bars (about 3 years) and hourly bars (Yahoo about 730 days, Binance about 83 days) are real. 1m, 3m, 5m and 15m bars are **generated** by `src/data/historicalGenerator.ts` from a seeded random generator. Results on those bars are not evidence about the owner's edge.
- Yahoo symbols are the wrong instruments: `GC=F` is gold futures (not spot XAUUSD) and `^NDX` is the index (not the USTEC CFD).
- Time bounds are hardcoded: `DATASET_END_TIME` (2026-11-27 20:00 UTC) and `DATASET_START_TIME` in `historicalGenerator.ts`.
- The WebSocket "live" ticks in `server.ts` are a random walk from hardcoded prices. They are not market data.
- Replay has hindsight loopholes (Step Backward keeps trades; reset deletes the run; drawings are global).
- Fills ignore gaps and slippage on SL/TP, and commission is charged at 1.5 times the setting.

---

## 2. Decisions already made (do not re-litigate)

1. **Store:** one SQLite file at `data/market.db`, holding **real 1-minute bars** for the 6 symbols, last 3 years. Higher timeframes are aggregated from 1m on request.
2. **Git:** the DB file and raw downloads are **gitignored**. Commit only the sync scripts, `data/manifest.json` (coverage summary) and `data/README.md`. Reason: the repo is public, and these data sources are for personal use, so the data must not be republished.
3. **Time:** all timestamps are UTC **seconds** (integer). A 1m bar's `ts` is its open time. This matches the existing `Candle.time` and the convention tested in `src/data/mtf.test.ts`: a bar is visible at replay time `T` when `ts <= T`.
4. **Prices:** use **bid** prices for Dukascopy data. Spread and commission come from the existing friction settings, not from the data.
5. **Sources** (all free, no key):

| App symbol (`SymbolId`) | Source | Source instrument | Notes |
| --- | --- | --- | --- |
| `BTCUSD` | Binance public data | `BTCUSDT` spot | USDT, not USD. Say so in the UI. |
| `OANDA:XAUUSD` | Dukascopy | XAU/USD | Spot gold. Replaces Yahoo `GC=F`. |
| `EURUSD` | Dukascopy | EUR/USD | |
| `USDJPY` | Dukascopy | USD/JPY | |
| `USTEC` | Dukascopy | US Tech 100 index CFD | **Verify the id** from the package's instrument list. |
| `DE30` | Dukascopy | Germany 40 index CFD | **Verify the id**. Quoted in EUR. |

6. **Verified facts** (from Binance's public-data README): monthly zips live under `https://data.binance.vision/data/spot/monthly/klines/<SYMBOL>/<INTERVAL>/<SYMBOL>-<INTERVAL>-<YYYY>-<MM>.zip`, each with a `.CHECKSUM` file beside it. **Spot timestamps from 2025-01-01 onward are in microseconds**, earlier ones in milliseconds. CSV columns: open time, open, high, low, close, volume, close time, quote volume, trades, taker buy base, taker buy quote, ignore.
7. **To verify before coding** (not confirmed): the `dukascopy-node` option names (timeframe `m1`, price type bid/ask, volumes, batch size, retry), its exact instrument ids for US Tech 100 and Germany 40, and its request rate limits. Daily Binance files under `data/spot/daily/klines/...` (confirm the path).
8. **Size estimate** (mine, check it): roughly 6 to 7 million 1m bars in total, so a DB of about 300 to 500 MB.

---

## 3. Phase 0 — Read and plan (no code changes)

Read: `server.ts`, `src/data/historicalGenerator.ts`, `src/data/dataFeedAdapter.ts`, `src/data/db.ts`, `src/data/types.ts`, `src/data/instruments.ts`, `src/data/mtf.test.ts`, `src/backtest/broker.ts`, `src/backtest/engine.test.ts`, `src/store/useTradingStore.ts` (replay and broker sections), `src/components/ReplayBar.tsx`, `src/components/TopToolbar.tsx`, `src/components/BottomDrawer.tsx`, `src/chart/ChartViewport.tsx` (the data-loading effects only).

Write a short plan in `docs/DATA_PLAN.md`: files to add, files to change, how the client will load windows of 1m data, and any open questions. Stop and wait if there are open questions.

---

## 4. Phase 1 — Real data store and sync scripts

**Add dependencies (only these):** `better-sqlite3` (and its types), `dukascopy-node`, `fflate` (for Binance zips). If `better-sqlite3` fails to install on the owner's machine, fall back to Node's built-in `node:sqlite` and say so.

**Files to add**
- `scripts/data/db.ts` — opens `data/market.db`, creates tables, shared helpers.
- `scripts/data/sync.ts` — CLI entry. Flags: `--symbol <id|all>`, `--from`, `--to`, `--years 3`, `--resume`.
- `scripts/data/sources/binance.ts`, `scripts/data/sources/dukascopy.ts`
- `scripts/data/verify.ts` — integrity report.
- `scripts/data/status.ts` — prints coverage per symbol.
- `data/README.md`, `data/manifest.json` (generated), `.gitignore` entries: `data/*.db`, `data/*.db-*`, `data/raw/`.
- `package.json` scripts (cross-platform, no `rm -rf`, no bash-only syntax): `data:sync`, `data:status`, `data:verify`.

**Schema**
```sql
CREATE TABLE IF NOT EXISTS candles_1m (
  symbol TEXT NOT NULL,
  ts     INTEGER NOT NULL,      -- UTC seconds, bar open time
  o REAL NOT NULL, h REAL NOT NULL, l REAL NOT NULL, c REAL NOT NULL,
  v REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (symbol, ts)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS datasets (
  symbol TEXT PRIMARY KEY,
  source TEXT NOT NULL,          -- 'binance' | 'dukascopy'
  source_symbol TEXT NOT NULL,
  price_type TEXT NOT NULL,      -- 'spot' | 'bid'
  min_ts INTEGER, max_ts INTEGER, bar_count INTEGER,
  synced_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS data_issues (
  symbol TEXT NOT NULL, ts INTEGER, kind TEXT NOT NULL, detail TEXT
);
```

**Sync behaviour**
1. Range: `to` = start of today UTC, `from` = `to` minus 3 years. Re-running extends the range forward to the latest complete UTC day (incremental sync). It must **never** refetch data already stored unless `--force`.
2. Binance: download monthly zips for full months, daily zips for the current month, and the REST klines endpoint only for the last partial day. Verify each zip against its `.CHECKSUM`. **Normalise timestamps**: if the open time has 16 digits (microseconds), divide by 1,000,000; if 13 digits (milliseconds), divide by 1,000. Store seconds.
3. Dukascopy: use `dukascopy-node` for 1m bars, bid prices. Fetch in month-sized batches with a small delay between requests. Save raw downloads under `data/raw/` so a failed run can resume.
4. Insert in transactions of about 50,000 rows with `INSERT OR IGNORE`. The sync must be **idempotent**: running it twice leaves the row count unchanged.
5. Validation on every row: integer `ts`, finite values, `o,h,l,c > 0`, `h >= max(o,c,l)`, `l <= min(o,c,h)`, `v >= 0`. Rows that fail go to `data_issues` and are **not inserted**. Do not clamp or repair them.
6. After each symbol, write `data_issues` rows for: gaps longer than 5 minutes during normal trading hours (weekends and known closures are expected, so keep the rule simple and documented), and single-bar moves above 5% for FX and gold (flag, do not delete).
7. Regenerate `data/manifest.json`: per symbol, source, price type, first and last bar, bar count, issue counts, sync time. This file is committed.
8. Print a clear summary at the end and exit non-zero if any symbol failed.

---

## 5. Phase 2 — Server API (read from the DB)

Add to `server.ts` (or a new `server/marketApi.ts` imported by it). Open the DB **read-only** in the server. Keep the existing routes working until Phase 3 replaces their callers.

| Route | Purpose |
| --- | --- |
| `GET /api/datasets` | Per symbol: source, price type, first and last bar, bar count, issue counts, synced_at, `isReal: true`. Empty list if the DB is missing. |
| `GET /api/candles?symbol=&tf=&asOf=&limit=` | The last `limit` candles for timeframe `tf` ending at the bucket that contains `asOf` (default: latest bar). **No look-ahead:** the last candle is built only from 1m bars with `ts <= asOf`. |
| `GET /api/candles/range?symbol=&tf=&from=&to=` | Candles between two times for scrolling left, capped at 5,000 rows. |
| `GET /api/exec-bars?symbol=&from=&to=` | Raw 1m bars with `from < ts <= to`, same semantics as `getReplayExecutionBars`. Cap 20,000 rows. |
| `GET /api/next-bar?symbol=&after=` | The first 1m bar timestamp after `after`. Used to skip weekends and closures. |

Rules:
- Timeframes: `1m,3m,5m,15m,1H,4H,1D,1W,1M` (the existing `Timeframe` type). Aggregate with open = first, close = last, high = max, low = min, volume = sum. Buckets are UTC-aligned: `floor(ts / tfSec) * tfSec` for intraday and `1D`; weeks start Monday 00:00 UTC; months start on the 1st 00:00 UTC.
- Every response includes `meta: { symbol, source, priceType, isReal, tf, asOf }`.
- Validate and whitelist all query parameters. Parameterised SQL only. Return JSON errors with a clear message and the right status (400 bad input, 404 unknown symbol, 503 if `data/market.db` is missing, with the text "Run `npm run data:sync`").
- Add `Cache-Control` for ranges that end before the latest synced bar (immutable history).
- Replace the Yahoo and Binance history routes with the DB path. Keep `/api/feed/binance` only if something else still calls it.
- Delete the random-walk ticker, or keep it **only** if clearly labelled simulated and off by default. Do not present it as market data.

---

## 6. Phase 3 — Wire the client to the real data

1. `historicalGenerator.ts` currently builds the 1m base and aggregates in the browser. Replace its data source with the API above. Keep `aggregateCandlesNoLookAhead` as a tested pure function, and keep `getChartCandles` as the single entry point so call sites do not change.
2. Do **not** load 3 years of 1m bars into the browser (about 1.5 million bars per symbol). Load windows: a chart request goes to `/api/candles` with `asOf`, execution bars go to `/api/exec-bars` in day-sized chunks that are prefetched ahead of the replay cursor. Playback at 25x must not make one request per step.
3. Cache day chunks of 1m bars in the existing IndexedDB `history_chunks` store (`src/data/db.ts`, packed Float64 buffers). Key by symbol, day and the dataset's `synced_at` so a re-sync invalidates stale chunks. Bump `DB_VERSION` and clear old chunks in the upgrade handler.
4. Replace `DATASET_START_TIME`, `DATASET_END_TIME` and `REPLAY_HISTORY_YEARS` with bounds read from `/api/datasets` (`getDatasetTimeBounds`). Remove every hardcoded date.
5. Replace the weekend-skip logic in `stepReplayForward` (it uses `historicalDataGenerator.getMasterDaily`) with `/api/next-bar`.
6. Keep the generator only as an explicit **demo mode** used when `/api/datasets` is empty. Every bar and every chart must then show a SYNTHETIC badge (see Phase 5). Real and generated bars must never be mixed in one chart.
7. Custom CSV datasets (`customDatasets`, `csvParser.ts`) keep working and show their own badge ("Imported CSV").

---

## 7. Phase 4 — Replay integrity and broker fixes

Small, test-first changes. Add tests in `src/backtest/engine.test.ts` **with non-zero friction**.

1. **Gap-aware fills** in `processBarForBroker`:
   - Stop-loss: if the bar opens beyond the stop, fill at `bar.open`; otherwise at the stop, plus adverse slippage from the friction settings.
   - Take-profit: fill at the limit price, or at `bar.open` if the bar opens beyond it in your favour.
   - Buy limit: fill at `min(entry, bar.open)`; sell limit at `max(entry, bar.open)`. Buy stop: fill at `max(entry, bar.open)` plus slippage; sell stop at `min(entry, bar.open)` minus slippage. Apply half-spread to pending fills too.
2. **Commission**: define `commissionPerLot` as the **round-turn** cost. Charge half at entry and half at exit, so a full round trip equals the configured value. Fix `createMarketPosition`, the pending-fill path and `closePositionPartialOrFull` together, and handle partial closes proportionally.
3. **Step Backward**: remove the button and the ArrowLeft hotkey (`App.tsx`, `ReplayBar.tsx`, `stepReplayBackward` in the store). Replace with nothing. The replay only moves forward.
4. **Reset**: `resetReplaySession` must never delete trades silently. It archives the run first (see Phase 5, Runs) and asks for confirmation.
5. **Sessions**: make `getTradingSession` daylight-saving aware using `Intl.DateTimeFormat` with `Europe/London` and `America/New_York`. Define the sessions in local exchange time (London 08:00 to 16:30, New York 08:00 to 17:00), document the overlap rule, and add tests for a summer and a winter date.
6. **Drawings**: add a `sessionId` to `DrawingObject`. Show only drawings that belong to the current run, and hide any drawing whose points are later than the replay time.
7. **Screenshots**: move `entryScreenshot` and `exitScreenshot` out of the session record into their own IndexedDB store as Blobs keyed by trade id. `persistBrokerState` must stop rewriting them on every close.

---

## 8. Phase 5 — UI work

Match the existing look. Tokens already in the code: page `#131722`, panels `#1E222D`, borders `#2A2E39`, text `#D1D4DC`, muted `#787B86`, accent `#2962FF`, replay timestamp `#FBC02D`, negative `#EF5350`. Fonts: JetBrains Mono for numbers, Plus Jakarta Sans for labels. Use Tailwind classes as the current components do and `lucide-react` icons. Keep the existing `data-testid` values (`replay-bar`, `replay-timestamp`, `replay-date-picker`, `order-panel`) and add new ones for anything you build.

### 8.1 Data Manager (new modal, open from the top toolbar and from the empty state)

```
┌ Market data ───────────────────────────────────────── ✕ ┐
│ Window: 2023-11-29 → 2026-11-28 (UTC)                    │
│                                       [Sync new data] [Verify] │
│ Symbol   Source              Coverage  1m bars  Issues  Last sync │
│ XAUUSD   Dukascopy · bid     ██████████ 1.1M    3       today 06:10 │
│ BTCUSD   Binance · spot USDT ██████████ 1.6M    0       today 06:10 │
│ ...                                                       │
│ [Import CSV…]      Real data only. Imported files are labelled. │
└──────────────────────────────────────────────────────────┘
```
- Reads `/api/datasets`. "Sync new data" calls a small server route that runs the incremental sync and streams progress (server-sent events or polling). Show per-symbol progress and a cancel button.
- Clicking a row's issue count lists the gaps and flagged bars from `data_issues`.
- If the DB is empty or missing: a friendly empty state with the exact command `npm run data:sync` and a "Use demo data" button.

### 8.2 Data provenance badge

- A pill next to the symbol in `TopToolbar` / `SymbolBadge`, and a small one in `ReplayBar`: green **REAL · Dukascopy · 1m**, blue **IMPORTED CSV**, amber **SYNTHETIC (demo)**. Tooltip: source, price type, date range, last sync.
- Strategy Tester: if a run touches synthetic bars, show an amber warning above the results and put "synthetic data" in the result header.

### 8.3 Replay bar changes (`ReplayBar.tsx`)

```
[Select bar] [Date] [Random] [Blind ◐] │ ▶ ⏭ │ Step: [Chart TF ▾] │ 2x ▾ │ bar 1,248 · 14:35 │ ⟲ Save run │ ✕
```
- Remove Step Backward (Phase 4).
- **Step size** dropdown, independent from the chart timeframe: 1m, 5m, 15m, 1H, or "Chart TF" (default). This lets the owner watch a 4H candle form one minute at a time, as TradingView's replay allows. Playback and Step Forward use it.
- **Blind mode** toggle (details in 8.4).
- Show a **bar counter** ("bar 1,248") and time of day, instead of the full date, when blind mode is on.
- Keep the existing speeds, but show a toast the first time a stop or target fills during fast playback, so a fill is never missed.
- The bar already overflows on narrow screens. On phones, collapse secondary buttons into a "…" menu so the primary controls (play, step, speed) stay reachable. Tap targets at least 40px.

### 8.4 Blind mode

- When on: hide `replay-timestamp` and all dates on the time axis, the date picker and the journal's date columns. Keep **time of day** (sessions matter) and show relative bar numbers.
- "Random blind session": pick a random symbol **and** a random start date from the real window that has not been replayed before. Show "Instrument: hidden". Keep a table of replayed windows per symbol (add an IndexedDB store) and exclude them from future random picks.
- Hide the symbol name in the toolbar, watchlist highlight and order panel title until the session ends. Prices stay visible.
- A **Reveal** button (and ending the run) shows the symbol and date range, then writes them to the saved run.

### 8.5 Runs (new bottom-drawer tab)

- Extend the tab type in the store (`'positions' | 'journal' | 'analytics' | 'strategy'`) with `'runs'`. List saved runs: name, symbol (shown after reveal), date range, trade count, net R, win rate, profit factor, max drawdown.
- "Save run & reset" replaces the old reset. It stores trades, notes, screenshots (by reference), settings and the run's drawings, then starts a clean run.
- Select two runs to compare equity curves and key stats side by side. Show the trade count next to every win rate, with an amber note under 30 trades ("too few trades to trust").

### 8.6 Journal and analytics

- Journal row click: jump the replay to that trade's entry, show entry and exit markers and that run's drawings, read-only.
- Add columns and filters: tag, session, hour, direction, MAE and MFE (R and price), time in trade, planned R versus actual R, "followed plan" toggle, mistake tags.
- In `computePerformanceAnalytics` add `byTag`, `byHour`, `byDirection`. Add an R-multiple histogram and a drawdown curve to the Performance tab. Reuse `lightweight-charts` (histogram and area series) or plain SVG; do not add a chart library.
- Order panel: a short pre-trade checklist the owner configures once (for example "HTF bias", "liquidity swept", "RR at least 2"). Store ticked items on the trade so analytics can compare trades that met the checklist with those that did not.

### 8.7 States and polish

- **Loading**: a thin progress bar at the top of each chart pane while a window loads, never a blocking spinner. Keep the previous candles visible.
- **Empty or closed market**: if the owner jumps to a weekend, snap to the next real bar and show a toast saying why.
- **Errors**: server down or DB missing gets an inline banner with a "Retry" button and the sync command, not a blank chart.
- **Shortcuts**: a `?` overlay listing the real hotkeys (Space, right arrow, B, S, Alt+H, Alt+T, Alt+F, Alt+G, Ctrl+K, Ctrl+Z, Ctrl+Y).
- **Contrast**: muted text `#787B86` on `#1E222D` is about 3.8:1, below the 4.5:1 WCAG AA minimum for small text. Use a lighter grey for body text and keep `#787B86` for decorative labels only.
- Add visible `:focus-visible` rings on every button and dropdown in the replay bar and drawers.
- Confirm dialogs for destructive actions (flatten all, delete drawings, delete run).

---

## 9. Phase 6 — Hygiene (do last, small)

- Turn on `"strict": true` in `tsconfig.json` and fix the errors that appear.
- Add `"test": "tsx --test src/**/*.test.ts"` to `package.json` and a GitHub Actions workflow running `tsc --noEmit`, the tests and `vite build`.
- Remove leftovers: `@google/genai`, `GEMINI_API_KEY`, the Gemini capability in `metadata.json`, the AI Studio HMR comments in `vite.config.ts`, unused `motion`. Rename the package from `react-example`. Move `@types/ws` to devDependencies.
- Write a `README.md`: setup, `npm run data:sync`, data sources and their limits, how replay and blind mode work, a screenshot.
- Run strategy code in a Web Worker with a timeout instead of `new Function` on the main thread.

---

## 10. Acceptance tests (all must pass)

**Data**
1. Running `data:sync` twice leaves every row count unchanged.
2. A SQL check finds zero rows violating `h >= max(o,c,l)`, `l <= min(o,c,h)`, `ts` order or duplicates in `candles_1m`.
3. `data:status` shows, for each of the 6 symbols, a first bar within 2 days of the window start and a last bar within 2 days of the window end.
4. Binance rows from 2025 onward have timestamps in seconds (no value above 4,102,444,800).

**API and replay**
5. For 20 random timestamps across all 6 symbols and all 9 timeframes: the last candle from `/api/candles?asOf=` equals the aggregate of the 1m bars with `ts <= asOf`, no candle contains a bar after `asOf`, and times strictly increase.
6. Switching timeframe at the same `asOf` keeps the same last close (extend the existing `mtf.test.ts` case to real data).
7. Stepping forward from the last bar before a weekend lands on the first real bar after it for FX, gold and indices, and never stalls. BTC steps through 24/7.
8. Playing at 25x for 60 seconds makes fewer than one execution-bar request per 10 steps.

**Broker**
9. Buy with stop 100 and a next bar opening at 98 exits at 98 (plus slippage). Sell take-profit gap case mirrors it.
10. Round-trip commission equals the configured `commissionPerLot` exactly, including a 50% partial close.
11. ArrowLeft does nothing in replay. "Save run & reset" creates a run and clears the account; plain reset is not possible without confirmation.
12. London open falls at 07:00 UTC in summer and 08:00 UTC in winter in session classification.

**UI (Playwright or the project's existing e2e approach)**
13. The Data Manager lists 6 symbols with source, coverage and last sync, and shows the empty state when the DB is missing.
14. Every chart shows a REAL, IMPORTED or SYNTHETIC badge. A synthetic chart never appears next to a real badge.
15. With blind mode on, `replay-timestamp` and axis dates are hidden; after Reveal the symbol and range appear in the saved run.
16. Performance: `/api/candles` for 2,000 bars of 15m returns in under 150 ms warm (target, measure it and report the number).

---

## 11. How to report after each phase

1. Files added, changed and deleted (paths only).
2. Commands you ran and their results (typecheck, tests, sync output).
3. What does not work yet or was skipped, and why.
4. Any decision you made that this file did not cover.
5. Numbers: DB size, bars per symbol, sync duration, API timings.

If you are blocked (an instrument id not found, a download refused, a native module fails to build), stop and say so. Do not work around it with generated or interpolated data.
