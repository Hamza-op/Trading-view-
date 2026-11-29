import test from 'node:test';
import assert from 'node:assert/strict';
import { getChartCandles } from '../data/historicalGenerator';
import { calcMarketStructure, calcRSI } from '../indicators/calculations';
import {
  calcCRTRanges,
  calcICTConcepts,
  calcLITInducement,
  calcMSNR,
  calcSMCZones,
} from '../indicators/priceAction';
import { computeFRVP, computeAnchoredVWAP } from '../drawings/math';
import { toHeikinAshi, toRenko } from '../chart/transforms';
import {
  closePositionPartialOrFull,
  createMarketPosition,
  createPendingOrder,
  getDefaultFriction,
  processBarForBroker,
} from './broker';
import { computePerformanceAnalytics } from './analytics';
import { BUILT_IN_STRATEGIES, runAutomatedStrategy } from './strategyRunner';

test('paper broker triggers pending limit order, executes partial close, and hits take profit', () => {
  const friction = { spreadPips: 0, commissionPerLot: 0, slippagePips: 0 };
  const limitBuy = createPendingOrder({
    symbol: 'OANDA:XAUUSD',
    side: 'buy',
    type: 'limit',
    entryPrice: 2650,
    stopLoss: 2645,
    takeProfit: 2660,
    lots: 1.0,
    time: 1000,
    timeframe: '15m',
  });

  // Bar 1 dips to 2649 -> triggers limit buy at 2650
  const step1 = processBarForBroker({
    symbol: 'OANDA:XAUUSD',
    bar: { time: 1900, open: 2652, high: 2654, low: 2649, close: 2653, volume: 100 },
    pendingOrders: [limitBuy],
    positions: [],
    friction,
  });
  assert.equal(step1.pendingOrders.length, 0);
  assert.equal(step1.positions.length, 1);
  assert.equal(step1.positions[0].entryPrice, 2650);

  // Close 50% partial at 2655 (+$500 gross on 0.5 lots -> +$250)
  const partial = closePositionPartialOrFull({
    position: step1.positions[0],
    exitMidPrice: 2655,
    exitTime: 2800,
    fraction: 0.5,
    reason: 'partial',
    friction,
  });
  assert.equal(partial.closedTrade.lots, 0.5);
  assert.equal(partial.closedTrade.pnlUsd, 250);
  assert.equal(partial.remainingPosition?.lots, 0.5);

  // Bar 2 hits TP 2660 on remaining 0.5 lots (+$500)
  const step2 = processBarForBroker({
    symbol: 'OANDA:XAUUSD',
    bar: { time: 3700, open: 2656, high: 2661, low: 2655, close: 2660, volume: 120 },
    pendingOrders: [],
    positions: [partial.remainingPosition!],
    friction,
  });
  assert.equal(step2.positions.length, 0);
  assert.equal(step2.newlyClosed.length, 1);
  assert.equal(step2.newlyClosed[0].exitReason, 'tp');
  assert.equal(step2.newlyClosed[0].pnlUsd, 500);
});

test('all 10 built-in automated strategies (incl. MSNR, SMC, ICT, CRT, LIT & Hybrid Mix) execute cleanly', () => {
  const candles = getChartCandles('OANDA:XAUUSD', '15m');
  assert.ok(candles.length >= 200);
  assert.equal(BUILT_IN_STRATEGIES.length, 10);

  for (const strat of BUILT_IN_STRATEGIES) {
    const { result, error } = runAutomatedStrategy({
      strategy: strat,
      symbol: 'OANDA:XAUUSD',
      timeframe: '15m',
      candles,
      startingBalance: 10000,
      friction: getDefaultFriction('OANDA:XAUUSD'),
    });
    assert.equal(error, undefined, `Strategy ${strat.name} should run without error`);
    assert.ok(Array.isArray(result.trades));
    assert.ok(result.trades.length > 0, `Strategy ${strat.name} should trigger at least 1 trade on 15m XAU/USD`);
    const analytics = computePerformanceAnalytics(result.trades, 10000);
    assert.ok(Number.isFinite(analytics.netProfitUsd));
    assert.ok(analytics.equityCurve.length === result.trades.length + 1);
  }
});

test('indicators, FRVP, Anchored VWAP, Heikin Ashi, and Renko produce valid finite data', () => {
  const candles = getChartCandles('BTCUSD', '15m');
  const { rsi } = calcRSI(candles, 14, 14);
  assert.ok(rsi.length > 50);
  assert.ok(rsi.every((r) => r.value >= 0 && r.value <= 100));

  const ms = calcMarketStructure(candles, 5);
  assert.ok(ms.swings.length > 0);

  const frvp = computeFRVP(candles, candles[10].time, candles[120].time, 24);
  assert.ok(frvp != null);
  assert.ok(frvp!.vahPrice >= frvp!.pocPrice && frvp!.pocPrice >= frvp!.valPrice);

  const avwap = computeAnchoredVWAP(candles, candles[20].time);
  assert.equal(avwap.length, candles.length - 20);

  const ha = toHeikinAshi(candles);
  assert.equal(ha.length, candles.length);

  const renko = toRenko(candles, 0);
  assert.ok(renko.length > 5);

  // Price Action Overlays: MSNR, SMC, ICT, CRT, LIT
  const msnr = calcMSNR(candles, 4, 10);
  assert.ok(msnr.length > 0, 'MSNR should detect fresh A/V body levels or QML');

  const smc = calcSMCZones(candles, 80);
  assert.ok(smc.dealingRange != null, 'SMC should compute 50% Premium/Discount dealing range');
  assert.ok(smc.orderBlocks.length + smc.fvgs.length > 0, 'SMC should detect OB or FVG zones');

  const ict = calcICTConcepts(candles);
  assert.ok(ict.midnightOpens.length > 0, 'ICT should compute Daily Midnight Open (PO3)');
  assert.ok(ict.oteZone != null, 'ICT should compute 0.618-0.79 OTE golden pocket');

  const crt = calcCRTRanges(candles, 1.35);
  assert.ok(crt.length > 0, 'CRT should identify significant reference candle ranges');

  const lit = calcLITInducement(candles, 3);
  assert.ok(lit.length > 0, 'LIT should detect internal inducement (IDM) and Extreme POI');
});
