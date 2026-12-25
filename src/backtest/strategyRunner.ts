import {
  Candle,
  ClosedTrade,
  InstrumentFriction,
  OpenPosition,
  OrderSide,
  StrategyBacktestResult,
  StrategyDefinition,
  StrategyTradeMarker,
  SymbolId,
  Timeframe,
} from '../data/types';
import { calculatePositionSize } from '../data/instruments';
import { calcATR, calcDonchianChannel, calcEMA, calcRSI, calcSMA } from '../indicators/calculations';
import {
  calcAlchemistEntries,
  calcWStrategyCultTraders,
  type HtfPoiContext,
  type SmtContext,
} from '../indicators/priceAction';
import {
  TURTLE_STRATEGY_ID,
  buildTurtleChartOverlays,
  calcTurtleIndicators,
  computeNextTurtleTrailingStop,
  paramMapToTurtleConfig,
} from '../strategies/turtleDonchian';
import { closePositionPartialOrFull, createMarketPosition, processBarForBroker } from './broker';
import { computePerformanceAnalytics } from './analytics';
import {
  ALCHEMIST_STRATEGY_DEFAULT_CODE,
  ALCHEMIST_STRATEGY_ID,
  BUILT_IN_STRATEGIES,
  TURTLE_STRATEGY_DEFAULT_CODE,
  W_STRATEGY_DEFAULT_CODE,
  W_STRATEGY_ID,
} from './strategyCatalog';

export {
  ALCHEMIST_STRATEGY_DEFAULT_CODE,
  ALCHEMIST_STRATEGY_ID,
  BUILT_IN_STRATEGIES,
  TURTLE_STRATEGY_DEFAULT_CODE,
  W_STRATEGY_DEFAULT_CODE,
  W_STRATEGY_ID,
};

export interface RunStrategyOptions {
  strategy: StrategyDefinition;
  symbol: SymbolId;
  timeframe: Timeframe;
  candles: Candle[];
  startingBalance: number;
  friction: InstrumentFriction;
  paramOverrides?: Record<string, number>;
  smtContext?: SmtContext | null;
  htfContext?: HtfPoiContext | null;
}

export function runAutomatedStrategy(options: RunStrategyOptions): {
  result: StrategyBacktestResult;
  error?: string;
} {
  const {
    strategy,
    symbol,
    timeframe,
    candles,
    startingBalance,
    friction,
    paramOverrides,
    smtContext,
    htfContext,
  } = options;

  if (!candles || candles.length < 10) {
    return {
      result: {
        strategyId: strategy.id,
        strategyName: strategy.name,
        symbol,
        timeframe,
        trades: [],
        markers: [],
        connectors: [],
        runAt: Date.now(),
      },
      error: `Not enough candle data to backtest (${candles?.length ?? 0} bars loaded; need at least 10).`,
    };
  }

  const paramsObj: Record<string, number> = {};
  for (const p of strategy.params) {
    paramsObj[p.key] = paramOverrides?.[p.key] ?? p.value;
  }

  const useDedicatedAlchemistEngine =
    strategy.id === ALCHEMIST_STRATEGY_ID &&
    strategy.code.trim() === ALCHEMIST_STRATEGY_DEFAULT_CODE.trim();

  if (useDedicatedAlchemistEngine) {
    const minRR = Math.max(1.0, Math.min(20.0, paramsObj.minRR ?? 2.0));
    const swingLength = Math.max(1, Math.min(8, Math.round(paramsObj.swingLength ?? 3)));
    const slAtrBuffer = Math.max(0, Math.min(2.0, paramsObj.slAtrBuffer ?? 0.15));
    const cooldownBars = Math.max(1, Math.min(50, Math.round(paramsObj.cooldownBars ?? 5)));
    const asiaStartUtc = Math.max(0, Math.min(23, Math.round(paramsObj.asiaStartUtc ?? 0)));
    const asiaEndUtc = Math.max(0, Math.min(23, Math.round(paramsObj.asiaEndUtc ?? 5)));
    const qtUtcOffset = Math.max(-12, Math.min(14, Math.round(paramsObj.qtUtcOffset ?? -4)));
    const riskPct = Math.max(0.1, Math.min(10, paramsObj.riskPct ?? 1.0));
    const usePartialBe = (paramsObj.usePartialBe ?? 0) >= 0.5;

    const { signals, statusNote } = calcAlchemistEntries(candles, {
      symbol,
      timeframe,
      swingLength,
      minRR,
      slAtrBuffer,
      cooldownBars,
      asiaStartUtc,
      asiaEndUtc,
      qtUtcOffset,
      allowAsia: (paramsObj.allowAsia ?? 1) >= 0.5,
      allowLondon: (paramsObj.allowLondon ?? 1) >= 0.5,
      allowNewYorkAm: (paramsObj.allowNewYorkAm ?? 1) >= 0.5,
      allowNewYorkPm: (paramsObj.allowNewYorkPm ?? 1) >= 0.5,
      requireInducement: (paramsObj.requireInducement ?? 1) >= 0.5,
      requireSessionSetup: (paramsObj.requireSessionSetup ?? 1) >= 0.5,
      requireQuarterlyTheory: (paramsObj.requireQuarterlyTheory ?? 1) >= 0.5,
      requireSmt: (paramsObj.requireSmt ?? 0) >= 0.5,
      refineFromHtf: (paramsObj.refineFromHtf ?? 1) >= 0.5,
      smtContext: smtContext ?? null,
      htfContext: htfContext ?? null,
    });

    if (statusNote && signals.length === 0) {
      return {
        result: {
          strategyId: strategy.id,
          strategyName: strategy.name,
          symbol,
          timeframe,
          trades: [],
          markers: [],
          connectors: [],
          runAt: Date.now(),
        },
        error: statusNote,
      };
    }

    const signalsByIdx = new Map<number, (typeof signals)[number]>();
    for (const s of signals) {
      if (!signalsByIdx.has(s.idx)) signalsByIdx.set(s.idx, s);
    }

    let balance = startingBalance;
    let positions: OpenPosition[] = [];
    const partialTakenIds = new Set<string>();
    const partialPriceById = new Map<string, number>();
    const closedTrades: ClosedTrade[] = [];
    const markers: StrategyTradeMarker[] = [];
    const connectors: StrategyBacktestResult['connectors'] = [];

    const recordClosed = (t: ClosedTrade) => {
      closedTrades.push(t);
      balance += t.pnlUsd;
      markers.push({
        time: t.exitTime,
        price: t.exitPrice,
        side: t.side === 'buy' ? 'sell' : 'buy',
        type: t.exitReason === 'tp' ? 'tp' : t.exitReason === 'sl' ? 'sl' : 'exit',
        label: t.exitReason.toUpperCase(),
        tradeId: t.id,
      });
      connectors.push({
        entryTime: t.entryTime,
        entryPrice: t.entryPrice,
        exitTime: t.exitTime,
        exitPrice: t.exitPrice,
        profit: t.pnlUsd >= 0,
      });
    };

    for (let i = 0; i < candles.length; i++) {
      const bar = candles[i];
      if (positions.length > 0) {
        if (usePartialBe) {
          const nextPositions: OpenPosition[] = [];
          for (const pos of positions) {
            const tp1 = partialPriceById.get(pos.id);
            const hitTp1 =
              tp1 != null &&
              !partialTakenIds.has(pos.id) &&
              (pos.side === 'buy' ? bar.high >= tp1 : bar.low <= tp1);
            const hitSlFirst =
              pos.stopLoss != null &&
              (pos.side === 'buy' ? bar.low <= pos.stopLoss : bar.high >= pos.stopLoss);

            if (hitTp1 && !hitSlFirst) {
              const part = closePositionPartialOrFull({
                position: pos,
                exitMidPrice: tp1,
                exitTime: bar.time,
                fraction: 0.5,
                reason: 'partial',
                friction,
                exactFillPrice: tp1,
              });
              recordClosed(part.closedTrade);
              partialTakenIds.add(pos.id);
              if (part.remainingPosition) {
                nextPositions.push({ ...part.remainingPosition, stopLoss: pos.entryPrice });
              }
            } else {
              nextPositions.push(pos);
            }
          }
          positions = nextPositions;
        }

        if (positions.length > 0) {
          const res = processBarForBroker({
            symbol,
            bar,
            pendingOrders: [],
            positions,
            friction,
          });
          positions = res.positions;
          for (const t of res.newlyClosed) recordClosed(t);
        }
      }

      const sig = signalsByIdx.get(i);
      if (sig && positions.length === 0) {
        const lots = calculatePositionSize({
          symbol,
          accountBalance: Math.max(100, balance),
          riskMode: 'percent',
          riskValue: riskPct,
          entryPrice: sig.entryPrice,
          stopLossPrice: sig.slPrice,
        }).lots;
        const pos = createMarketPosition({
          symbol,
          side: sig.side,
          midPrice: sig.entryPrice,
          time: bar.time,
          lots,
          stopLoss: sig.slPrice,
          takeProfit: sig.tpPrice,
          timeframe,
          friction,
          tag: sig.badge,
        });
        if (usePartialBe) {
          const risk = Math.abs(sig.entryPrice - sig.slPrice);
          partialPriceById.set(
            pos.id,
            sig.side === 'buy' ? sig.entryPrice + risk * 1.5 : sig.entryPrice - risk * 1.5
          );
        }
        positions.push(pos);
        markers.push({
          time: bar.time,
          price: pos.entryPrice,
          side: sig.side,
          type: 'entry',
          label: sig.badge,
          tradeId: pos.id,
        });
      }
    }

    if (positions.length > 0) {
      const lastBar = candles[candles.length - 1];
      for (const p of positions) {
        const { closedTrade } = closePositionPartialOrFull({
          position: p,
          exitMidPrice: lastBar.close,
          exitTime: lastBar.time,
          fraction: 1,
          reason: 'strategy',
          friction,
        });
        recordClosed(closedTrade);
      }
    }

    return {
      result: {
        strategyId: strategy.id,
        strategyName: strategy.name,
        symbol,
        timeframe,
        trades: closedTrades,
        markers,
        connectors,
        runAt: Date.now(),
      },
    };
  }

  const useDedicatedWStrategyEngine =
    strategy.id === W_STRATEGY_ID &&
    strategy.code.trim() === W_STRATEGY_DEFAULT_CODE.trim();

  if (useDedicatedWStrategyEngine) {
    const tpRR = Math.max(1, Math.min(5, paramsObj.tpRR ?? 4));
    const partialRR = Math.max(0.5, Math.min(tpRR, paramsObj.partialRR ?? 1.5));
    const usePartialBe = (paramsObj.usePartialBe ?? 1) >= 0.5;
    const killzoneOnly = (paramsObj.killzoneOnly ?? 1) >= 0.5;
    const requireEma50Trend = (paramsObj.requireEma50Trend ?? 1) >= 0.5;
    const requirePremiumDiscount = (paramsObj.requirePremiumDiscount ?? 0) >= 0.5;
    const highProbWicksOnly = (paramsObj.highProbWicksOnly ?? 0) >= 0.5;
    const swingLength = Math.max(2, Math.min(6, Math.round(paramsObj.swingLength ?? 3)));
    const entryMode = (paramsObj.entryModeOb ?? 1) >= 0.5 ? 'ob' : 'mid';
    const riskPct = Math.max(0.1, Math.min(10, paramsObj.riskPct ?? 1));

    const { setups } = calcWStrategyCultTraders(candles, {
      timeframe,
      swingLength,
      tpRR,
      partialRR,
      usePartialBe,
      killzoneOnly,
      requireEma50Trend,
      requirePremiumDiscount,
      highProbWicksOnly,
      entryMode,
      showMitigated: true,
      requireSweep: true,
      requireBos: true,
      allowDevilSweep: false,
    });

    const entriesByIdx = new Map<number, typeof setups[number]>();
    for (const s of setups) {
      if (s.triggered && s.entryBarIdx != null && !entriesByIdx.has(s.entryBarIdx)) {
        entriesByIdx.set(s.entryBarIdx, s);
      }
    }

    let balance = startingBalance;
    let positions: OpenPosition[] = [];
    const partialTakenIds = new Set<string>();
    const partialPriceById = new Map<string, number>();
    const closedTrades: ClosedTrade[] = [];
    const markers: StrategyTradeMarker[] = [];
    const connectors: StrategyBacktestResult['connectors'] = [];

    const recordClosed = (t: ClosedTrade) => {
      closedTrades.push(t);
      balance += t.pnlUsd;
      markers.push({
        time: t.exitTime,
        price: t.exitPrice,
        side: t.side === 'buy' ? 'sell' : 'buy',
        type: t.exitReason === 'tp' ? 'tp' : t.exitReason === 'sl' ? 'sl' : 'exit',
        label: t.exitReason.toUpperCase(),
        tradeId: t.id,
      });
      connectors.push({
        entryTime: t.entryTime,
        entryPrice: t.entryPrice,
        exitTime: t.exitTime,
        exitPrice: t.exitPrice,
        profit: t.pnlUsd >= 0,
      });
    };

    for (let i = 0; i < candles.length; i++) {
      const bar = candles[i];
      if (positions.length > 0) {
        // Real 50% partial close @ TP1 (1.5R) + move SL to Breakeven before runner hits SL/TP2
        if (usePartialBe) {
          const nextPositions: OpenPosition[] = [];
          for (const pos of positions) {
            const tp1 = partialPriceById.get(pos.id);
            const hitTp1 =
              tp1 != null &&
              !partialTakenIds.has(pos.id) &&
              (pos.side === 'buy' ? bar.high >= tp1 : bar.low <= tp1);
            const hitSlFirst =
              pos.stopLoss != null &&
              (pos.side === 'buy' ? bar.low <= pos.stopLoss : bar.high >= pos.stopLoss);

            if (hitTp1 && !hitSlFirst) {
              const part = closePositionPartialOrFull({
                position: pos,
                exitMidPrice: tp1,
                exitTime: bar.time,
                fraction: 0.5,
                reason: 'partial',
                friction,
                exactFillPrice: tp1,
              });
              recordClosed(part.closedTrade);
              partialTakenIds.add(pos.id);
              if (part.remainingPosition) {
                // Lock SL cleanly at breakeven (entry price)
                nextPositions.push({ ...part.remainingPosition, stopLoss: pos.entryPrice });
              }
            } else {
              nextPositions.push(pos);
            }
          }
          positions = nextPositions;
        }

        if (positions.length > 0) {
          const res = processBarForBroker({
            symbol,
            bar,
            pendingOrders: [],
            positions,
            friction,
          });
          positions = res.positions;
          for (const t of res.newlyClosed) recordClosed(t);
        }
      }

      const setup = entriesByIdx.get(i);
      if (setup && positions.length === 0) {
        const side: OrderSide = setup.side === 'bull' ? 'buy' : 'sell';
        const lots = calculatePositionSize({
          symbol,
          accountBalance: Math.max(100, balance),
          riskMode: 'percent',
          riskValue: riskPct,
          entryPrice: setup.entryPrice,
          stopLossPrice: setup.stopLoss,
        }).lots;
        const pos = createMarketPosition({
          symbol,
          side,
          midPrice: setup.entryPrice,
          time: bar.time,
          lots,
          stopLoss: setup.stopLoss,
          takeProfit: setup.takeProfit,
          timeframe,
          friction,
          tag: `W ${setup.label}`,
        });
        if (setup.tp1Price != null) partialPriceById.set(pos.id, setup.tp1Price);
        positions.push(pos);
        markers.push({
          time: bar.time,
          price: pos.entryPrice,
          side,
          type: 'entry',
          label: setup.label,
          tradeId: pos.id,
        });
      }
    }

    if (positions.length > 0) {
      const lastBar = candles[candles.length - 1];
      for (const p of positions) {
        const { closedTrade } = closePositionPartialOrFull({
          position: p,
          exitMidPrice: lastBar.close,
          exitTime: lastBar.time,
          fraction: 1,
          reason: 'strategy',
          friction,
        });
        recordClosed(closedTrade);
      }
    }

    return {
      result: {
        strategyId: strategy.id,
        strategyName: strategy.name,
        symbol,
        timeframe,
        trades: closedTrades,
        markers,
        connectors,
        runAt: Date.now(),
      },
    };
  }

  const useDedicatedTurtleEngine =
    strategy.id === TURTLE_STRATEGY_ID &&
    strategy.code.trim() === TURTLE_STRATEGY_DEFAULT_CODE.trim();

  if (useDedicatedTurtleEngine) {
    const cfg = paramMapToTurtleConfig(paramsObj);
    const indicators = calcTurtleIndicators(candles, cfg);
    const trailingStop: Array<number | null> = new Array(candles.length).fill(null);
    const trailingStopSide: Array<'long' | 'short' | null> = new Array(candles.length).fill(null);

    let balance = startingBalance;
    let positions: OpenPosition[] = [];
    const closedTrades: ClosedTrade[] = [];
    const markers: StrategyTradeMarker[] = [];
    const connectors: StrategyBacktestResult['connectors'] = [];

    const recordTurtleClosed = (t: ClosedTrade) => {
      closedTrades.push(t);
      balance += t.pnlUsd;
      markers.push({
        time: t.exitTime,
        price: t.exitPrice,
        side: t.side === 'buy' ? 'sell' : 'buy',
        type: t.exitReason === 'sl' ? 'sl' : 'exit',
        label: 'EXIT',
        tradeId: t.id,
      });
      connectors.push({
        entryTime: t.entryTime,
        entryPrice: t.entryPrice,
        exitTime: t.exitTime,
        exitPrice: t.exitPrice,
        profit: t.pnlUsd >= 0,
      });
    };

    for (let i = 0; i < candles.length; i++) {
      const bar = candles[i];
      let exitedThisBar = false;

      if (positions.length > 0) {
        trailingStop[i] = positions[0].stopLoss ?? null;
        trailingStopSide[i] = positions[0].side === 'buy' ? 'long' : 'short';
        const res = processBarForBroker({
          symbol,
          bar,
          pendingOrders: [],
          positions,
          friction,
        });
        positions = res.positions;
        for (const ct of res.newlyClosed) {
          recordTurtleClosed(ct);
          exitedThisBar = true;
        }
      }

      const u = indicators.entryUpper[i];
      const l = indicators.entryLower[i];
      const exU = indicators.exitUpper[i];
      const exL = indicators.exitLower[i];
      const trend = indicators.sma[i];
      const curAtr = indicators.atr[i];
      if (u == null || l == null || exU == null || exL == null || trend == null || curAtr == null) {
        continue;
      }

      if (positions.length > 0) {
        const pos = positions[0];
        const sideKey = pos.side === 'buy' ? 'long' : 'short';
        const fallbackPrev = pos.side === 'buy' ? -Infinity : Infinity;
        const nextStop = computeNextTurtleTrailingStop(
          sideKey,
          pos.stopLoss ?? fallbackPrev,
          bar.close,
          curAtr,
          exU,
          exL,
          cfg.atrMult,
          cfg.useAtrTrail
        );
        if (
          (pos.side === 'buy' && bar.close <= nextStop) ||
          (pos.side === 'sell' && bar.close >= nextStop)
        ) {
          const { closedTrade } = closePositionPartialOrFull({
            position: pos,
            exitMidPrice: bar.close,
            exitTime: bar.time,
            fraction: 1,
            reason: 'strategy',
            friction,
          });
          recordTurtleClosed(closedTrade);
          positions = [];
        } else {
          pos.stopLoss = nextStop;
          trailingStop[i] = nextStop;
          trailingStopSide[i] = sideKey;
        }
        continue;
      }

      if (exitedThisBar) continue;

      const openTurtleOrder = (side: OrderSide, sl: number, tag: string) => {
        const lots = calculatePositionSize({
          symbol,
          accountBalance: Math.max(100, balance),
          riskMode: 'percent',
          riskValue: cfg.riskPct,
          entryPrice: bar.close,
          stopLossPrice: sl,
        }).lots;
        const pos = createMarketPosition({
          symbol,
          side,
          midPrice: bar.close,
          time: bar.time,
          lots,
          stopLoss: sl,
          takeProfit: null,
          timeframe,
          friction,
          tag,
        });
        positions.push(pos);
        trailingStop[i] = sl;
        trailingStopSide[i] = side === 'buy' ? 'long' : 'short';
        markers.push({
          time: bar.time,
          price: pos.entryPrice,
          side,
          type: 'entry',
          label: side === 'buy' ? 'LONG' : 'SHORT',
          tradeId: pos.id,
        });
      };

      if (bar.close > u && bar.close > trend) {
        openTurtleOrder('buy', bar.close - cfg.atrMult * curAtr, 'Turtle Long');
      } else if (!cfg.longOnly && bar.close < l && bar.close < trend) {
        openTurtleOrder('sell', bar.close + cfg.atrMult * curAtr, 'Turtle Short');
      }
    }

    if (positions.length > 0 && candles.length > 0) {
      const lastBar = candles[candles.length - 1];
      for (const p of positions) {
        const { closedTrade } = closePositionPartialOrFull({
          position: p,
          exitMidPrice: lastBar.close,
          exitTime: lastBar.time,
          fraction: 1,
          reason: 'strategy',
          friction,
        });
        recordTurtleClosed(closedTrade);
      }
    }

    return {
      result: {
        strategyId: strategy.id,
        strategyName: strategy.name,
        symbol,
        timeframe,
        trades: closedTrades,
        markers,
        connectors,
        overlays: buildTurtleChartOverlays(candles, indicators, trailingStop, trailingStopSide, cfg),
        runAt: Date.now(),
      },
    };
  }

  let onBarFn: (
    bar: Candle,
    history: Candle[],
    indicators: {
      ema: (len: number, offset?: number) => number | null;
      sma: (len: number, offset?: number) => number | null;
      rsi: (len: number, offset?: number) => number | null;
      atr: (len: number, offset?: number) => number | null;
      donchian: (len: number, offset?: number) => { upper: number; lower: number } | null;
    },
    broker: {
      position: OpenPosition | null;
      balance: number;
      buy: (opts?: { sl?: number; tp?: number; riskPct?: number; lots?: number; tag?: string }) => void;
      sell: (opts?: { sl?: number; tp?: number; riskPct?: number; lots?: number; tag?: string }) => void;
      closeAll: () => void;
      updateStopLoss: (price: number) => void;
      updateTakeProfit: (price: number) => void;
    },
    params: Record<string, number>
  ) => void;

  try {
    // Compile strategy body cleanly
    onBarFn = new Function('bar', 'history', 'indicators', 'broker', 'params', strategy.code) as typeof onBarFn;
  } catch (err) {
    return {
      result: {
        strategyId: strategy.id,
        strategyName: strategy.name,
        symbol,
        timeframe,
        trades: [],
        markers: [],
        connectors: [],
        runAt: Date.now(),
      },
      error: `Syntax error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  // Lazy-memoized indicator arrays across full candle series (indexed strictly by current barIdx so ZERO look-ahead!)
  const closes = candles.map((c) => c.close);
  const emaCache = new Map<number, Array<number | null>>();
  const smaCache = new Map<number, Array<number | null>>();
  const atrCache = new Map<number, Array<number | null>>();
  const rsiCache = new Map<number, Array<number | null>>();
  const donchianCache = new Map<number, { upper: Array<number | null>; lower: Array<number | null> }>();

  const getEmaSeries = (len: number) => {
    const l = Math.max(1, Math.round(len));
    if (!emaCache.has(l)) emaCache.set(l, calcEMA(closes, l));
    return emaCache.get(l)!;
  };
  const getSmaSeries = (len: number) => {
    const l = Math.max(1, Math.round(len));
    if (!smaCache.has(l)) smaCache.set(l, calcSMA(closes, l));
    return smaCache.get(l)!;
  };
  const getAtrSeries = (len: number) => {
    const l = Math.max(1, Math.round(len));
    if (!atrCache.has(l)) atrCache.set(l, calcATR(candles, l));
    return atrCache.get(l)!;
  };
  const getDonchianSeries = (len: number) => {
    const l = Math.max(1, Math.round(len));
    if (!donchianCache.has(l)) donchianCache.set(l, calcDonchianChannel(candles, l, true));
    return donchianCache.get(l)!;
  };
  const getRsiSeries = (len: number) => {
    const l = Math.max(2, Math.round(len));
    if (!rsiCache.has(l)) {
      const { rsi } = calcRSI(candles, l, 1);
      const byTime = new Map(rsi.map((r) => [r.time, r.value]));
      rsiCache.set(
        l,
        candles.map((c) => byTime.get(c.time) ?? null)
      );
    }
    return rsiCache.get(l)!;
  };

  let balance = startingBalance;
  let positions: OpenPosition[] = [];
  const closedTrades: ClosedTrade[] = [];
  const markers: StrategyTradeMarker[] = [];
  const connectors: StrategyBacktestResult['connectors'] = [];

  const recordClosed = (t: ClosedTrade) => {
    closedTrades.push(t);
    balance += t.pnlUsd;
    markers.push({
      time: t.exitTime,
      price: t.exitPrice,
      side: t.side === 'buy' ? 'sell' : 'buy',
      type: t.exitReason === 'sl' ? 'sl' : t.exitReason === 'tp' ? 'tp' : 'exit',
      label:
        t.exitReason === 'sl'
          ? `SL (${t.rMultiple}R)`
          : t.exitReason === 'tp'
          ? `TP (+${t.rMultiple}R)`
          : `Exit (${t.pnlUsd >= 0 ? '+' : ''}$${t.pnlUsd.toFixed(0)})`,
      tradeId: t.id,
    });
    connectors.push({
      entryTime: t.entryTime,
      entryPrice: t.entryPrice,
      exitTime: t.exitTime,
      exitPrice: t.exitPrice,
      profit: t.pnlUsd >= 0,
    });
  };

  const history: Candle[] = [];
  const customTrailingStop: Array<number | null> =
    strategy.id === TURTLE_STRATEGY_ID ? new Array(candles.length).fill(null) : [];
  const customTrailingStopSide: Array<'long' | 'short' | null> =
    strategy.id === TURTLE_STRATEGY_ID ? new Array(candles.length).fill(null) : [];

  try {
    for (let i = 0; i < candles.length; i++) {
      const bar = candles[i];
      history.push(bar);

      // 1. Evaluate SL / TP on active positions for this bar
      if (positions.length > 0) {
        if (strategy.id === TURTLE_STRATEGY_ID) {
          customTrailingStop[i] = positions[0].stopLoss ?? null;
          customTrailingStopSide[i] = positions[0].side === 'buy' ? 'long' : 'short';
        }
        const res = processBarForBroker({
          symbol,
          bar,
          pendingOrders: [],
          positions,
          friction,
        });
        positions = res.positions;
        for (const ct of res.newlyClosed) {
          recordClosed(ct);
        }
      }

      const indicatorApi = {
        ema: (len: number, offset = 0) => {
          const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
          const idx = i - safeOffset;
          return idx >= 0 ? getEmaSeries(len)[idx] : null;
        },
        sma: (len: number, offset = 0) => {
          const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
          const idx = i - safeOffset;
          return idx >= 0 ? getSmaSeries(len)[idx] : null;
        },
        rsi: (len: number, offset = 0) => {
          const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
          const idx = i - safeOffset;
          return idx >= 0 ? getRsiSeries(len)[idx] : null;
        },
        atr: (len: number, offset = 0) => {
          const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
          const idx = i - safeOffset;
          return idx >= 0 ? getAtrSeries(len)[idx] : null;
        },
        donchian: (len: number, offset = 0) => {
          const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
          const idx = i - safeOffset;
          if (idx < 0) return null;
          const dc = getDonchianSeries(len);
          const upper = dc.upper[idx];
          const lower = dc.lower[idx];
          return upper != null && lower != null ? { upper, lower } : null;
        },
      };

      const openOrder = (
        side: OrderSide,
        opts?: { sl?: number; tp?: number; riskPct?: number; lots?: number; tag?: string }
      ) => {
        const sl = opts?.sl != null && Number.isFinite(opts.sl) ? opts.sl : null;
        const tp = opts?.tp != null && Number.isFinite(opts.tp) ? opts.tp : null;
        const explicitLots =
          opts?.lots != null && Number.isFinite(opts.lots) && opts.lots > 0 ? opts.lots : null;
        const lots =
          explicitLots ??
          (sl != null
            ? calculatePositionSize({
                symbol,
                accountBalance: Math.max(100, balance),
                riskMode: 'percent',
                riskValue: opts?.riskPct ?? 1,
                entryPrice: bar.close,
                stopLossPrice: sl,
              }).lots
            : 0.1);

        const pos = createMarketPosition({
          symbol,
          side,
          midPrice: bar.close,
          time: bar.time,
          lots,
          stopLoss: sl,
          takeProfit: tp,
          timeframe,
          friction,
          tag: opts?.tag || strategy.name,
        });
        positions.push(pos);
        markers.push({
          time: bar.time,
          price: pos.entryPrice,
          side,
          type: 'entry',
          label: side === 'buy' ? 'BUY' : 'SELL',
          tradeId: pos.id,
        });
      };

      const brokerApi = {
        get position() {
          return positions[0] ?? null;
        },
        get balance() {
          return balance;
        },
        buy: (opts?: { sl?: number; tp?: number; riskPct?: number; lots?: number; tag?: string }) =>
          openOrder('buy', opts),
        sell: (opts?: { sl?: number; tp?: number; riskPct?: number; lots?: number; tag?: string }) =>
          openOrder('sell', opts),
        closeAll: () => {
          for (const p of positions) {
            const { closedTrade } = closePositionPartialOrFull({
              position: p,
              exitMidPrice: bar.close,
              exitTime: bar.time,
              fraction: 1,
              reason: 'strategy',
              friction,
            });
            recordClosed(closedTrade);
          }
          positions = [];
        },
        updateStopLoss: (price: number) => {
          if (positions[0] && Number.isFinite(price) && price > 0) positions[0].stopLoss = price;
        },
        updateTakeProfit: (price: number) => {
          if (positions[0] && Number.isFinite(price) && price > 0) positions[0].takeProfit = price;
        },
      };

      onBarFn(bar, history, indicatorApi, brokerApi, paramsObj);
      if (strategy.id === TURTLE_STRATEGY_ID && positions[0]) {
        customTrailingStop[i] = positions[0].stopLoss ?? null;
        customTrailingStopSide[i] = positions[0].side === 'buy' ? 'long' : 'short';
      }
    }

    // Close any open position at final bar for clean report
    if (positions.length > 0 && candles.length > 0) {
      const lastBar = candles[candles.length - 1];
      for (const p of positions) {
        const { closedTrade } = closePositionPartialOrFull({
          position: p,
          exitMidPrice: lastBar.close,
          exitTime: lastBar.time,
          fraction: 1,
          reason: 'strategy',
          friction,
        });
        recordClosed(closedTrade);
      }
    }
  } catch (err) {
    return {
      result: {
        strategyId: strategy.id,
        strategyName: strategy.name,
        symbol,
        timeframe,
        trades: closedTrades,
        markers,
        connectors,
        runAt: Date.now(),
      },
      error: `Runtime error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const overlays =
    strategy.id === TURTLE_STRATEGY_ID
      ? (() => {
          const cfg = paramMapToTurtleConfig(paramsObj);
          const turtleInd = calcTurtleIndicators(candles, cfg);
          return buildTurtleChartOverlays(
            candles,
            turtleInd,
            customTrailingStop,
            customTrailingStopSide,
            cfg
          );
        })()
      : undefined;

  return {
    result: {
      strategyId: strategy.id,
      strategyName: strategy.name,
      symbol,
      timeframe,
      trades: closedTrades,
      markers,
      connectors,
      ...(overlays ? { overlays } : {}),
      runAt: Date.now(),
    },
  };
}

export interface OptimizationRow {
  params: Record<string, number>;
  netProfitUsd: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  trades: number;
}

/**
 * Lightweight parameter grid optimizer sweeping the first two numeric parameters of a strategy.
 */
export function optimizeStrategyParams(options: RunStrategyOptions): OptimizationRow[] {
  const { strategy } = options;
  if (strategy.params.length === 0) return [];

  const p0 = strategy.params[0];
  const p1 = strategy.params[1];

  const sampleValues = (def: typeof p0): number[] => {
    const vals: number[] = [];
    const span = def.max - def.min;
    const step = Number.isFinite(def.step) && def.step > 0 ? def.step : 0;
    const count = 4;
    for (let i = 0; i < count; i++) {
      const raw = def.min + (span * i) / (count - 1);
      const snapped = step > 0 ? Math.round(raw / step) * step : raw;
      const clean = Number(Math.min(def.max, Math.max(def.min, snapped)).toFixed(2));
      if (Number.isFinite(clean) && !vals.includes(clean)) vals.push(clean);
    }
    if (Number.isFinite(def.value) && !vals.includes(def.value)) vals.push(def.value);
    return vals.sort((a, b) => a - b);
  };

  const vals0 = sampleValues(p0);
  const vals1 = p1 ? sampleValues(p1).slice(0, 3) : [0];
  const rows: OptimizationRow[] = [];

  for (const v0 of vals0) {
    for (const v1 of vals1) {
      const overrides: Record<string, number> = { [p0.key]: v0 };
      if (p1) overrides[p1.key] = v1;
      const { result, error } = runAutomatedStrategy({ ...options, paramOverrides: overrides });
      if (error) continue;
      const stats = computePerformanceAnalytics(result.trades, options.startingBalance);
      rows.push({
        params: overrides,
        netProfitUsd: stats.netProfitUsd,
        winRatePct: stats.winRatePct,
        profitFactor: stats.profitFactor,
        maxDrawdownPct: stats.maxDrawdownPct,
        trades: stats.totalTrades,
      });
    }
  }

  return rows.sort((a, b) => b.netProfitUsd - a.netProfitUsd);
}
