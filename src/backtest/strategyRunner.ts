import {
  Candle,
  ClosedTrade,
  InstrumentFriction,
  OpenPosition,
  StrategyBacktestResult,
  StrategyDefinition,
  StrategyTradeMarker,
  SymbolId,
  Timeframe,
} from '../data/types';
import { calculatePositionSize } from '../data/instruments';
import {
  calcAlchemistEntries,
  calcAuraEntryConfirmations,
  type AuraEntryMode,
  type HtfPoiContext,
  type SmtContext,
} from '../indicators/priceAction';
import {
  closePositionPartialOrFull,
  createMarketPosition,
  createPendingOrder,
  processBarForBroker,
} from './broker';
import { computePerformanceAnalytics } from './analytics';
import {
  ALCHEMIST_STRATEGY_DEFAULT_CODE,
  ALCHEMIST_STRATEGY_ID,
  AURA_MSNR_STRATEGY_DEFAULT_CODE,
  AURA_MSNR_STRATEGY_ID,
  BUILT_IN_STRATEGIES,
} from './strategyCatalog';

export {
  ALCHEMIST_STRATEGY_DEFAULT_CODE,
  ALCHEMIST_STRATEGY_ID,
  AURA_MSNR_STRATEGY_DEFAULT_CODE,
  AURA_MSNR_STRATEGY_ID,
  BUILT_IN_STRATEGIES,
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
  /** Optional multi-timeframe HTF candles for Aura Forex HTF->LTF step-down refining */
  htfCandlesByTf?: Partial<Record<Timeframe, Candle[]>> | null;
  higherTimeframes?: Timeframe[] | null;
}

interface UnifiedSignal {
  idx: number;
  side: 'buy' | 'sell';
  entryType: 'market' | 'limit';
  entryPrice: number;
  slPrice: number;
  tpPrice: number;
  badge: string;
}

function entryModeFromCode(code: number): AuraEntryMode {
  const rounded = Math.round(code);
  if (rounded === 1) return 'limit_refined';
  if (rounded === 2) return 'confirm_3step';
  return 'hybrid';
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
    htfCandlesByTf,
    higherTimeframes,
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

  const riskPct = Math.max(0.1, Math.min(10, paramsObj.riskPct ?? 1.0));
  const usePartialBe =
    strategy.id === AURA_MSNR_STRATEGY_ID
      ? (paramsObj.usePartialBe ?? 0) >= 0.5
      : (paramsObj.usePartialBe ?? 1) >= 0.5;
  const partialRR = Math.max(
    0.3,
    Math.min(10.0, paramsObj.partialRR ?? (strategy.id === AURA_MSNR_STRATEGY_ID ? 1.5 : 1.2))
  );

  let unifiedSignals: UnifiedSignal[] = [];
  let statusNote: string | undefined;

  if (strategy.id === AURA_MSNR_STRATEGY_ID) {
    const htfMap: Partial<Record<Timeframe, Candle[]>> = { ...(htfCandlesByTf ?? {}) };
    if (htfContext && htfContext.candles.length >= 6 && !htfMap[htfContext.timeframe]) {
      htfMap[htfContext.timeframe] = htfContext.candles;
    }
    const htfList: Timeframe[] =
      higherTimeframes && higherTimeframes.length > 0
        ? higherTimeframes
        : (Object.keys(htfMap) as Timeframe[]);

    const auraRes = calcAuraEntryConfirmations({
      symbol,
      activeTimeframe: timeframe,
      activeCandles: candles,
      htfCandlesByTf: htfMap,
      higherTimeframes: htfList,
      options: {
        entryMode: entryModeFromCode(paramsObj.entryModeCode ?? 0),
        swingLength: Math.max(2, Math.min(6, Math.round(paramsObj.swingLength ?? 3))),
        slPips: Math.max(5, Math.min(150, paramsObj.slPips ?? 30)),
        refinedSlPips: Math.max(0, Math.min(120, paramsObj.refinedSlPips ?? 15)),
        targetRR: Math.max(0, Math.min(20, paramsObj.targetRR ?? 0)),
        minRR: Math.max(1.0, Math.min(10, paramsObj.minRR ?? 2.0)),
        require50Filter: (paramsObj.require50Filter ?? 1) >= 0.5,
        enforceTurtleSoupAV: (paramsObj.enforceTurtleSoupAV ?? 1) >= 0.5,
        requireRefinedOnly: (paramsObj.requireRefinedOnly ?? 0) >= 0.5,
        cooldownBars: Math.max(1, Math.min(30, Math.round(paramsObj.cooldownBars ?? 3))),
        allowAsia: (paramsObj.allowAsia ?? 1) >= 0.5,
        allowLondon: (paramsObj.allowLondon ?? 1) >= 0.5,
        allowNewYorkAm: (paramsObj.allowNewYorkAm ?? 1) >= 0.5,
        allowNewYorkPm: (paramsObj.allowNewYorkPm ?? 1) >= 0.5,
        maxSignals: 0, // Unlimited full-history backtest
      },
    });

    unifiedSignals = auraRes.signals.map((s) => ({
      idx: s.idx,
      side: s.side,
      entryType: s.entryType === 'limit' ? 'limit' : 'market',
      entryPrice: s.entryPrice,
      slPrice: s.slPrice,
      tpPrice: s.tpPrice,
      badge: s.badge,
    }));
  } else {
    const minRR = Math.max(1.0, Math.min(20.0, paramsObj.minRR ?? 1.8));
    const targetRR = Math.max(0, Math.min(20.0, paramsObj.targetRR ?? 3.0));
    const swingLength = Math.max(1, Math.min(8, Math.round(paramsObj.swingLength ?? 2)));
    const slAtrBuffer = Math.max(0, Math.min(2.0, paramsObj.slAtrBuffer ?? 0.35));
    const minRiskAtr = Math.max(0, Math.min(5.0, paramsObj.minRiskAtr ?? 0.8));
    const maxRiskAtr = Math.max(1.0, Math.min(99.0, paramsObj.maxRiskAtr ?? 3.5));
    const discountMax = Math.max(0.2, Math.min(1.0, (paramsObj.discountMax ?? 65) / 100));
    const cooldownBars = Math.max(1, Math.min(50, Math.round(paramsObj.cooldownBars ?? 4)));
    const asiaStartUtc = Math.max(0, Math.min(23, Math.round(paramsObj.asiaStartUtc ?? 0)));
    const asiaEndUtc = Math.max(0, Math.min(23, Math.round(paramsObj.asiaEndUtc ?? 5)));
    const qtUtcOffset = Math.max(-12, Math.min(14, Math.round(paramsObj.qtUtcOffset ?? -4)));

    const alchRes = calcAlchemistEntries(candles, {
      symbol,
      timeframe,
      swingLength,
      minRR,
      targetRR,
      slAtrBuffer,
      minRiskAtr,
      maxRiskAtr,
      discountMax,
      cooldownBars,
      asiaStartUtc,
      asiaEndUtc,
      qtUtcOffset,
      allowAsia: (paramsObj.allowAsia ?? 0) >= 0.5,
      allowLondon: (paramsObj.allowLondon ?? 1) >= 0.5,
      allowNewYorkAm: (paramsObj.allowNewYorkAm ?? 1) >= 0.5,
      allowNewYorkPm: (paramsObj.allowNewYorkPm ?? 1) >= 0.5,
      requireTrendBias: (paramsObj.requireTrendBias ?? 1) >= 0.5,
      requireRejectionConfirm: (paramsObj.requireRejectionConfirm ?? 1) >= 0.5,
      requireInducement: (paramsObj.requireInducement ?? 1) >= 0.5,
      requireSessionSetup: (paramsObj.requireSessionSetup ?? 0) >= 0.5,
      requireQuarterlyTheory: (paramsObj.requireQuarterlyTheory ?? 0) >= 0.5,
      requireSmt: (paramsObj.requireSmt ?? 0) >= 0.5,
      refineFromHtf: (paramsObj.refineFromHtf ?? 0) >= 0.5,
      avoidHvnChop: (paramsObj.avoidHvnChop ?? 0) >= 0.5,
      smtContext: smtContext ?? null,
      htfContext: htfContext ?? null,
    });

    statusNote = alchRes.statusNote;
    unifiedSignals = alchRes.signals.map((s) => ({
      idx: s.idx,
      side: s.side,
      entryType: 'market',
      entryPrice: s.entryPrice,
      slPrice: s.slPrice,
      tpPrice: s.tpPrice,
      badge: s.badge,
    }));
  }

  if (statusNote && unifiedSignals.length === 0) {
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

  const signalsByIdx = new Map<number, UnifiedSignal>();
  for (const s of unifiedSignals) {
    if (!signalsByIdx.has(s.idx)) signalsByIdx.set(s.idx, s);
  }

  let balance = startingBalance;
  let positions: OpenPosition[] = [];
  const partialTakenIds = new Set<string>();
  const partialPriceById = new Map<string, number>();
  const riskById = new Map<string, number>();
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
            const r = riskById.get(pos.id) ?? 0;
            const beSl =
              pos.side === 'buy' ? pos.entryPrice + r * 0.05 : pos.entryPrice - r * 0.05;
            if (part.remainingPosition) {
              nextPositions.push({ ...part.remainingPosition, stopLoss: beSl });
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

      if (sig.entryType === 'limit') {
        // Honest intrabar Limit fill + same-bar conservative SL-before-TP check via broker engine
        const limitOrd = createPendingOrder({
          symbol,
          side: sig.side,
          type: 'limit',
          entryPrice: sig.entryPrice,
          stopLoss: sig.slPrice,
          takeProfit: sig.tpPrice,
          lots,
          time: bar.time,
          timeframe,
          tag: sig.badge,
        });
        const fillRes = processBarForBroker({
          symbol,
          bar,
          pendingOrders: [limitOrd],
          positions: [],
          friction,
        });
        for (const fo of fillRes.filledOrders) {
          const pos = fo.position;
          const risk = Math.abs(pos.entryPrice - (pos.stopLoss ?? sig.slPrice));
          riskById.set(pos.id, risk);
          if (usePartialBe && risk > 0) {
            partialPriceById.set(
              pos.id,
              sig.side === 'buy'
                ? pos.entryPrice + risk * partialRR
                : pos.entryPrice - risk * partialRR
            );
          }
          markers.push({
            time: bar.time,
            price: pos.entryPrice,
            side: sig.side,
            type: 'entry',
            label: sig.badge,
            tradeId: pos.id,
          });
        }
        positions = fillRes.positions;
        for (const t of fillRes.newlyClosed) recordClosed(t);
      } else {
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
        const risk = Math.abs(sig.entryPrice - sig.slPrice);
        riskById.set(pos.id, risk);
        if (usePartialBe) {
          partialPriceById.set(
            pos.id,
            sig.side === 'buy'
              ? sig.entryPrice + risk * partialRR
              : sig.entryPrice - risk * partialRR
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

export interface OptimizationRow {
  params: Record<string, number>;
  netProfitUsd: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  trades: number;
}

/**
 * Parameter grid optimizer sweeping the first two numeric parameters of the selected strategy.
 */
export function optimizeStrategyParams(options: RunStrategyOptions): OptimizationRow[] {
  const { strategy } = options;
  const numericParams = strategy.params.filter((p) => p.kind !== 'boolean');
  if (numericParams.length === 0) return [];

  const p0 = numericParams[0];
  const p1 = numericParams[1];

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
