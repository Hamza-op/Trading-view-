import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INSTRUMENT_LIST,
  INSTRUMENTS,
  getQuoteCurrency,
  getUsdPerPriceUnitPerLot,
} from './instruments';
import { TV_SCANNER_TICKERS } from './tvScanner';
import { BROWSER_DUKASCOPY_SYMBOL_IDS } from './dukascopyBrowser';
import { computeOrderMarginUsd, formatOrderVolumeUnits } from '../backtest/exnessOrderMath';
import { SYMBOL_SOURCES } from '../../scripts/data/db';
import { parseYahooChartResponse } from '../../scripts/data/sources/yahoo';
import type { SymbolId } from './types';

const REQUIRED_SYMBOLS: SymbolId[] = [
  'OANDA:XAUUSD',
  'XAGUSD',
  'USOIL',
  'BTCUSD',
  'USTEC',
  'US500',
  'US30',
  'DE30',
  'UK100',
  'SPY',
  'VOO',
  'DIA',
  'AGG',
  'EURUSD',
  'USDJPY',
  'NZDUSD',
  'USDCAD',
  'USDCHF',
  'EURGBP',
];

test('all 19 instruments have specs, source configs, and browser/scanner data mappings', () => {
  assert.equal(INSTRUMENT_LIST.length, 19);
  for (const sym of REQUIRED_SYMBOLS) {
    assert.ok(INSTRUMENTS[sym], `Missing INSTRUMENTS[${sym}]`);
    assert.ok(SYMBOL_SOURCES[sym], `Missing SYMBOL_SOURCES[${sym}]`);
    const cfg = SYMBOL_SOURCES[sym];
    if (cfg.source === 'dukascopy') {
      assert.ok(
        BROWSER_DUKASCOPY_SYMBOL_IDS.includes(sym),
        `Dukascopy symbol ${sym} missing from BROWSER_DUKASCOPY_SYMBOL_IDS`
      );
    }
    if (sym !== 'USTEC') {
      assert.ok(TV_SCANNER_TICKERS[sym], `Missing TV_SCANNER_TICKERS[${sym}]`);
    }
  }
  assert.equal(INSTRUMENTS.DE30.ticker, 'DE40');
});

test('quote currency, P&L unit value, margin, and volume labels work across new asset classes', () => {
  assert.equal(getQuoteCurrency('USDCAD'), 'CAD');
  assert.equal(getQuoteCurrency('USDCHF'), 'CHF');
  assert.equal(getQuoteCurrency('EURGBP'), 'GBP');
  assert.equal(getQuoteCurrency('UK100'), 'GBP');
  assert.equal(getQuoteCurrency('DE30'), 'EUR');
  assert.equal(getQuoteCurrency('SPY'), 'USD');

  // USD-base pairs dynamically convert 100,000 / price
  assert.ok(Math.abs(getUsdPerPriceUnitPerLot('USDCAD', 1.4) - 100000 / 1.4) < 0.01);
  assert.ok(Math.abs(getUsdPerPriceUnitPerLot('USDCHF', 0.88) - 100000 / 0.88) < 0.01);

  // Margin for USD-base FX uses contractSize directly: 0.1 lot * 100,000 / 500 = $20
  assert.equal(computeOrderMarginUsd('USDCAD', 0.1, 1.38, 500), 20);
  assert.equal(computeOrderMarginUsd('USDCHF', 0.1, 0.88, 500), 20);
  // Silver: 0.1 lot * 5,000 oz * $32 / 500 = $32
  assert.equal(computeOrderMarginUsd('XAGUSD', 0.1, 32, 500), 32);
  // Oil: 0.1 lot * 1,000 bbl * $70 / 500 = $14
  assert.equal(computeOrderMarginUsd('USOIL', 0.1, 70, 500), 14);
  // ETF: 1 lot * 100 shares * $550 / 100 = $550
  assert.equal(computeOrderMarginUsd('VOO', 1, 550, 100), 550);

  assert.equal(formatOrderVolumeUnits('XAGUSD', 0.1), '500 oz');
  assert.equal(formatOrderVolumeUnits('USOIL', 0.5), '500 bbl');
  assert.equal(formatOrderVolumeUnits('VOO', 0.5), '50 shares');
  assert.equal(formatOrderVolumeUnits('AGG', 1), '100 shares');
});

test('parseYahooChartResponse parses OHLCV, drops nulls, and deduplicates sorted timestamps', () => {
  const sample = {
    chart: {
      result: [
        {
          timestamp: [1735689600, 1735689660, 1735689660, 1735689720],
          indicators: {
            quote: [
              {
                open: [540.123, 540.5, 540.6, null],
                high: [541.004, 541.2, 541.3, null],
                low: [539.991, 540.1, 540.2, null],
                close: [540.556, 540.9, 541.0, null],
                volume: [12000, 8000, 9500, null],
              },
            ],
          },
        },
      ],
    },
  };
  const bars = parseYahooChartResponse(sample, 2);
  assert.equal(bars.length, 2);
  assert.deepEqual(bars[0], {
    time: 1735689600,
    open: 540.12,
    high: 541.0,
    low: 539.99,
    close: 540.56,
    volume: 12000,
  });
  assert.deepEqual(bars[1], {
    time: 1735689660,
    open: 540.6,
    high: 541.3,
    low: 540.2,
    close: 541.0,
    volume: 9500,
  });
});
