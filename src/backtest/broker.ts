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
  const spec = INSTRUMENTS[symbol];
  const halfSpread = pipsToPrice(friction.spreadPips / 2, symbol);
  const slippage = pipsToPrice(friction.slippagePips, symbol);

  // Buying (entering long or closing short) fills at Ask + slippage
  // Selling (entering short or closing long) fills at Bid - slippage
  const effectiveSide: OrderSide = isClosing ? (side === 'buy' ? 'sell' : 'buy') : side;
  const raw = effectiveSide === 'buy' ? midPrice + halfSpread + slippage : midPrice - halfSpread - slippage;
  return Number(Math.max(spec.tickSize, raw).toFixed(spec.decimals));
}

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
}): OpenPosition {
  const fillPrice = applyExecutionFriction(params.symbol, params.side, params.midPrice, params.friction, false);
  const commissionUsd = Number((params.lots * params.friction.commissionPerLot).toFixed(2));
  const initialRiskUsd =
    params.stopLoss != null
      ? Math.max(1, Math.abs(calculatePnlUsd(params.symbol, params.side, fillPrice, params.stopLoss, params.lots)))
      : Math.max(1, Math.abs(calculatePnlUsd(params.symbol, params.side, fillPrice, fillPrice * 0.995, params.lots)));

  return {
    id: `pos_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    symbol: params.symbol,
    side: params.side,
    entryPrice: fillPrice,
    entryTime: params.time,
    lots: params.lots,
    initialLots: params.lots,
    stopLoss: params.stopLoss,
    takeProfit: params.takeProfit,
    initialRiskUsd,
    commissionUsd,
    timeframe: params.timeframe,
    tag: params.tag,
    notes: params.notes,
    entryScreenshot: params.entryScreenshot,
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
    id: `ord_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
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
}): {
  closedTrade: ClosedTrade;
  remainingPosition: OpenPosition | null;
} {
  const { position, exitMidPrice, exitTime, fraction, reason, friction, exactFillPrice, exitScreenshot } = params;
  const spec = INSTRUMENTS[position.symbol];
  const clampedFraction = Math.min(1, Math.max(0.01, fraction));
  const rawCloseLots = position.lots * clampedFraction;
  const closeLots =
    clampedFraction >= 0.999
      ? position.lots
      : Math.max(spec.minLot, Number((Math.floor(rawCloseLots / spec.lotStep) * spec.lotStep).toFixed(2)));

  const actualCloseLots = Math.min(position.lots, closeLots);
  const remainingLots = Number((position.lots - actualCloseLots).toFixed(2));
  const fillPrice =
    exactFillPrice != null
      ? exactFillPrice
      : applyExecutionFriction(position.symbol, position.side, exitMidPrice, friction, true);

  const grossPnl = calculatePnlUsd(position.symbol, position.side, position.entryPrice, fillPrice, actualCloseLots);
  const closeCommission = Number((actualCloseLots * friction.commissionPerLot * 0.5).toFixed(2));
  const proportionalEntryComm = Number(
    (position.commissionUsd * (actualCloseLots / Math.max(spec.minLot, position.lots))).toFixed(2)
  );
  const totalComm = Number((proportionalEntryComm + closeCommission).toFixed(2));
  const netPnl = Number((grossPnl - totalComm).toFixed(2));

  const priceDiff = position.side === 'buy' ? fillPrice - position.entryPrice : position.entryPrice - fillPrice;
  const pnlPips = Number(priceToPips(priceDiff, position.symbol).toFixed(1));
  const proportionalRisk = position.initialRiskUsd * (actualCloseLots / Math.max(spec.minLot, position.initialLots));
  const rMultiple = proportionalRisk > 0 ? Number((netPnl / proportionalRisk).toFixed(2)) : 0;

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
    exitReason: remainingLots >= spec.minLot ? 'partial' : reason,
    timeframe: position.timeframe,
    tags: position.tag ? [position.tag] : [],
    notes: position.notes || '',
    entryScreenshot: position.entryScreenshot,
    exitScreenshot,
    session: getTradingSession(position.entryTime),
  };

  const remainingPosition: OpenPosition | null =
    remainingLots >= spec.minLot
      ? {
          ...position,
          lots: remainingLots,
          commissionUsd: Number(Math.max(0, position.commissionUsd - proportionalEntryComm).toFixed(2)),
        }
      : null;

  return { closedTrade, remainingPosition };
}

/**
 * Evaluates all pending orders and open positions for a symbol on a new replay/backtest bar.
 * Conservative execution priority: if both SL and TP sit inside the same candle range, SL triggers first.
 */
export function processBarForBroker(params: {
  symbol: SymbolId;
  bar: Candle;
  pendingOrders: PendingOrder[];
  positions: OpenPosition[];
  friction: InstrumentFriction;
}): {
  pendingOrders: PendingOrder[];
  positions: OpenPosition[];
  newlyClosed: ClosedTrade[];
} {
  const { symbol, bar, friction } = params;
  const remainingPending: PendingOrder[] = [];
  const activePositions: OpenPosition[] = [...params.positions];
  const newlyClosed: ClosedTrade[] = [];

  // 1. Check Pending Orders (Limit / Stop)
  for (const ord of params.pendingOrders) {
    if (ord.symbol !== symbol) {
      remainingPending.push(ord);
      continue;
    }

    let triggered = false;
    if (ord.type === 'limit') {
      triggered = ord.side === 'buy' ? bar.low <= ord.entryPrice : bar.high >= ord.entryPrice;
    } else if (ord.type === 'stop') {
      triggered = ord.side === 'buy' ? bar.high >= ord.entryPrice : bar.low <= ord.entryPrice;
    }

    if (triggered) {
      const commissionUsd = Number((ord.lots * friction.commissionPerLot).toFixed(2));
      const initialRiskUsd =
        ord.stopLoss != null
          ? Math.max(1, Math.abs(calculatePnlUsd(symbol, ord.side, ord.entryPrice, ord.stopLoss, ord.lots)))
          : Math.max(1, Math.abs(calculatePnlUsd(symbol, ord.side, ord.entryPrice, ord.entryPrice * 0.995, ord.lots)));
      activePositions.push({
        id: `pos_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        symbol: ord.symbol,
        side: ord.side,
        entryPrice: ord.entryPrice,
        entryTime: bar.time,
        lots: ord.lots,
        initialLots: ord.lots,
        stopLoss: ord.stopLoss,
        takeProfit: ord.takeProfit,
        initialRiskUsd,
        commissionUsd,
        timeframe: ord.timeframe,
        tag: ord.tag,
      });
    } else {
      remainingPending.push(ord);
    }
  }

  // 2. Check Open Positions for SL / TP hits
  const survivingPositions: OpenPosition[] = [];
  for (const pos of activePositions) {
    if (pos.symbol !== symbol) {
      survivingPositions.push(pos);
      continue;
    }

    const slHit =
      pos.stopLoss != null &&
      (pos.side === 'buy' ? bar.low <= pos.stopLoss : bar.high >= pos.stopLoss);
    const tpHit =
      pos.takeProfit != null &&
      (pos.side === 'buy' ? bar.high >= pos.takeProfit : bar.low <= pos.takeProfit);

    if (slHit) {
      const { closedTrade } = closePositionPartialOrFull({
        position: pos,
        exitMidPrice: pos.stopLoss!,
        exactFillPrice: pos.stopLoss!,
        exitTime: bar.time,
        fraction: 1,
        reason: 'sl',
        friction,
      });
      newlyClosed.push(closedTrade);
    } else if (tpHit) {
      const { closedTrade } = closePositionPartialOrFull({
        position: pos,
        exitMidPrice: pos.takeProfit!,
        exactFillPrice: pos.takeProfit!,
        exitTime: bar.time,
        fraction: 1,
        reason: 'tp',
        friction,
      });
      newlyClosed.push(closedTrade);
    } else {
      survivingPositions.push(pos);
    }
  }

  return {
    pendingOrders: remainingPending,
    positions: survivingPositions,
    newlyClosed,
  };
}

export function getPositionUnrealized(
  pos: OpenPosition,
  currentPrice: number
): { pnlUsd: number; pnlPips: number; rMultiple: number } {
  const pnlUsd = Number(calculatePnlUsd(pos.symbol, pos.side, pos.entryPrice, currentPrice, pos.lots).toFixed(2));
  const diff = pos.side === 'buy' ? currentPrice - pos.entryPrice : pos.entryPrice - currentPrice;
  const pnlPips = Number(priceToPips(diff, pos.symbol).toFixed(1));
  const rMultiple = pos.initialRiskUsd > 0 ? Number((pnlUsd / pos.initialRiskUsd).toFixed(2)) : 0;
  return { pnlUsd, pnlPips, rMultiple };
}
