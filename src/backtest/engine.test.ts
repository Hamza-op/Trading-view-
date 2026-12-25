import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCandles } from '../data/testFixtures';
import { getTradingSession } from '../data/instruments';
import { calcRSI } from '../indicators/calculations';
import {
  calcMsnrKeyLevels,
  calcWStrategyCultTraders,
} from '../indicators/priceAction';
import { INDICATOR_CATALOG, createIndicatorInstance } from '../indicators/catalog';
import { Candle } from '../data/types';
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

test('paper broker triggers pending limit order, executes partial close, and hits take profit with non-zero friction', () => {
  const friction = { spreadPips: 1.0, commissionPerLot: 7.0, slippagePips: 0.2 };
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
  // Limit buy at 2650 with 1.0 pip spread (0.10 total / 0.05 half-spread) fills at 2650.05
  assert.equal(step1.positions[0].entryPrice, 2650.05);
  // Entry commission must be exact 50% of round-turn ($3.50 for 1.0 lot)
  assert.equal(step1.positions[0].commissionUsd, 3.5);

  // Close 50% partial at 2655 (exit fill includes half-spread 0.05 + slippage 0.02 = 0.07 adverse)
  const partial = closePositionPartialOrFull({
    position: step1.positions[0],
    exitMidPrice: 2655,
    exitTime: 2800,
    fraction: 0.5,
    reason: 'partial',
    friction,
  });
  assert.equal(partial.closedTrade.lots, 0.5);
  assert.equal(partial.remainingPosition?.lots, 0.5);
  assert.equal(partial.closedTrade.commissionUsd, 3.5, '50% close pays 50% of $7 RT = $3.50');

  // Bar 2 hits TP 2660 on remaining 0.5 lots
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
  assert.equal(step2.newlyClosed[0].commissionUsd, 3.5, 'Remaining 50% close pays $3.50');

  // Acceptance Test 10: Total commission across both 50% partial closes equals EXACTLY lots * commissionPerLot ($7.00)
  const totalCommission = partial.closedTrade.commissionUsd + step2.newlyClosed[0].commissionUsd;
  assert.equal(totalCommission, 7.0);
});

test('Acceptance Test 9: gap-down stop-loss fills at bar.open minus slippage (not resting SL) and gap-up TP fills at bar.open', () => {
  const friction = { spreadPips: 0, commissionPerLot: 6.0, slippagePips: 1.0 }; // 1 pip = 0.10 on XAUUSD
  const longPos = createMarketPosition({
    symbol: 'OANDA:XAUUSD',
    side: 'buy',
    midPrice: 2650,
    time: 1000,
    lots: 1.0,
    stopLoss: 2645,
    takeProfit: 2660,
    timeframe: '15m',
    friction,
  });

  // Bar gaps down at open = 2635 (far below SL = 2645)
  const gapDown = processBarForBroker({
    symbol: 'OANDA:XAUUSD',
    bar: { time: 1900, open: 2635, high: 2638, low: 2632, close: 2636, volume: 100 },
    pendingOrders: [],
    positions: [longPos],
    friction,
  });
  assert.equal(gapDown.positions.length, 0);
  assert.equal(gapDown.newlyClosed.length, 1);
  assert.equal(gapDown.newlyClosed[0].exitReason, 'sl');
  // Fill must be bar.open (2635) - slippage (0.10) = 2634.90, NOT resting SL 2645!
  assert.equal(gapDown.newlyClosed[0].exitPrice, 2634.9);
  // Total commission on full close = exact 1.0 * $6.00
  assert.equal(gapDown.newlyClosed[0].commissionUsd, 6.0);

  // Gap-up take-profit fills at favorable bar.open (2670 > TP 2660)
  const longPos2 = createMarketPosition({
    symbol: 'OANDA:XAUUSD',
    side: 'buy',
    midPrice: 2650,
    time: 1000,
    lots: 1.0,
    stopLoss: 2645,
    takeProfit: 2660,
    timeframe: '15m',
    friction,
  });
  const gapUp = processBarForBroker({
    symbol: 'OANDA:XAUUSD',
    bar: { time: 1900, open: 2670, high: 2672, low: 2668, close: 2671, volume: 100 },
    pendingOrders: [],
    positions: [longPos2],
    friction,
  });
  assert.equal(gapUp.newlyClosed[0].exitReason, 'tp');
  assert.equal(gapUp.newlyClosed[0].exitPrice, 2670);
});

test('broker tracks live MAE/MFE across bars and computes maeR/mfeR & durationSec on close', () => {
  const friction = { spreadPips: 0, commissionPerLot: 0, slippagePips: 0 };
  const pos = createMarketPosition({
    symbol: 'OANDA:XAUUSD',
    side: 'buy',
    midPrice: 2650,
    time: 1000,
    lots: 1.0,
    stopLoss: 2645, // $5 risk per oz
    takeProfit: 2665, // 3R planned
    timeframe: '15m',
    friction,
  });
  assert.equal(pos.plannedR, 3);

  // Bar 1: dips to 2647.5 (-0.5R MAE) and rallies to 2660 (+2R MFE)
  const step1 = processBarForBroker({
    symbol: 'OANDA:XAUUSD',
    bar: { time: 1900, open: 2650, high: 2660, low: 2647.5, close: 2655, volume: 50 },
    pendingOrders: [],
    positions: [pos],
    friction,
  });
  assert.equal(step1.positions.length, 1);
  assert.equal(step1.positions[0].maePrice, 2647.5);
  assert.equal(step1.positions[0].mfePrice, 2660);

  const closed = closePositionPartialOrFull({
    position: step1.positions[0],
    exitMidPrice: 2655,
    exitTime: 2800,
    fraction: 1,
    reason: 'manual',
    friction,
  });
  assert.equal(closed.closedTrade.maeR, -0.5);
  assert.equal(closed.closedTrade.mfeR, 2);
  assert.equal(closed.closedTrade.durationSec, 1800);
});

test('Acceptance Test 12: DST-aware getTradingSession shifts London & NY accurately across summer/winter', () => {
  // Summer (BST = UTC+1): 07:00 UTC is 08:00 London local -> London open!
  const jul15_0700z = Math.floor(Date.UTC(2025, 6, 15, 7, 0, 0) / 1000);
  assert.equal(getTradingSession(jul15_0700z), 'London');

  // Winter (GMT = UTC+0): 07:00 UTC is 07:00 London local -> still Asian!
  const jan15_0700z = Math.floor(Date.UTC(2025, 0, 15, 7, 0, 0) / 1000);
  assert.equal(getTradingSession(jan15_0700z), 'Asian');

  // Winter (GMT = UTC+0): 08:00 UTC is 08:00 London local -> London!
  const jan15_0800z = Math.floor(Date.UTC(2025, 0, 15, 8, 0, 0) / 1000);
  assert.equal(getTradingSession(jan15_0800z), 'London');

  // Summer (EDT = UTC-4): 12:30 UTC is 08:30 New York -> New York!
  const jul15_1230z = Math.floor(Date.UTC(2025, 6, 15, 12, 30, 0) / 1000);
  assert.equal(getTradingSession(jul15_1230z), 'New York');
});

test('all 13 built-in automated strategies (incl. Alchemist ISC 1.0, Turtle Trend, W Strategy, MSNR, SMC, ICT, CRT, LIT & Hybrid Mix) execute cleanly', () => {
  const candles = makeTestCandles('OANDA:XAUUSD', '15m', 800);
  assert.ok(candles.length >= 200);
  assert.equal(BUILT_IN_STRATEGIES.length, 13);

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
    assert.equal(analytics.rDistribution.length, 7);
    assert.ok(analytics.byDirection.length > 0);
  }
});

test('indicators, FRVP, Anchored VWAP, Heikin Ashi, and Renko produce valid finite data', () => {
  const candles = makeTestCandles('BTCUSD', '15m', 800);
  const { rsi } = calcRSI(candles, 14, 14);
  assert.ok(rsi.length > 50);
  assert.ok(rsi.every((r) => r.value >= 0 && r.value <= 100));

  const frvp = computeFRVP(candles, candles[10].time, candles[120].time, 24);
  assert.ok(frvp != null);
  assert.ok(frvp!.vahPrice >= frvp!.pocPrice && frvp!.pocPrice >= frvp!.valPrice);

  const avwap = computeAnchoredVWAP(candles, candles[20].time);
  assert.equal(avwap.length, candles.length - 20);

  const ha = toHeikinAshi(candles);
  assert.equal(ha.length, candles.length);

  const renko = toRenko(candles, 0);
  assert.ok(renko.length > 5);

  const msnr = calcMsnrKeyLevels(candles, { swingLength: 4, maxLevels: 12 });
  assert.ok(msnr.every((l) => !l.used && !l.invalidated), 'Default MSNR output must be strictly valid & unused');
});

test('splitTradingViewPrice formats FX, JPY, and Gold/Crypto prices into TradingView quote segments', async () => {
  const { splitTradingViewPrice } = await import('../data/instruments');
  assert.deepEqual(splitTradingViewPrice(1.09384, 'EURUSD'), { prefix: '1.09', big: '38', sup: '4' });
  assert.deepEqual(splitTradingViewPrice(159.555, 'USDJPY'), { prefix: '159.', big: '55', sup: '5' });
  assert.deepEqual(splitTradingViewPrice(3652.32, 'OANDA:XAUUSD'), { prefix: '3652.', big: '32', sup: '' });
  assert.deepEqual(splitTradingViewPrice(59349.74, 'BTCUSD'), { prefix: '59349.', big: '74', sup: '' });
});

test('useTradingStore live applyLiveTicks fills pending orders, executes TP/SL, and triggers Price Alerts', async () => {
  const { useTradingStore } = await import('../store/useTradingStore');
  const st = useTradingStore.getState();
  // Seed initial live price and clean state
  st.updateActivePrice('EURUSD', 1.095, 1795800000, 1.094);
  useTradingStore.setState({
    replayActive: false,
    positions: [],
    pendingOrders: [],
    closedTrades: [],
    alerts: [],
    balance: 10000,
    startingBalance: 10000,
  });

  // Add alert @ 1.0945 and Buy Limit @ 1.0940 with TP 1.0960
  useTradingStore.getState().addAlert({
    symbol: 'EURUSD',
    price: 1.0945,
    condition: 'crossing_down',
    message: 'Support test',
  });
  useTradingStore.getState().placeOrder({
    symbol: 'EURUSD',
    side: 'buy',
    type: 'limit',
    entryPrice: 1.094,
    stopLoss: 1.092,
    takeProfit: 1.096,
    lots: 0.1,
    timeframe: '15m',
  });
  assert.equal(useTradingStore.getState().pendingOrders.length, 1);
  assert.equal(useTradingStore.getState().alerts.length, 1);
  assert.equal(useTradingStore.getState().alerts[0].active, true);

  // Live tick drops to 1.0938 -> triggers crossing_down alert @ 1.0945 AND fills Buy Limit @ 1.0940!
  useTradingStore.getState().applyLiveTicks([
    {
      symbol: 'EURUSD',
      price: 1.0938,
      prevClose: 1.094,
      candle: { time: 1795800060, open: 1.095, high: 1.095, low: 1.0938, close: 1.0938, volume: 10 },
      isFinal: false,
      source: 'tradingview',
      updatedAt: Date.now(),
    },
  ]);
  assert.equal(useTradingStore.getState().alerts[0].active, false, 'Alert must trigger on crossing_down');
  assert.equal(useTradingStore.getState().pendingOrders.length, 0, 'Pending Buy Limit must fill live');
  assert.equal(useTradingStore.getState().positions.length, 1, 'Filled limit must open live position');

  // Live tick rallies to 1.0962 -> hits Take Profit @ 1.0960 and realizes profit!
  useTradingStore.getState().applyLiveTicks([
    {
      symbol: 'EURUSD',
      price: 1.0962,
      prevClose: 1.094,
      candle: { time: 1795800120, open: 1.0938, high: 1.0962, low: 1.0938, close: 1.0962, volume: 15 },
      isFinal: false,
      source: 'tradingview',
      updatedAt: Date.now() + 1000,
    },
  ]);
  assert.equal(useTradingStore.getState().positions.length, 0, 'Position must close when live TP hits');
  assert.equal(useTradingStore.getState().closedTrades.length, 1);
  assert.equal(useTradingStore.getState().closedTrades[0].exitReason, 'tp');
  assert.ok(useTradingStore.getState().balance > 10000, 'Balance must increase after live TP hit');
});

test('Alchemist ISC 1.0 Backtester runs cleanly, guards empty candles, and optimizes params', async () => {
  const { ALCHEMIST_STRATEGY_ID, BUILT_IN_STRATEGIES, runAutomatedStrategy, optimizeStrategyParams } = await import('./strategyRunner');
  const alchStrat = BUILT_IN_STRATEGIES.find((s) => s.id === ALCHEMIST_STRATEGY_ID);
  assert.ok(alchStrat, 'BUILT_IN_STRATEGIES must include Alchemist ISC 1.0 strategy at #1');
  assert.equal(BUILT_IN_STRATEGIES[0].id, ALCHEMIST_STRATEGY_ID);

  const emptyRes = runAutomatedStrategy({
    strategy: alchStrat!,
    symbol: 'OANDA:XAUUSD',
    timeframe: '15m',
    candles: [],
    startingBalance: 10000,
    friction: getDefaultFriction('OANDA:XAUUSD'),
  });
  assert.ok(emptyRes.error?.includes('Not enough candle data'));
  assert.equal(emptyRes.result.trades.length, 0);

  const candles = makeTestCandles('OANDA:XAUUSD', '15m', 400);
  const runRes = runAutomatedStrategy({
    strategy: alchStrat!,
    symbol: 'OANDA:XAUUSD',
    timeframe: '15m',
    candles,
    startingBalance: 10000,
    friction: getDefaultFriction('OANDA:XAUUSD'),
  });
  assert.equal(runRes.error, undefined);
  assert.ok(Array.isArray(runRes.result.trades));

  const optRows = optimizeStrategyParams({
    strategy: alchStrat!,
    symbol: 'OANDA:XAUUSD',
    timeframe: '15m',
    candles,
    startingBalance: 10000,
    friction: getDefaultFriction('OANDA:XAUUSD'),
  });
  assert.ok(optRows.length > 0, 'Optimizer should evaluate parameter grid cleanly');
});

test('Indicator catalog contains only Alchemist ISC 1.0 indicators and starts empty by default', async () => {
  const { DEFAULT_INDICATORS, filterValidIndicators } = await import('../indicators/catalog');
  assert.equal(INDICATOR_CATALOG.length, 2, 'Catalog must contain only the 2 Alchemist ISC 1.0 indicators');
  assert.deepEqual(
    INDICATOR_CATALOG.map((c) => c.type),
    ['msnr_key_levels', 'alchemist_entries']
  );
  assert.equal(DEFAULT_INDICATORS.length, 0, 'Chart must start empty by default');

  for (const type of ['msnr_key_levels', 'alchemist_entries'] as const) {
    const inst = createIndicatorInstance(type);
    assert.equal(inst.type, type);
    assert.equal(inst.visible, true);
    assert.equal(inst.pane, 'overlay');
  }

  // Legacy indicators must be stripped cleanly by filterValidIndicators
  const legacyTypes = [
    'wick_strategy',
    'w_strategy',
    'supertrend',
    'adx',
    'crt_ranges',
    'volume',
    'ema',
    'sma',
    'macd',
    'bb',
    'smc_zones',
    'market_structure',
    'mtf_liquidity',
    'liquidity_absorption',
    'sessions',
    'atr',
  ];
  const fakeLegacy = legacyTypes.map((t) => ({
    id: `old_${t}`,
    type: t as any,
    name: t,
    pane: 'overlay' as const,
    visible: true,
    params: {},
    colors: {},
  }));
  assert.equal(filterValidIndicators(fakeLegacy).length, 0, 'All 16 legacy indicator types must be filtered out');

  // Verify W Strategy PRO backtester engine still works independently of indicator catalog
  const wCandles = makeTestCandles('BTCUSD', '1H', 800);
  const wRes = calcWStrategyCultTraders(wCandles, {
    timeframe: '1H',
    tpRR: 4,
    partialRR: 1.5,
    usePartialBe: true,
    killzoneOnly: true,
    requireEma50Trend: true,
    entryMode: 'ob',
    showMitigated: true,
  });
  assert.ok(Array.isArray(wRes.setups) && Array.isArray(wRes.devilCandles));
});

test('regression: broker, analytics, indicators, csvParser, and store handle edge cases cleanly', async () => {
  const { parseHistoricalData } = await import('../data/csvParser');
  const { calcATR, calcRSI } = await import('../indicators/calculations');
  const { computePerformanceAnalytics } = await import('./analytics');
  const { getPositionUnrealized } = await import('./broker');
  const { useTradingStore } = await import('../store/useTradingStore');

  // 1. Broker skips NaN OHLC bars without poisoning MAE/MFE
  const friction = getDefaultFriction('EURUSD');
  const pos = createMarketPosition({
    symbol: 'EURUSD',
    side: 'buy',
    midPrice: 1.1,
    time: 1700000000,
    lots: 0.1,
    stopLoss: 1.09,
    takeProfit: 1.12,
    timeframe: '15m',
    friction,
  });
  const nanRes = processBarForBroker({
    symbol: 'EURUSD',
    bar: { time: 1700000900, open: NaN, high: NaN, low: NaN, close: NaN, volume: 0 },
    pendingOrders: [],
    positions: [pos],
    friction,
  });
  assert.equal(nanRes.positions.length, 1);
  assert.ok(Number.isFinite(nanRes.positions[0].maePrice));
  assert.deepEqual(getPositionUnrealized(pos, NaN), { pnlUsd: 0, pnlPips: 0, rMultiple: 0 });

  // 2. Analytics survives NaN pnl/timestamps
  const stats = computePerformanceAnalytics(
    [
      {
        id: 't1',
        symbol: 'EURUSD',
        side: 'buy',
        entryPrice: 1.1,
        exitPrice: 1.11,
        entryTime: NaN,
        exitTime: NaN,
        lots: 0.1,
        pnlUsd: NaN,
        pnlPips: 0,
        rMultiple: NaN,
        commissionUsd: 0,
        exitReason: 'manual',
        timeframe: '15m',
        tags: [],
        notes: '',
        session: 'London',
        followedPlan: true,
        mistakes: [],
      },
    ],
    10000
  );
  assert.ok(Number.isFinite(stats.netProfitUsd));
  assert.ok(Number.isFinite(stats.sharpeRatio));
  assert.equal(stats.byDayOfWeek[0].key, 'Unknown');

  // 3. Indicator length <= 0 guards never divide by zero
  const sampleBars = makeTestCandles('BTCUSD', '15m', 40);
  assert.ok(calcATR(sampleBars, 0).every((v) => v === null));
  assert.deepEqual(calcRSI(sampleBars, 0).rsi, []);

  // 4. CSV parser handles quoted fields, ignores empty OHLC cells, and preserves explicit timezone offsets
  const csv = [
    'time,open,high,low,close,volume',
    '"2026-11-24 14:30:00+02:00","1.0800","1.0850","1.0790","1.0820","120"',
    '"2026-11-24 14:45:00Z","","","","","10"',
  ].join('\n');
  const parsed = parseHistoricalData(csv);
  assert.equal(parsed.candles.length, 1);
  assert.equal(parsed.candles[0].time, Math.floor(Date.parse('2026-11-24T12:30:00Z') / 1000));
  assert.equal(parsed.candles[0].close, 1.082);

  // 5. Store: updateDrawing on missing ID does not push undo; reorderDrawing swaps equal zIndex; setStartingBalance ignores NaN
  const makeDrw = (id: string, zIndex: number) => ({
    id,
    tool: 'trend_line' as const,
    symbol: 'EURUSD' as const,
    name: id,
    points: [
      { time: 1700000000, price: 1.1 },
      { time: 1700003600, price: 1.11 },
    ],
    style: {
      strokeColor: '#2962FF',
      fillColor: '#2962FF',
      fillOpacity: 0.2,
      lineWidth: 2,
      lineStyle: 'solid' as const,
      fontSize: 12,
    },
    locked: false,
    visible: true,
    visibleTimeframes: [],
    zIndex,
    createdAt: 1700000000,
  });
  useTradingStore.setState({
    drawings: [makeDrw('d1', 5), makeDrw('d2', 5)],
    undoStack: [],
    redoStack: [],
    startingBalance: 10000,
    balance: 10000,
    closedTrades: [],
    positions: [],
    pendingOrders: [],
    alerts: [],
  });
  useTradingStore.getState().updateDrawing('missing', { name: 'noop' }, true);
  assert.equal(useTradingStore.getState().undoStack.length, 0);
  useTradingStore.getState().reorderDrawing('d1', 'up');
  const afterReorder = useTradingStore.getState().drawings;
  assert.equal(afterReorder[0].id, 'd2');
  assert.equal(afterReorder[1].id, 'd1');
  assert.ok(afterReorder[1].zIndex > afterReorder[0].zIndex);
  useTradingStore.getState().setStartingBalance(NaN);
  assert.equal(useTradingStore.getState().startingBalance, 10000);
  useTradingStore.getState().addAlert({ symbol: 'EURUSD', price: NaN });
  assert.equal(useTradingStore.getState().alerts.length, 0);
  useTradingStore.getState().setLayoutMode('4');
  useTradingStore.getState().setActivePaneId('pane-4');
  useTradingStore.getState().setLayoutMode('1');
  assert.equal(useTradingStore.getState().activePaneId, 'pane-1');
  useTradingStore.getState().setQuickOrderLots('EURUSD', NaN);
  assert.ok(Number.isFinite(useTradingStore.getState().quickOrderLotsBySymbol.EURUSD));
});
