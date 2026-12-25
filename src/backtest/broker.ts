import {
  Candle,
  ClosedTrade,
  InstrumentFriction,
  OpenPosition,
  OrderSide,
  OrderType,
  PendingOrder,
  SymbolId,
  Timeframe,
} from '../data/types';
import {
  INSTRUMENTS,
  calculatePnlUsd,
  getTradingSession,
  pipsToPrice,
  priceToPips,
} from '../data/instruments';

export function getDefaultFriction(symbol: SymbolId): InstrumentFriction {
  const spec = INSTRUMENTS[symbol];
  return {
    spreadPips: spec.defaultSpreadPips,
    commissionPerLot: spec.defaultCommissionPerLot,
    slippagePips: spec.defaultSlippagePips,
  };
}

function roundPrice(symbol: SymbolId, raw: number): number {
  const spec = INSTRUMENTS[symbol];
  return Number(Math.max(spec.tickSize, raw).toFixed(spec.decimals));
}

function computePlannedR(
  side: OrderSide,
  entryPrice: number,
  stopLoss: number | null,
  takeProfit: number | null
): number | null {
  if (stopLoss == null || takeProfit == null) return null;
  const risk = side === 'buy' ? entryPrice - stopLoss : stopLoss - entryPrice;
  const reward = side === 'buy' ? takeProfit - entryPrice : entryPrice - takeProfit;
  if (risk <= 0 || reward <= 0) return null;
  return Number((reward / risk).toFixed(2));
}

let brokerIdSeq = 0;
function nextBrokerId(prefix: string): string {
  brokerIdSeq = (brokerIdSeq + 1) & 0xfffffff;
  return `${prefix}_${Date.now()}_${brokerIdSeq}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Applies realistic market friction (half-spread + slippage) to execution price.
 */
export function applyExecutionFriction(
  symbol: SymbolId,
  side: OrderSide,
  midPrice: number,
  friction: InstrumentFriction,
  isClosing = false
): number {
  const safeMid = Number.isFinite(midPrice) && midPrice > 0 ? midPrice : INSTRUMENTS[symbol].basePrice;
  const safeSpread = Number.isFinite(friction?.spreadPips) && friction.spreadPips >= 0 ? friction.spreadPips : 0;
  const safeSlippage =
    Number.isFinite(friction?.slippagePips) && friction.slippagePips >= 0 ? friction.slippagePips : 0;
  const halfSpread = pipsToPrice(safeSpread / 2, symbol);
  const slippage = pipsToPrice(safeSlippage, symbol);

  // Buying (entering long or closing short) fills at Ask + slippage
  // Selling (entering short or closing long) fills at Bid - slippage
  const effectiveSide: OrderSide = isClosing ? (side === 'buy' ? 'sell' : 'buy') : side;
  const raw =
    effectiveSide === 'buy' ? safeMid + halfSpread + slippage : safeMid - halfSpread - slippage;
  return roundPrice(symbol, raw);
}

/**
 * `commissionPerLot` is a ROUND-TURN fee:
 * 50% is charged on entry and 50% on exit (proportionally across partial closes).
 */
export function createMarketPosition(params: {
  symbol: SymbolId;
  side: OrderSide;
  midPrice: number;
  time: number;
  lots: number;
  stopLoss: number | null;
  takeProfit: number | null;
  timeframe: Timeframe;
  friction: InstrumentFriction;
  tag?: string;
  notes?: string;
  entryScreenshot?: string;
  hasEntryScreenshot?: boolean;
  checklist?: string[];
}): OpenPosition {
  const fillPrice = applyExecutionFriction(
    params.symbol,
    params.side,
    params.midPrice,
    params.friction,
    false
  );
  // Half of round-turn commission charged on entry
  const entryCommissionUsd = Number((params.lots * params.friction.commissionPerLot * 0.5).toFixed(4));
  const safeStopLoss = params.stopLoss != null && Number.isFinite(params.stopLoss) ? params.stopLoss : null;
  const rawRisk =
    safeStopLoss != null
      ? Math.abs(calculatePnlUsd(params.symbol, params.side, fillPrice, safeStopLoss, params.lots))
      : Math.abs(calculatePnlUsd(params.symbol, params.side, fillPrice, fillPrice * 0.995, params.lots));
  const initialRiskUsd = Number.isFinite(rawRisk) ? Math.max(1, rawRisk) : 1;

  return {
    id: nextBrokerId('pos'),
    symbol: params.symbol,
    side: params.side,
    entryPrice: fillPrice,
    entryTime: params.time,
    lots: params.lots,
    initialLots: params.lots,
    stopLoss: safeStopLoss,
    takeProfit: params.takeProfit != null && Number.isFinite(params.takeProfit) ? params.takeProfit : null,
    initialRiskUsd,
    commissionUsd: Number.isFinite(entryCommissionUsd) ? entryCommissionUsd : 0,
    timeframe: params.timeframe,
    tag: params.tag,
    notes: params.notes,
    entryScreenshot: params.entryScreenshot,
    hasEntryScreenshot: params.hasEntryScreenshot ?? Boolean(params.entryScreenshot),
    maePrice: fillPrice,
    mfePrice: fillPrice,
    plannedR: computePlannedR(params.side, fillPrice, safeStopLoss, params.takeProfit),
    checklist: params.checklist ? [...params.checklist] : [],
  };
}

export function createPendingOrder(params: {
  symbol: SymbolId;
  side: OrderSide;
  type: Exclude<OrderType, 'market'>;
  entryPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  lots: number;
  time: number;
  timeframe: Timeframe;
  tag?: string;
}): PendingOrder {
  return {
    id: nextBrokerId('ord'),
    symbol: params.symbol,
    side: params.side,
    type: params.type,
    entryPrice: params.entryPrice,
    stopLoss: params.stopLoss,
    takeProfit: params.takeProfit,
    lots: params.lots,
    createdAt: params.time,
    timeframe: params.timeframe,
    tag: params.tag,
  };
}

export function closePositionPartialOrFull(params: {
  position: OpenPosition;
  exitMidPrice: number;
  exitTime: number;
  fraction: number; // 0.25, 0.5, 1.0
  reason: ClosedTrade['exitReason'];
  friction: InstrumentFriction;
  exactFillPrice?: number;
  exitScreenshot?: string;
  hasExitScreenshot?: boolean;
}): {
  closedTrade: ClosedTrade;
  remainingPosition: OpenPosition | null;
} {
  const {
    position,
    exitMidPrice,
    exitTime,
    fraction,
    reason,
    friction,
    exactFillPrice,
    exitScreenshot,
    hasExitScreenshot,
  } = params;
  const spec = INSTRUMENTS[position.symbol];
  const safeFraction = Number.isFinite(fraction) ? fraction : 1;
  const clampedFraction = Math.min(1, Math.max(0.01, safeFraction));
  const rawCloseLots = position.lots * clampedFraction;
  const closeLots =
    clampedFraction >= 0.999
      ? position.lots
      : Math.max(spec.minLot, Number((Math.floor(rawCloseLots / spec.lotStep) * spec.lotStep).toFixed(2)));

  const actualCloseLots = Math.min(position.lots, closeLots);
  const remainingLots = Number((position.lots - actualCloseLots).toFixed(2));
  const isFullClose = remainingLots < spec.minLot;

  const fillPrice =
    exactFillPrice != null && Number.isFinite(exactFillPrice)
      ? exactFillPrice
      : applyExecutionFriction(position.symbol, position.side, exitMidPrice, friction, true);

  const grossPnl = calculatePnlUsd(
    position.symbol,
    position.side,
    position.entryPrice,
    fillPrice,
    actualCloseLots
  );

  // Round-turn commission: 50% at entry (allocated proportionally), 50% at exit for actualCloseLots
  const closeCommission = actualCloseLots * friction.commissionPerLot * 0.5;
  const proportionalEntryComm = isFullClose
    ? position.commissionUsd
    : position.commissionUsd * (actualCloseLots / Math.max(spec.minLot, position.lots));
  const totalComm = Number((proportionalEntryComm + closeCommission).toFixed(2));
  const netPnl = Number((grossPnl - totalComm).toFixed(2));

  const priceDiff =
    position.side === 'buy' ? fillPrice - position.entryPrice : position.entryPrice - fillPrice;
  const pnlPips = Number(priceToPips(priceDiff, position.symbol).toFixed(1));
  const proportionalRisk =
    position.initialRiskUsd * (actualCloseLots / Math.max(spec.minLot, position.initialLots));
  const rMultiple = proportionalRisk > 0 ? Number((netPnl / proportionalRisk).toFixed(2)) : 0;

  // Compute MAE / MFE in price and R
  const maePrice =
    position.maePrice != null
      ? position.side === 'buy'
        ? Math.min(position.maePrice, fillPrice)
        : Math.max(position.maePrice, fillPrice)
      : position.side === 'buy'
        ? Math.min(position.entryPrice, fillPrice)
        : Math.max(position.entryPrice, fillPrice);
  const mfePrice =
    position.mfePrice != null
      ? position.side === 'buy'
        ? Math.max(position.mfePrice, fillPrice)
        : Math.min(position.mfePrice, fillPrice)
      : position.side === 'buy'
        ? Math.max(position.entryPrice, fillPrice)
        : Math.min(position.entryPrice, fillPrice);

  const maeUsd = Math.min(
    0,
    calculatePnlUsd(position.symbol, position.side, position.entryPrice, maePrice, actualCloseLots)
  );
  const mfeUsd = Math.max(
    0,
    calculatePnlUsd(position.symbol, position.side, position.entryPrice, mfePrice, actualCloseLots)
  );
  const maeR = proportionalRisk > 0 ? Number((maeUsd / proportionalRisk).toFixed(2)) : 0;
  const mfeR = proportionalRisk > 0 ? Number((mfeUsd / proportionalRisk).toFixed(2)) : 0;

  const closedTrade: ClosedTrade = {
    id: `trd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    symbol: position.symbol,
    side: position.side,
    entryPrice: position.entryPrice,
    exitPrice: fillPrice,
    entryTime: position.entryTime,
    exitTime,
    lots: actualCloseLots,
    pnlUsd: netPnl,
    pnlPips,
    rMultiple,
    commissionUsd: totalComm,
    exitReason: !isFullClose ? 'partial' : reason,
    timeframe: position.timeframe,
    tags: position.tag ? [position.tag] : [],
    notes: position.notes || '',
    entryScreenshot: position.entryScreenshot,
    exitScreenshot,
    hasEntryScreenshot: position.hasEntryScreenshot ?? Boolean(position.entryScreenshot),
    hasExitScreenshot: hasExitScreenshot ?? Boolean(exitScreenshot),
    session: getTradingSession(position.entryTime),
    maePrice: roundPrice(position.symbol, maePrice),
    mfePrice: roundPrice(position.symbol, mfePrice),
    maeR,
    mfeR,
    plannedR:
      position.plannedR !== undefined
        ? position.plannedR
        : computePlannedR(position.side, position.entryPrice, position.stopLoss, position.takeProfit),
    durationSec: Math.max(0, exitTime - position.entryTime),
    followedPlan: true,
    mistakes: [],
    checklist: position.checklist ? [...position.checklist] : [],
  };

  const remainingPosition: OpenPosition | null = !isFullClose
    ? {
        ...position,
        lots: remainingLots,
        commissionUsd: Number(Math.max(0, position.commissionUsd - proportionalEntryComm).toFixed(4)),
      }
    : null;

  return { closedTrade, remainingPosition };
}

export interface BrokerProtectionRules {
  autoBreakEvenEnabled?: boolean;
  autoBreakEvenTriggerPips?: number;
  autoBreakEvenOffsetPips?: number;
  trailingStopEnabled?: boolean;
  trailingStopPips?: number;
}

export interface BrokerSlModification {
  positionId: string;
  symbol: SymbolId;
  side: OrderSide;
  lots: number;
  entryPrice: number;
  oldSl: number | null;
  newSl: number;
  takeProfit: number | null;
  price: number;
  reason: 'breakeven' | 'trailing';
  time: number;
}

/**
 * Evaluates all pending orders and open positions for a symbol on a new replay/backtest bar.
 * Gap-aware fills:
 * - Limit orders fill at `min(entry, bar.open) + halfSpread` (buy) / `max(entry, bar.open) - halfSpread` (sell).
 * - Stop orders fill at `max(entry, bar.open) + halfSpread + slippage` (buy) / `min(entry, bar.open) - halfSpread - slippage` (sell).
 * - Stop-loss fills at `bar.open +/- adverse slippage` if the bar gaps past SL, else `SL +/- adverse slippage`.
 * - Take-profit fills at `bar.open` if the bar gaps past TP in favour, else `TP`.
 * - Conservative priority: if both SL and TP sit inside the same candle range, SL triggers first.
 * - Optional Exness-style Auto Break-Even & Trailing Stop adjustments run on surviving positions.
 */
export function processBarForBroker(params: {
  symbol: SymbolId;
  bar: Candle;
  pendingOrders: PendingOrder[];
  positions: OpenPosition[];
  friction: InstrumentFriction;
  protection?: BrokerProtectionRules;
}): {
  pendingOrders: PendingOrder[];
  positions: OpenPosition[];
  newlyClosed: ClosedTrade[];
  filledOrders: Array<{ order: PendingOrder; position: OpenPosition }>;
  slModifications: BrokerSlModification[];
} {
  const { symbol, bar, friction, protection } = params;
  if (
    !bar ||
    !Number.isFinite(bar.open) ||
    !Number.isFinite(bar.high) ||
    !Number.isFinite(bar.low) ||
    !Number.isFinite(bar.close)
  ) {
    return {
      pendingOrders: params.pendingOrders,
      positions: params.positions,
      newlyClosed: [],
      filledOrders: [],
      slModifications: [],
    };
  }
  const safeSpread = Number.isFinite(friction?.spreadPips) && friction.spreadPips >= 0 ? friction.spreadPips : 0;
  const safeSlippage =
    Number.isFinite(friction?.slippagePips) && friction.slippagePips >= 0 ? friction.slippagePips : 0;
  const halfSpread = pipsToPrice(safeSpread / 2, symbol);
  const slippage = pipsToPrice(safeSlippage, symbol);

  const remainingPending: PendingOrder[] = [];
  const activePositions: OpenPosition[] = [...params.positions];
  const newlyClosed: ClosedTrade[] = [];
  const filledOrders: Array<{ order: PendingOrder; position: OpenPosition }> = [];
  const slModifications: BrokerSlModification[] = [];

  // 1. Check Pending Orders (Limit / Stop) with gap-aware fill pricing
  for (const ord of params.pendingOrders) {
    if (ord.symbol !== symbol) {
      remainingPending.push(ord);
      continue;
    }

    let triggered = false;
    let fillPrice = ord.entryPrice;

    if (ord.type === 'limit') {
      if (ord.side === 'buy' && bar.low <= ord.entryPrice) {
        triggered = true;
        fillPrice = roundPrice(symbol, Math.min(ord.entryPrice, bar.open) + halfSpread);
      } else if (ord.side === 'sell' && bar.high >= ord.entryPrice) {
        triggered = true;
        fillPrice = roundPrice(symbol, Math.max(ord.entryPrice, bar.open) - halfSpread);
      }
    } else if (ord.type === 'stop') {
      if (ord.side === 'buy' && bar.high >= ord.entryPrice) {
        triggered = true;
        fillPrice = roundPrice(symbol, Math.max(ord.entryPrice, bar.open) + halfSpread + slippage);
      } else if (ord.side === 'sell' && bar.low <= ord.entryPrice) {
        triggered = true;
        fillPrice = roundPrice(symbol, Math.min(ord.entryPrice, bar.open) - halfSpread - slippage);
      }
    }

    if (triggered) {
      const entryCommissionUsd = Number((ord.lots * friction.commissionPerLot * 0.5).toFixed(4));
      const rawRisk =
        ord.stopLoss != null && Number.isFinite(ord.stopLoss)
          ? Math.abs(calculatePnlUsd(symbol, ord.side, fillPrice, ord.stopLoss, ord.lots))
          : Math.abs(calculatePnlUsd(symbol, ord.side, fillPrice, fillPrice * 0.995, ord.lots));
      const initialRiskUsd = Number.isFinite(rawRisk) ? Math.max(1, rawRisk) : 1;
      const createdPos: OpenPosition = {
        id: nextBrokerId('pos'),
        symbol: ord.symbol,
        side: ord.side,
        entryPrice: fillPrice,
        entryTime: bar.time,
        lots: ord.lots,
        initialLots: ord.lots,
        stopLoss: ord.stopLoss,
        takeProfit: ord.takeProfit,
        initialRiskUsd,
        commissionUsd: Number.isFinite(entryCommissionUsd) ? entryCommissionUsd : 0,
        timeframe: ord.timeframe,
        tag: ord.tag,
        maePrice: fillPrice,
        mfePrice: fillPrice,
        plannedR: computePlannedR(ord.side, fillPrice, ord.stopLoss, ord.takeProfit),
      };
      activePositions.push(createdPos);
      filledOrders.push({ order: ord, position: createdPos });
    } else {
      remainingPending.push(ord);
    }
  }

  // 2. Check Open Positions for SL / TP hits + update MAE/MFE + Exness Auto BE / Trailing Stop
  const survivingPositions: OpenPosition[] = [];
  for (const pos of activePositions) {
    if (pos.symbol !== symbol) {
      survivingPositions.push(pos);
      continue;
    }

    const updatedMae =
      pos.side === 'buy'
        ? Math.min(pos.maePrice ?? pos.entryPrice, bar.low)
        : Math.max(pos.maePrice ?? pos.entryPrice, bar.high);
    const updatedMfe =
      pos.side === 'buy'
        ? Math.max(pos.mfePrice ?? pos.entryPrice, bar.high)
        : Math.min(pos.mfePrice ?? pos.entryPrice, bar.low);
    let trackedPos: OpenPosition = {
      ...pos,
      maePrice: updatedMae,
      mfePrice: updatedMfe,
    };

    const slHit =
      trackedPos.stopLoss != null &&
      (trackedPos.side === 'buy' ? bar.low <= trackedPos.stopLoss : bar.high >= trackedPos.stopLoss);
    const tpHit =
      trackedPos.takeProfit != null &&
      (trackedPos.side === 'buy'
        ? bar.high >= trackedPos.takeProfit
        : bar.low <= trackedPos.takeProfit);

    if (slHit) {
      const sl = trackedPos.stopLoss!;
      let slFill: number;
      if (trackedPos.side === 'buy') {
        // Long stop-loss sells to close -> adverse slippage lowers fill price
        const base = bar.open <= sl ? bar.open : sl;
        slFill = roundPrice(symbol, base - slippage);
      } else {
        // Short stop-loss buys to close -> adverse slippage raises fill price
        const base = bar.open >= sl ? bar.open : sl;
        slFill = roundPrice(symbol, base + slippage);
      }
      const { closedTrade } = closePositionPartialOrFull({
        position: trackedPos,
        exitMidPrice: slFill,
        exactFillPrice: slFill,
        exitTime: bar.time,
        fraction: 1,
        reason: 'sl',
        friction,
      });
      newlyClosed.push(closedTrade);
    } else if (tpHit) {
      const tp = trackedPos.takeProfit!;
      let tpFill: number;
      if (trackedPos.side === 'buy') {
        tpFill = roundPrice(symbol, bar.open >= tp ? bar.open : tp);
      } else {
        tpFill = roundPrice(symbol, bar.open <= tp ? bar.open : tp);
      }
      const { closedTrade } = closePositionPartialOrFull({
        position: trackedPos,
        exitMidPrice: tpFill,
        exactFillPrice: tpFill,
        exitTime: bar.time,
        fraction: 1,
        reason: 'tp',
        friction,
      });
      newlyClosed.push(closedTrade);
    } else {
      // Exness-style Auto Break-Even & Trailing Stop protection on surviving positions
      if (protection) {
        const favPrice = trackedPos.side === 'buy' ? bar.high : bar.low;
        const profitDist =
          trackedPos.side === 'buy'
            ? favPrice - trackedPos.entryPrice
            : trackedPos.entryPrice - favPrice;
        let nextSl = trackedPos.stopLoss;
        let modReason: 'breakeven' | 'trailing' | null = null;

        if (protection.autoBreakEvenEnabled && (protection.autoBreakEvenTriggerPips ?? 0) > 0) {
          const triggerDist = pipsToPrice(protection.autoBreakEvenTriggerPips!, symbol);
          const rawOffset = protection.autoBreakEvenOffsetPips ?? 0;
          const offsetDist = pipsToPrice(Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0, symbol);
          if (profitDist >= triggerDist) {
            const beSl = roundPrice(
              symbol,
              trackedPos.side === 'buy'
                ? trackedPos.entryPrice + offsetDist
                : trackedPos.entryPrice - offsetDist
            );
            const improves =
              nextSl == null ||
              (trackedPos.side === 'buy' ? beSl > nextSl : beSl < nextSl);
            if (improves) {
              nextSl = beSl;
              modReason = 'breakeven';
            }
          }
        }

        if (protection.trailingStopEnabled && (protection.trailingStopPips ?? 0) > 0) {
          const trailDist = pipsToPrice(protection.trailingStopPips!, symbol);
          if (profitDist >= trailDist) {
            const trailSl = roundPrice(
              symbol,
              trackedPos.side === 'buy' ? favPrice - trailDist : favPrice + trailDist
            );
            const improves =
              nextSl == null ||
              (trackedPos.side === 'buy' ? trailSl > nextSl : trailSl < nextSl);
            if (improves) {
              nextSl = trailSl;
              modReason = 'trailing';
            }
          }
        }

        if (modReason && nextSl != null && nextSl !== trackedPos.stopLoss) {
          slModifications.push({
            positionId: trackedPos.id,
            symbol,
            side: trackedPos.side,
            lots: trackedPos.lots,
            entryPrice: trackedPos.entryPrice,
            oldSl: trackedPos.stopLoss,
            newSl: nextSl,
            takeProfit: trackedPos.takeProfit,
            price: bar.close,
            reason: modReason,
            time: bar.time,
          });
          trackedPos = { ...trackedPos, stopLoss: nextSl };
        }
      }
      survivingPositions.push(trackedPos);
    }
  }

  return {
    pendingOrders: remainingPending,
    positions: survivingPositions,
    newlyClosed,
    filledOrders,
    slModifications,
  };
}

export function getPositionUnrealized(
  pos: OpenPosition,
  currentPrice: number
): { pnlUsd: number; pnlPips: number; rMultiple: number } {
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) {
    return { pnlUsd: 0, pnlPips: 0, rMultiple: 0 };
  }
  const pnlUsd = Number(
    calculatePnlUsd(pos.symbol, pos.side, pos.entryPrice, currentPrice, pos.lots).toFixed(2)
  );
  const diff = pos.side === 'buy' ? currentPrice - pos.entryPrice : pos.entryPrice - currentPrice;
  const pnlPips = Number(priceToPips(diff, pos.symbol).toFixed(1));
  const rMultiple = pos.initialRiskUsd > 0 ? Number((pnlUsd / pos.initialRiskUsd).toFixed(2)) : 0;
  return { pnlUsd, pnlPips, rMultiple };
}
