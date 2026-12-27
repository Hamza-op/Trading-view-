import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INSTRUMENT_LIST,
  INSTRUMENTS,
  calculatePnlUsd,
  calculatePositionSize,
  formatPrice,
  getDisplayTicker,
  getQuoteCurrency,
  getUsdPerPriceUnitPerLot,
  isUsdJpySymbol,
} from './instruments';
import { hasTvScannerMapping } from './tvScanner';
import { BROWSER_DUKASCOPY_SYMBOL_IDS } from './dukascopyBrowser';
import { computeOrderMarginUsd, formatOrderVolumeUnits } from '../backtest/exnessOrderMath';
import { getSmtTwinConfig } from '../indicators/pa/alchemistEntries';
import { ALL_SYMBOLS, SYMBOL_SOURCES } from '../../scripts/data/db';
import { STATIC_SYMBOL_SLUG } from '../../scripts/data/exportStaticSnapshot';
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
  'SAXO:XAUUSD',
  'SAXO:XAGUSD',
  'SAXO:USOIL',
  'SAXO:EURUSD',
  'SAXO:GBPUSD',
  'SAXO:USDJPY',
  'SAXO:AUDUSD',
  'SAXO:NZDUSD',
  'SAXO:USDCAD',
  'SAXO:USDCHF',
  'SAXO:EURGBP',
  'SAXO:US500',
  'SAXO:US30',
  'SAXO:NAS100',
  'SAXO:DE40',
  'SAXO:UK100',
];

test('all 35 instruments (19 existing + 16 SAXO) have specs, source configs, and browser/scanner data mappings', () => {
  assert.equal(INSTRUMENT_LIST.length, 35);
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
      assert.ok(hasTvScannerMapping(sym), `Missing TV scanner mapping for ${sym}`);
    }
  }
  assert.equal(INSTRUMENTS.DE30.ticker, 'DE40');
  assert.equal(INSTRUMENTS['SAXO:XAUUSD'].exchange, 'SAXO');
  assert.equal(INSTRUMENTS['SAXO:GBPUSD'].exchange, 'SAXO');
  assert.equal(INSTRUMENTS['SAXO:NAS100'].ticker, 'NAS100');
});

test('quote currency, P&L unit value, margin, position sizing, JPY inversion, and volume labels work across OANDA and SAXO instruments', () => {
  assert.equal(getQuoteCurrency('USDCAD'), 'CAD');
  assert.equal(getQuoteCurrency('USDCHF'), 'CHF');
  assert.equal(getQuoteCurrency('EURGBP'), 'GBP');
  assert.equal(getQuoteCurrency('UK100'), 'GBP');
  assert.equal(getQuoteCurrency('DE30'), 'EUR');
  assert.equal(getQuoteCurrency('SPY'), 'USD');

  // SAXO quote currencies & JPY inversion
  assert.equal(getQuoteCurrency('SAXO:GBPUSD'), 'USD');
  assert.equal(getQuoteCurrency('SAXO:AUDUSD'), 'USD');
  assert.equal(getQuoteCurrency('SAXO:USDCAD'), 'CAD');
  assert.equal(getQuoteCurrency('SAXO:USDCHF'), 'CHF');
  assert.equal(getQuoteCurrency('SAXO:EURGBP'), 'GBP');
  assert.equal(getQuoteCurrency('SAXO:DE40'), 'EUR');
  assert.equal(getQuoteCurrency('SAXO:UK100'), 'GBP');
  assert.equal(getQuoteCurrency('SAXO:USDJPY', false), 'JPY');
  assert.equal(getQuoteCurrency('SAXO:USDJPY', true), 'USD');
  assert.equal(isUsdJpySymbol('SAXO:USDJPY'), true);
  assert.equal(getDisplayTicker('SAXO:USDJPY', true), 'JPY/USD');
  assert.equal(formatPrice(1 / 159.555, 'SAXO:USDJPY', true), '0.006267');

  // USD-base pairs dynamically convert 100,000 / price for both OANDA and SAXO
  assert.ok(Math.abs(getUsdPerPriceUnitPerLot('USDCAD', 1.4) - 100000 / 1.4) < 0.01);
  assert.ok(Math.abs(getUsdPerPriceUnitPerLot('USDCHF', 0.88) - 100000 / 0.88) < 0.01);
  assert.ok(Math.abs(getUsdPerPriceUnitPerLot('SAXO:USDCAD', 1.4) - 100000 / 1.4) < 0.01);
  assert.ok(Math.abs(getUsdPerPriceUnitPerLot('SAXO:USDJPY', 150) - 100000 / 150) < 0.01);

  // P&L and position sizing parity on SAXO Gold, GBPUSD, and NAS100
  assert.equal(calculatePnlUsd('SAXO:XAUUSD', 'buy', 3650, 3660, 0.5), 500);
  assert.ok(Math.abs(calculatePnlUsd('SAXO:GBPUSD', 'buy', 1.27, 1.275, 1.0) - 500) < 1e-6);
  assert.equal(calculatePnlUsd('SAXO:NAS100', 'sell', 26700, 26650, 0.5), 500);
  const sized = calculatePositionSize({
    symbol: 'SAXO:GBPUSD',
    accountBalance: 10_000,
    riskMode: 'percent',
    riskValue: 1, // $100 risk
    entryPrice: 1.275,
    stopLossPrice: 1.273, // 20 pips -> $200/lot -> 0.50 lot
  });
  assert.equal(sized.lots, 0.5);
  assert.equal(sized.stopDistancePips, 20);

  // Margin for USD-base FX uses contractSize directly: 0.1 lot * 100,000 / 500 = $20
  assert.equal(computeOrderMarginUsd('USDCAD', 0.1, 1.38, 500), 20);
  assert.equal(computeOrderMarginUsd('USDCHF', 0.1, 0.88, 500), 20);
  assert.equal(computeOrderMarginUsd('SAXO:USDJPY', 0.1, 155, 500), 20);
  assert.equal(computeOrderMarginUsd('SAXO:GBPUSD', 0.1, 1.28, 500), 25.6);
  assert.equal(computeOrderMarginUsd('SAXO:UK100', 0.1, 8500, 500), 21.59);
  // Silver: 0.1 lot * 5,000 oz * $32 / 500 = $32
  assert.equal(computeOrderMarginUsd('XAGUSD', 0.1, 32, 500), 32);
  assert.equal(computeOrderMarginUsd('SAXO:XAGUSD', 0.1, 32, 500), 32);
  // Oil: 0.1 lot * 1,000 bbl * $70 / 500 = $14
  assert.equal(computeOrderMarginUsd('USOIL', 0.1, 70, 500), 14);
  assert.equal(computeOrderMarginUsd('SAXO:USOIL', 0.1, 70, 500), 14);
  // ETF: 1 lot * 100 shares * $550 / 100 = $550
  assert.equal(computeOrderMarginUsd('VOO', 1, 550, 100), 550);

  assert.equal(formatOrderVolumeUnits('XAGUSD', 0.1), '500 oz');
  assert.equal(formatOrderVolumeUnits('SAXO:XAUUSD', 0.5), '50 oz');
  assert.equal(formatOrderVolumeUnits('SAXO:GBPUSD', 0.1), '10,000 GBP');
  assert.equal(formatOrderVolumeUnits('SAXO:AUDUSD', 0.25), '25,000 AUD');
  assert.equal(formatOrderVolumeUnits('USOIL', 0.5), '500 bbl');
  assert.equal(formatOrderVolumeUnits('SAXO:USOIL', 0.5), '500 bbl');
  assert.equal(formatOrderVolumeUnits('VOO', 0.5), '50 shares');
  assert.equal(formatOrderVolumeUnits('AGG', 1), '100 shares');

  // SMT twins for Saxo stay inside Saxo namespace
  assert.equal(getSmtTwinConfig('SAXO:XAUUSD')?.twin, 'SAXO:XAGUSD');
  assert.equal(getSmtTwinConfig('SAXO:EURUSD')?.twin, 'SAXO:GBPUSD');
  assert.equal(getSmtTwinConfig('SAXO:NAS100')?.twin, 'SAXO:US500');
  assert.equal(getSmtTwinConfig('SAXO:DE40')?.twin, 'SAXO:UK100');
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

test('all 35 symbols map cleanly to static snapshot slugs with deduplicated shared archives', () => {
  assert.equal(ALL_SYMBOLS.length, 35);
  assert.equal(INSTRUMENT_LIST.length, 35);
  const slugs = new Set<string>();
  for (const sym of ALL_SYMBOLS) {
    assert.ok(INSTRUMENTS[sym], `Missing instrument spec for ${sym}`);
    const slug = STATIC_SYMBOL_SLUG[sym];
    assert.ok(typeof slug === 'string' && slug.length > 0, `Missing STATIC_SYMBOL_SLUG for ${sym}`);
    slugs.add(slug);
  }
  // 19 base markets + 2 net-new Saxo-only archives (gbpusd, audusd) = 21 unique static directories
  assert.equal(slugs.size, 21);
  assert.equal(STATIC_SYMBOL_SLUG['SAXO:XAUUSD'], STATIC_SYMBOL_SLUG['OANDA:XAUUSD']);
  assert.equal(STATIC_SYMBOL_SLUG['SAXO:NAS100'], STATIC_SYMBOL_SLUG['USTEC']);
  assert.equal(STATIC_SYMBOL_SLUG['SAXO:DE40'], STATIC_SYMBOL_SLUG['DE30']);
  assert.equal(STATIC_SYMBOL_SLUG['SAXO:GBPUSD'], 'gbpusd');
  assert.equal(STATIC_SYMBOL_SLUG['SAXO:AUDUSD'], 'audusd');
});

