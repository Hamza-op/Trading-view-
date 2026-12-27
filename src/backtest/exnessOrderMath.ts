import { OrderSide, SymbolId } from '../data/types';
import { INSTRUMENTS, getBaseSymbolKey, pipsToPrice, priceToPips } from '../data/instruments';

export type ExnessBracketUnit = 'price' | 'pips' | 'usd' | 'pct';

export interface ExnessBracketResult {
  price: number | null;
  pips: number;
  usd: number;
  pct: number;
  valid: boolean;
  error: string | null;
}

/**
 * Exness-style pending order classification:
 * - Buy below/at Ask -> Buy Limit; Buy above Ask -> Buy Stop
 * - Sell above/at Bid -> Sell Limit; Sell below Bid -> Sell Stop
 */
export function detectPendingOrderType(
  side: OrderSide,
  openPrice: number,
  bid: number,
  ask: number
): 'limit' | 'stop' {
  if (side === 'buy') {
    return openPrice <= ask ? 'limit' : 'stop';
  }
  return openPrice >= bid ? 'limit' : 'stop';
}

/**
 * Computes exact Exness-accurate TP or SL price, pips, USD P&L, balance %, and validation
 * from any input unit: exact `price`, `pips`, `usd` (money), or `pct` (% of balance).
 */
export function computeExnessBracket(params: {
  kind: 'tp' | 'sl';
  unit: ExnessBracketUnit;
  value: number;
  side: OrderSide;
  entryPrice: number;
  lots: number;
  balance: number;
  pipValuePerLotUsd: number;
  symbol: SymbolId;
}): ExnessBracketResult {
  const { kind, unit, value, side, entryPrice, lots, balance, pipValuePerLotUsd, symbol } = params;
  const spec = INSTRUMENTS[symbol];
  const empty: ExnessBracketResult = {
    price: null,
    pips: 0,
    usd: 0,
    pct: 0,
    valid: true,
    error: null,
  };

  if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(entryPrice) || entryPrice <= 0) {
    return empty;
  }

  const safeLots = Number.isFinite(lots) ? Math.max(spec.minLot, lots) : spec.minLot;
  const safePipVal = Number.isFinite(pipValuePerLotUsd) && pipValuePerLotUsd > 0 ? pipValuePerLotUsd : 1e-9;
  const safeBalance = Number.isFinite(balance) ? Math.max(0, balance) : 0;
  const usdPerPip = Math.max(1e-9, safePipVal * safeLots);
  // Direction of price relative to entry: +1 = above entry, -1 = below entry
  const sign =
    kind === 'tp' ? (side === 'buy' ? 1 : -1) : side === 'buy' ? -1 : 1;

  let price: number;
  let pips: number;
  let usd: number;
  let pct: number;

  if (unit === 'price') {
    price = Number(value.toFixed(spec.decimals));
    const signedPriceDist = (price - entryPrice) * sign;
    if (signedPriceDist <= 0) {
      const label = kind === 'tp' ? 'Take Profit' : 'Stop Loss';
      const expectedDir = sign > 0 ? 'above' : 'below';
      return {
        price,
        pips: Number(priceToPips(signedPriceDist, symbol).toFixed(1)),
        usd: Number((priceToPips(signedPriceDist, symbol) * usdPerPip).toFixed(2)),
        pct: safeBalance > 0 ? Number(((priceToPips(signedPriceDist, symbol) * usdPerPip) / safeBalance * 100).toFixed(2)) : 0,
        valid: false,
        error: `${label} must be ${expectedDir} entry (${entryPrice.toFixed(spec.decimals)})`,
      };
    }
    pips = Number(priceToPips(signedPriceDist, symbol).toFixed(1));
    usd = Number((pips * usdPerPip).toFixed(2));
    pct = safeBalance > 0 ? Number(((usd / safeBalance) * 100).toFixed(2)) : 0;
  } else if (unit === 'pips') {
    pips = Number(value.toFixed(1));
    price = Number(Math.max(spec.tickSize, entryPrice + sign * pipsToPrice(pips, symbol)).toFixed(spec.decimals));
    usd = Number((pips * usdPerPip).toFixed(2));
    pct = safeBalance > 0 ? Number(((usd / safeBalance) * 100).toFixed(2)) : 0;
  } else if (unit === 'usd') {
    usd = Number(value.toFixed(2));
    pips = Number((usd / usdPerPip).toFixed(1));
    price = Number(Math.max(spec.tickSize, entryPrice + sign * pipsToPrice(pips, symbol)).toFixed(spec.decimals));
    pct = safeBalance > 0 ? Number(((usd / safeBalance) * 100).toFixed(2)) : 0;
  } else {
    // pct (% of balance)
    pct = Number(value.toFixed(2));
    usd = Number((safeBalance * (pct / 100)).toFixed(2));
    pips = Number((usd / usdPerPip).toFixed(1));
    price = Number(Math.max(spec.tickSize, entryPrice + sign * pipsToPrice(pips, symbol)).toFixed(spec.decimals));
  }

  return {
    price,
    pips,
    usd,
    pct,
    valid: true,
    error: null,
  };
}

/**
 * Computes approximate Exness margin required in USD for a position at a given leverage.
 */
export function computeOrderMarginUsd(
  symbol: SymbolId,
  lots: number,
  entryPrice: number,
  leverage: number
): number {
  const spec = INSTRUMENTS[symbol];
  const safeLev = Number.isFinite(leverage) ? Math.max(1, leverage) : 1;
  const safeLots = Number.isFinite(lots) ? Math.max(0, lots) : 0;
  if (safeLots <= 0 || !Number.isFinite(entryPrice) || entryPrice <= 0) return 0;
  // For USD-base pairs (USDJPY, USDCAD, USDCHF), notional USD is lots * contractSize directly;
  // for GBP-quoted pairs/indices (EURGBP, UK100) approximate GBP->USD (~1.27);
  // for XXX/USD pairs, Metals, Commodities, ETFs, US Indices, and Crypto: lots * contractSize * entryPrice.
  const base = getBaseSymbolKey(symbol);
  const isUsdBase = base === 'USDJPY' || base === 'USDCAD' || base === 'USDCHF';
  const quoteToUsd = base === 'EURGBP' || base === 'UK100' ? 1.27 : 1;
  const notionalUsd = isUsdBase
    ? safeLots * spec.contractSize
    : safeLots * spec.contractSize * entryPrice * quoteToUsd;
  return Number((notionalUsd / safeLev).toFixed(2));
}

export function formatOrderVolumeUnits(symbol: SymbolId, lots: number): string {
  const spec = INSTRUMENTS[symbol];
  const base = getBaseSymbolKey(symbol);
  const units = lots * spec.contractSize;
  if (base === 'XAUUSD' || base === 'XAGUSD') {
    return `${units.toLocaleString(undefined, { maximumFractionDigits: 2 })} oz`;
  }
  if (base === 'USOIL') return `${units.toLocaleString(undefined, { maximumFractionDigits: 2 })} bbl`;
  if (base === 'BTCUSD') return `${units.toLocaleString(undefined, { maximumFractionDigits: 4 })} BTC`;
  if (base === 'EURUSD' || base === 'EURGBP') return `${Math.round(units).toLocaleString()} EUR`;
  if (base === 'GBPUSD') return `${Math.round(units).toLocaleString()} GBP`;
  if (base === 'AUDUSD') return `${Math.round(units).toLocaleString()} AUD`;
  if (base === 'NZDUSD') return `${Math.round(units).toLocaleString()} NZD`;
  if (base === 'USDJPY' || base === 'USDCAD' || base === 'USDCHF') {
    return `${Math.round(units).toLocaleString()} USD`;
  }
  if (base === 'SPY' || base === 'VOO' || base === 'DIA' || base === 'AGG') {
    return `${units.toLocaleString(undefined, { maximumFractionDigits: 2 })} shares`;
  }
  return `${units.toLocaleString(undefined, { maximumFractionDigits: 2 })} contracts`;
}
