# Market Data Directory

This directory stores the local SQLite database (`data/market.db`) of real 1-minute OHLCV market bars for QuantReplay and the committed coverage summary (`data/manifest.json`).

## Why `data/market.db` and `data/raw/` are gitignored

Historical market data from Binance Public Data and Dukascopy is downloaded for **personal local backtesting only** and must not be redistributed in a public repository.

## Commands

```bash
# Sync the last 3 years of real 1m bars for all 6 symbols (incremental on re-runs)
npm run data:sync

# Sync a single symbol (e.g. BTCUSD)
npm run data:sync -- --symbol BTCUSD --years 3

# Force a full re-download
npm run data:sync -- --symbol all --force

# Show coverage per symbol
npm run data:status

# Run data integrity verification
npm run data:verify
```

## Instruments & Sources

| App Symbol | Source | Source Instrument | Price Type | Notes |
| --- | --- | --- | --- | --- |
| `BTCUSD` | Binance Public Data | `BTCUSDT` | Spot | Quoted in USDT (not USD); 24/7 |
| `OANDA:XAUUSD` | Dukascopy | `xauusd` | Bid | Spot Gold / USD |
| `EURUSD` | Dukascopy | `eurusd` | Bid | Euro / US Dollar |
| `USDJPY` | Dukascopy | `usdjpy` | Bid | US Dollar / Japanese Yen |
| `USTEC` | Dukascopy | `usatechidxusd` | Bid | US Tech 100 Index CFD |
| `DE30` | Dukascopy | `deuidxeur` | Bid | Germany 40 Index CFD (quoted in EUR) |

## Gap & Anomaly Rules

- Rows failing OHLCV invariants (`ts` integer, finite positive OHLC, `h >= max(o,c,l)`, `l <= min(o,c,h)`, `v >= 0`) are **never inserted or repaired**; they are logged in `data_issues` with `kind = 'invalid_ohlc'`.
- Gaps longer than 5 minutes during normal trading hours are logged with `kind = 'gap'`:
  - `BTCUSD`: 24/7 continuous (any gap > 5 minutes is logged).
  - FX, Gold, Indices: weekends (Friday 21:00 UTC through Sunday 23:00 UTC) and overnight/daily maintenance breaks (21:00–23:05 UTC, or outside EU/US session closures > 6 hours on market holidays) are expected closures; intraday gaps > 5 minutes inside active trading sessions are logged.
- Single-bar moves exceeding 5% (`|c - o| / o > 0.05` or `(h - l) / l > 0.05`) for FX and Gold are flagged with `kind = 'large_move'` (never deleted).
