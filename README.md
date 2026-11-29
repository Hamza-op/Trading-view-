# QuantReplay

Personal historical charting, Bar Replay, Blind Mode, paper trading broker, and strategy backtesting platform backed by a real local SQLite 1-minute market database.

## Quick Start

```bash
npm install
npm run data:sync -- --symbol BTCUSD --years 3   # or `npm run data:sync` for all 6 instruments
npm run data:verify
npm run dev
```

Open `http://localhost:3000`.

## Market Data Pipeline

All real market data is stored locally in `data/market.db` (SQLite, WAL mode, git-ignored) with integrity diagnostics in `data/manifest.json`.

| App Symbol | Provider | Source Symbol | Price Type | Notes |
| --- | --- | --- | --- | --- |
| `BTCUSD` | Binance Spot Vision + REST | `BTCUSDT` | Spot (USDT) | 24/7; 1m historical ZIPs + REST tail |
| `OANDA:XAUUSD` | Dukascopy | `xauusd` | Bid | Real 1m bid OHLCV; ask modeled via spread |
| `EURUSD` | Dukascopy | `eurusd` | Bid | Real 1m bid OHLCV; ask modeled via spread |
| `USDJPY` | Dukascopy | `usdjpy` | Bid | Real 1m bid OHLCV; ask modeled via spread |
| `USTEC` | Dukascopy | `usatechidxusd` | Bid | Nasdaq-100 CFD proxy |
| `DE30` | Dukascopy | `deuidxeur` | Bid | DAX-40 CFD proxy |

### CLI Scripts

- `npm run data:sync` — Download/update 3 years of real 1-minute candles into `data/market.db` (idempotent, resumable, incremental). Supports `--symbol <SYMBOL>` and `--years <N>`.
- `npm run data:status` — Print per-symbol date ranges, bar counts, issue counts, and DB size.
- `npm run data:verify` — Audit OHLC invariants (`low <= open,close <= high`), 60-second timestamp alignment, and monotonic ordering.

### Data Provenance & Integrity Rules

- QuantReplay **never** fabricates, interpolates, or fills missing real candles.
- If a symbol has not been synced to `data/market.db`, the chart displays an honest prompt to sync or import CSV — never silent synthetic candles.
- Synthetic demo data is strictly opt-in via **Demo Mode** inside the Data Manager and always labeled with an amber `SYNTHETIC` badge.

## Bar Replay, Blind Mode & Paper Broker

- **Forward-Only Replay**: Stepping backward is intentionally disabled to preserve backtesting integrity. Select step size (`Chart TF`, `1m`, `5m`, `15m`, `1H`) and step forward with `→` or `Space`.
- **No Look-Ahead MTF Aggregation**: Higher timeframes (`5m`, `15m`, `30m`, `1H`, `4H`, `1D`, `1W`, `1M`) are aggregated in SQLite strictly from `1m` bars with `ts <= asOf`.
- **Blind Mode**: Masks instrument identity, watchlist highlight, watermarks, dates, and journal timestamps until you click **Reveal**.
- **Realistic Broker Model**: Gap-aware SL/TP/limit/stop execution, adverse slippage, half-spread entry/exit, exact 50/50 round-turn commission split (including proportional partial closes), live MAE/MFE tracking, DST-aware trading sessions (`Europe/London` & `America/New_York`), Pre-Trade Checklist, and archived Runs with 2-run equity comparison.
- **Isolated Strategy Tester**: Runs custom JavaScript strategies in a dedicated Web Worker with a 10-second timeout watchdog.

## Testing & Verification

```bash
npx tsc --noEmit
npm test
npm run build
```
