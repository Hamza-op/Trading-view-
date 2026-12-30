import { Candle, SymbolId, Timeframe } from '../../data/types';
import { calcATR } from '../calculations';
import {
  MsnrSensitivityPreset,
  getOptimalMsnrSwingLength,
  syncHtfCandlesWithLtf,
} from './msnrKeyLevels';

export type AuraKeyLevelKind =
  | 'A'
  | 'V'
  | 'OCL_BULL'
  | 'OCL_BEAR'
  | 'RBS'
  | 'SBR'
  | 'QML_BULL'
  | 'QML_BEAR'
  | 'CE_BULL'
  | 'CE_BEAR';

export type AuraSelectionMode = 'first_last' | 'best_one' | 'all';

export interface AuraKeyLevel {
  id: string;
  kind: AuraKeyLevelKind;
  side: 'bull' | 'bear';
  /** Exact f64 IEEE-754 key level price (line-chart body close or exact 50% wick midpoint for 0.5 CE). */
  price: number;
  invalidationPrice: number;
  originIdx: number;
  originTime: number;
  confirmIdx: number;
  confirmTime: number;
  timeframe: Timeframe;
  /** Always false on emitted levels — strictly unused only. */
  used: false;
  invalidated: false;
  hasTurtleSoup: boolean;
  hasEngulfing: boolean;
  hasFvg: boolean;
  hasQmlOclConfluence: boolean;
  /** Never refine QML into a lower timeframe (Lecture 12). */
  noRefine?: boolean;
  /** Role within the active swing leg beyond 50% (Lectures 1 & 10). */
  waveRole?: 'first' | 'last';
  /** Highlighted #1 selected level per side via Lecture 10 strength hierarchy. */
  isBestSelection?: boolean;
  /** True when this is a direction-aligned LTF refinement of an HTF key level (Lecture 3). */
  isRefined?: boolean;
  refinedForTf?: Timeframe;
  /** Strength score (Lecture 7 & 10). */
  auraScore: number;
  label: string;
  strengthTag?: string;
}

export interface ExternalSwingLeg {
  high: number;
  low: number;
  highIdx: number;
  lowIdx: number;
  highTime: number;
  lowTime: number;
  eq50: number;
  direction: 'bull' | 'bear';
}

export interface AuraMsnrOptions {
  swingLength?: number;
  sensitivityPreset?: MsnrSensitivityPreset;
  selectionMode?: AuraSelectionMode;
  /** Lecture 6/7/10: Buy levels strictly <50% (Discount), Sell levels strictly >50% (Premium). Default true. */
  enforce50Filter?: boolean;
  /** Lecture 1/3/7: A & V levels require 2- or 3-candle Turtle Soup wick sweep. Default true. */
  enforceTurtleSoupAV?: boolean;
  /** Lecture 2: Invalidate an untouched level if price sweeps nearby opposing liquidity and reverses away. Default true. */
  enforceLiquidityInvalidation?: boolean;
  showAV?: boolean;
  showOcl?: boolean;
  showFlip?: boolean;
  showQml?: boolean;
  showCe05?: boolean;
}

export interface AuraMultiTimeframeInput {
  symbol: SymbolId;
  activeTimeframe: Timeframe;
  activeCandles: Candle[];
  htfCandlesByTf: Partial<Record<Timeframe, Candle[]>>;
  higherTimeframes: Timeframe[];
  options: AuraMsnrOptions;
}

export interface AuraMultiTimeframeResult {
  levels: AuraKeyLevel[];
  externalLeg: ExternalSwingLeg | null;
}

/**
 * Lecture 4 fixed Per-Timeframe Color Coding so every level's owning timeframe is unmistakable.
 */
export const AURA_TF_COLORS: Record<Timeframe, string> = {
  '1M': '#E2E8F0', // Silver/White
  '1W': '#F59E0B', // Gold/Amber
  '1D': '#F23645', // Red
  '4H': '#3B82F6', // Blue
  '1H': '#10B981', // Emerald Green
  '30m': '#A855F7', // Purple
  '15m': '#06B6D4', // Cyan
  '5m': '#FB7185', // Rose
  '3m': '#94A3B8',
  '1m': '#94A3B8',
};

const TF_RANK: Record<Timeframe, number> = {
  '1m': 1,
  '3m': 2,
  '5m': 3,
  '15m': 4,
  '30m': 5,
  '1H': 6,
  '4H': 7,
  '1D': 8,
  '1W': 9,
  '1M': 10,
};

/**
 * Lecture 10 & 11 Skip-One-Timeframe Alignment Map:
 *   1M -> 1D | 1W -> 4H | 1D -> 1H | 4H -> 30m | 1H -> 15m | 30m -> 5m
 */
export function getAuraSkipOneStructuralTf(htf: Timeframe): Timeframe | null {
  switch (htf) {
    case '1M':
      return '1D';
    case '1W':
      return '4H';
    case '1D':
      return '1H';
    case '4H':
      return '30m';
    case '1H':
      return '15m';
    case '30m':
      return '5m';
    default:
      return null;
  }
}

/**
 * Clean Aura Forex 8-Timeframe Top-Down Hierarchy (1M, 1W, 1D, 4H, 1H, 30m, 15m, 5m).
 * Never refines below 5m (Lectures 3, 11, 12).
 */
export function getAuraAutoHigherTimeframes(activeTf: Timeframe): Timeframe[] {
  switch (activeTf) {
    case '1m':
    case '3m':
      return ['5m', '15m', '1H', '4H'];
    case '5m':
      return ['15m', '30m', '1H', '4H'];
    case '15m':
      return ['1H', '4H'];
    case '30m':
      return ['4H'];
    case '1H':
      return ['4H', '1D'];
    case '4H':
      return [];
    case '1D':
    case '1W':
    case '1M':
    default:
      return [];
  }
}

export function resolveAuraMsnrHigherTimeframes(
  params: Record<string, number | string | boolean>,
  activeTf: Timeframe
): Timeframe[] {
  const mode = String(params.mtfMode ?? 'auto');
  if (mode === 'off') return [];
  const activeRank = TF_RANK[activeTf] ?? 0;
  if (mode === 'custom') {
    const candidates: Timeframe[] = ['15m', '30m', '1H', '4H', '1D', '1W', '1M'];
    return candidates.filter((tf) => (TF_RANK[tf] ?? 0) > activeRank && params[`mtf${tf}`] === true);
  }
  return getAuraAutoHigherTimeframes(activeTf);
}

function bodyTop(c: Candle): number {
  return Math.max(c.open, c.close);
}

function bodyBot(c: Candle): number {
  return Math.min(c.open, c.close);
}

function bodySize(c: Candle): number {
  return Math.abs(c.close - c.open);
}

function candleRange(c: Candle): number {
  return Math.max(0, c.high - c.low);
}

/**
 * Strictly causal active External Swing Leg for Aura's 50% Premium/Discount filter
 * (Lectures 6, 7, 10). Identifies the recent major external High & Low without lookahead.
 */
export function computeExternalSwingLeg(candles: Candle[], swingLen = 3): ExternalSwingLeg | null {
  const n = candles.length;
  if (n < 8) return null;

  const lookback = Math.min(n, Math.max(36, swingLen * 22));
  const start = n - lookback;

  let highIdx = start;
  let lowIdx = start;
  for (let i = start + 1; i < n; i++) {
    if (candles[i].high >= candles[highIdx].high) highIdx = i;
    if (candles[i].low <= candles[lowIdx].low) lowIdx = i;
  }

  const high = candles[highIdx].high;
  const low = candles[lowIdx].low;
  if (!Number.isFinite(high) || !Number.isFinite(low) || high <= low) return null;

  return {
    high,
    low,
    highIdx,
    lowIdx,
    highTime: candles[highIdx].time,
    lowTime: candles[lowIdx].time,
    eq50: (high + low) / 2,
    direction: highIdx >= lowIdx ? 'bull' : 'bear',
  };
}

/**
 * Checks Aura Forex's mandatory 2-candle or 3-candle Turtle Soup (TCTS) wick sweep
 * around an A-peak or V-valley pivot (Lectures 1, 3, 7):
 *   - For A (bear): a turn candle's wick sweeps strictly above the previous candle's high
 *     while its candle body closes back below that prior high (never a body close above).
 *   - For V (bull): a turn candle's wick sweeps strictly below the previous candle's low
 *     while its candle body closes back above that prior low.
 */
function hasAuraTurtleSoupSweep(candles: Candle[], pivotIdx: number, isHigh: boolean): boolean {
  const n = candles.length;
  const start = Math.max(1, pivotIdx);
  const end = Math.min(n - 1, pivotIdx + 2); // Covers 2-candle TS and 3-candle TCTS
  for (let k = start; k <= end; k++) {
    const prev = candles[k - 1];
    const curr = candles[k];
    if (isHigh) {
      if (curr.high > prev.high && bodyTop(curr) <= prev.high) {
        return true;
      }
      // Also check 3-candle sweep where candle k sweeps candle k-2 high without body close above
      if (k >= 2 && k <= pivotIdx + 1) {
        const prev2 = candles[k - 2];
        if (curr.high > prev2.high && bodyTop(curr) <= prev2.high) {
          return true;
        }
      }
    } else {
      if (curr.low < prev.low && bodyBot(curr) >= prev.low) {
        return true;
      }
      if (k >= 2 && k <= pivotIdx + 1) {
        const prev2 = candles[k - 2];
        if (curr.low < prev2.low && bodyBot(curr) >= prev2.low) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Checks if a true Engulfing candle printed at the turn (Lecture 2 & 9):
 * body closes strictly past the prior candle's full high/low or body.
 */
function findTurnEngulfingCandle(candles: Candle[], pivotIdx: number, isHigh: boolean): number {
  const n = candles.length;
  const checkEnd = Math.min(n - 1, pivotIdx + 1);
  for (let k = pivotIdx; k <= checkEnd; k++) {
    if (k < 1) continue;
    const prev = candles[k - 1];
    const curr = candles[k];
    if (isHigh) {
      if (curr.close < curr.open && curr.close < prev.low) return k;
    } else {
      if (curr.close > curr.open && curr.close > prev.high) return k;
    }
  }
  return -1;
}

/**
 * Lecture 9: Computes 0.5 CE (50% wick midpoint) on a valid A/V turn candle when:
 *   - Condition 1 (Hammer): reaction wick >= 70% of range (body <= 30%), OR
 *   - Condition 2 (True Engulfing + Wick): true engulfing candle with reaction wick >= 25% of range.
 * Returns exact f64 50% midpoint of the reaction wick, or null if criteria are not met.
 */
function detectAura05CePrice(
  candles: Candle[],
  pivotIdx: number,
  isHigh: boolean,
  engulfIdx: number
): { price: number; originIdx: number } | null {
  const n = candles.length;
  // Condition 1: Check Hammer / long-wick candle on pivot or turn bar
  const checkEnd = Math.min(n - 1, pivotIdx + 1);
  for (let k = pivotIdx; k <= checkEnd; k++) {
    const c = candles[k];
    const range = candleRange(c);
    if (range <= 0) continue;
    const bSize = bodySize(c);
    const wick = isHigh ? c.high - bodyTop(c) : bodyBot(c) - c.low;
    if (wick / range >= 0.7 && bSize / range <= 0.3) {
      const cePrice = isHigh ? (bodyTop(c) + c.high) / 2 : (bodyBot(c) + c.low) / 2;
      return { price: cePrice, originIdx: k };
    }
  }

  // Condition 2: Valid A/V + True Engulfing candle with >= 25% reaction wick
  if (engulfIdx >= 0 && engulfIdx < n) {
    const c = candles[engulfIdx];
    const range = candleRange(c);
    if (range > 0) {
      const wick = isHigh ? c.high - bodyTop(c) : bodyBot(c) - c.low;
      if (wick / range >= 0.25) {
        const cePrice = isHigh ? (bodyTop(c) + c.high) / 2 : (bodyBot(c) + c.low) / 2;
        return { price: cePrice, originIdx: engulfIdx };
      }
    }
  }

  return null;
}

/**
 * Checks whether a 3-candle FVG formed around `idx` in `side` direction (Lecture 7).
 */
function hasNearbyFvg(
  candles: Candle[],
  idx: number,
  side: 'bull' | 'bear',
  maxIdx?: number
): boolean {
  const limit = maxIdx != null ? Math.min(candles.length - 1, maxIdx) : candles.length - 1;
  const from = Math.max(1, idx - 1);
  const to = Math.min(limit - 1, idx + 2);
  for (let m = from; m <= to; m++) {
    if (side === 'bull' && candles[m - 1].high < candles[m + 1].low) return true;
    if (side === 'bear' && candles[m - 1].low > candles[m + 1].high) return true;
  }
  return false;
}

/**
 * Evaluates strict unused-only validity + Lecture 2 Liquidity Invalidation (zero lookahead):
 *   - Returns `valid: false` immediately if any subsequent bar tapped/touched `price`, closed beyond
 *     invalidation, OR swept an intervening swing's liquidity and reversed strongly away without tapping.
 */
function isStrictlyUnusedAuraLevel(
  candles: Candle[],
  startIdx: number,
  price: number,
  side: 'bull' | 'bear',
  invalidationPrice: number,
  atr: number,
  enforceLiquidityInvalidation: boolean,
  maxIdx?: number
): boolean {
  const endIdx = maxIdx != null ? Math.min(candles.length - 1, maxIdx) : candles.length - 1;
  if (endIdx < 0) return false;
  const refClose = candles[endIdx].close;

  // Must sit on the active reaction side of reference close
  if (side === 'bear' && refClose >= price) return false;
  if (side === 'bull' && refClose <= price) return false;

  // Track nearest intervening swing to detect Lecture 2 Liquidity Invalidation
  let interveningSwing = side === 'bear' ? -Infinity : Infinity;
  let sweptIntervening = false;
  const nearApproachTol = Math.max(atr * 1.4, Math.abs(price) * 0.0012);
  const reverseAwayTol = Math.max(atr * 1.8, Math.abs(price) * 0.0015);

  for (let j = startIdx + 1; j <= endIdx; j++) {
    const c = candles[j];

    // 1. Strict unused check: ANY wick or body tap immediately marks level USED
    if (side === 'bear') {
      if (c.high >= price || c.close > invalidationPrice) return false;
    } else {
      if (c.low <= price || c.close < invalidationPrice) return false;
    }

    // 2. Lecture 2 Liquidity Invalidation:
    //    Price approaches near the level, sweeps an intervening swing high/low without tapping our level,
    //    and then strongly reverses away (>= 1.8 ATR) -> untouched level becomes invalid.
    if (enforceLiquidityInvalidation && j >= startIdx + 3) {
      if (side === 'bear') {
        if (interveningSwing > -Infinity && c.high > interveningSwing && price - c.high <= nearApproachTol) {
          sweptIntervening = true;
        }
        if (sweptIntervening && interveningSwing - c.close >= reverseAwayTol) {
          return false;
        }
        if (j >= startIdx + 2 && candles[j - 1].high > candles[j - 2].high && candles[j - 1].high >= c.high) {
          if (candles[j - 1].high < price) {
            interveningSwing = Math.max(interveningSwing, candles[j - 1].high);
          }
        }
      } else {
        if (interveningSwing < Infinity && c.low < interveningSwing && c.low - price <= nearApproachTol) {
          sweptIntervening = true;
        }
        if (sweptIntervening && c.close - interveningSwing >= reverseAwayTol) {
          return false;
        }
        if (j >= startIdx + 2 && candles[j - 1].low < candles[j - 2].low && candles[j - 1].low <= c.low) {
          if (candles[j - 1].low > price) {
            interveningSwing = Math.min(interveningSwing, candles[j - 1].low);
          }
        }
      }
    }
  }

  return true;
}

interface LinePivot {
  idx: number;
  turnEndIdx: number;
  time: number;
  confirmIdx: number;
  confirmTime: number;
  price: number; // Exact line-chart close
  invalidationPrice: number;
  isHigh: boolean;
  hasTurtleSoup: boolean;
  engulfIdx: number;
}

/**
 * Computes ALL 7 strictly unused Aura Forex MSNR Key Levels on a single timeframe
 * (zero lookahead, exact f64 precision):
 *   A, V, OCL (same-color + OB/FVG boost), RBS, SBR, QML (body-MSS unmitigated), 0.5 CE.
 */
export function calcAuraSingleTfKeyLevels(
  candles: Candle[],
  timeframe: Timeframe,
  options: AuraMsnrOptions = {}
): AuraKeyLevel[] {
  return calcAuraKeyLevelsInternal(candles, timeframe, options, false);
}

/**
 * Zero-lookahead causal history extractor for Aura Entry & Strategy Backtesting:
 * Returns every structurally valid Aura Key Level (`A`, `V`, `RBS`, `SBR`, `OCL`, `QML`, `0.5 CE`)
 * that remained untouched up to its exact `confirmIdx` (NEVER peeks past `confirmIdx`), sorted
 * chronologically by `confirmIdx` so callers can simulate bar-by-bar taps with 0 lookahead.
 */
export function calcAuraCausalKeyLevelHistory(
  candles: Candle[],
  timeframe: Timeframe,
  options: AuraMsnrOptions = {}
): AuraKeyLevel[] {
  return calcAuraKeyLevelsInternal(candles, timeframe, options, true);
}

function calcAuraKeyLevelsInternal(
  candles: Candle[],
  timeframe: Timeframe,
  options: AuraMsnrOptions,
  causalHistoryOnly: boolean
): AuraKeyLevel[] {
  const n = candles.length;
  if (n < 6) return [];

  const manualSwing =
    options.swingLength != null && Number.isFinite(options.swingLength) && options.swingLength > 0
      ? Math.max(1, Math.min(12, Math.round(options.swingLength)))
      : null;
  const swingLen =
    manualSwing ?? getOptimalMsnrSwingLength(timeframe, options.sensitivityPreset ?? 'auto');

  const enforceTurtleSoupAV = options.enforceTurtleSoupAV !== false;
  const enforceLiquidityInvalidation = options.enforceLiquidityInvalidation !== false;
  const showAV = options.showAV !== false;
  const showOcl = options.showOcl !== false;
  const showFlip = options.showFlip !== false;
  const showQml = options.showQml !== false;
  const showCe05 = options.showCe05 !== false;

  const atrArr = calcATR(candles, Math.min(14, Math.max(2, n - 2)));
  let avgRange = 0;
  const rStart = Math.max(0, n - 60);
  for (let i = rStart; i < n; i++) avgRange += candleRange(candles[i]);
  avgRange = Math.max(avgRange / Math.max(1, n - rStart), 1e-9);
  const getAtr = (idx: number): number => {
    const v = atrArr[idx];
    return v != null && Number.isFinite(v) && v > 0 ? v : avgRange;
  };

  // 1. Line-Chart Body/Close Pivots (A peaks & V valleys)
  const pivots: LinePivot[] = [];
  if (n >= swingLen * 2 + 2) {
    for (let i = swingLen; i < n - swingLen; i++) {
      const curr = candles[i];
      const prev = candles[i - 1];
      const next = candles[i + 1];

      let isClosePeak = true;
      let isCloseTrough = true;
      for (let k = i - swingLen; k <= i + swingLen; k++) {
        if (k === i) continue;
        const kc = candles[k].close;
        if (k < i ? kc > curr.close : kc >= curr.close) isClosePeak = false;
        if (k < i ? kc < curr.close : kc <= curr.close) isCloseTrough = false;
        if (!isClosePeak && !isCloseTrough) break;
      }

      const isATurn =
        isClosePeak && (curr.close >= curr.open || curr.close > prev.close) && next.close < curr.close;
      const isVTurn =
        isCloseTrough && (curr.close <= curr.open || curr.close < prev.close) && next.close > curr.close;

      const confirmIdx = i + swingLen;
      const confirmTime = candles[confirmIdx].time;

      if (isATurn) {
        pivots.push({
          idx: i,
          turnEndIdx: i + 1,
          time: curr.time,
          confirmIdx,
          confirmTime,
          price: curr.close,
          invalidationPrice: Math.max(curr.high, next.high),
          isHigh: true,
          hasTurtleSoup: hasAuraTurtleSoupSweep(candles, i, true),
          engulfIdx: findTurnEngulfingCandle(candles, i, true),
        });
      }
      if (isVTurn) {
        pivots.push({
          idx: i,
          turnEndIdx: i + 1,
          time: curr.time,
          confirmIdx,
          confirmTime,
          price: curr.close,
          invalidationPrice: Math.min(curr.low, next.low),
          isHigh: false,
          hasTurtleSoup: hasAuraTurtleSoupSweep(candles, i, false),
          engulfIdx: findTurnEngulfingCandle(candles, i, false),
        });
      }
    }
  }

  const rawLevels: AuraKeyLevel[] = [];

  // 2. A / V Levels (Mandatory 2/3-candle Turtle Soup), 0.5 CE (Lecture 9), and RBS / SBR (Lecture 2 & 7)
  for (const p of pivots) {
    const validTS = !enforceTurtleSoupAV || p.hasTurtleSoup;
    const hasEngulfing = p.engulfIdx >= 0;
    const atr = getAtr(p.idx);

    if (validTS) {
      const side: 'bull' | 'bear' = p.isHigh ? 'bear' : 'bull';

      // Check Lecture 9 0.5 CE upgrade first
      const ce = showCe05 ? detectAura05CePrice(candles, p.idx, p.isHigh, p.engulfIdx) : null;
      let emittedCe = false;

      if (ce) {
        const ceConfirmIdx = Math.max(p.confirmIdx, ce.originIdx);
        const ceUnused = isStrictlyUnusedAuraLevel(
          candles,
          Math.max(p.turnEndIdx, ce.originIdx),
          ce.price,
          side,
          p.invalidationPrice,
          atr,
          enforceLiquidityInvalidation,
          causalHistoryOnly ? ceConfirmIdx : undefined
        );
        if (ceUnused) {
          emittedCe = true;
          rawLevels.push({
            id: `${timeframe}:${p.isHigh ? 'CE_BEAR' : 'CE_BULL'}_${ce.originIdx}`,
            kind: p.isHigh ? 'CE_BEAR' : 'CE_BULL',
            side,
            price: ce.price,
            invalidationPrice: p.invalidationPrice,
            originIdx: ce.originIdx,
            originTime: candles[ce.originIdx].time,
            confirmIdx: ceConfirmIdx,
            confirmTime: candles[ceConfirmIdx].time,
            timeframe,
            used: false,
            invalidated: false,
            hasTurtleSoup: p.hasTurtleSoup,
            hasEngulfing,
            hasFvg: false,
            hasQmlOclConfluence: false,
            auraScore: hasEngulfing ? 86 : 84,
            label: '0.5 CE',
            strengthTag: 'CE',
          });
        }
      }

      if (showAV && !emittedCe) {
        const avUnused = isStrictlyUnusedAuraLevel(
          candles,
          p.turnEndIdx,
          p.price,
          side,
          p.invalidationPrice,
          atr,
          enforceLiquidityInvalidation,
          causalHistoryOnly ? p.confirmIdx : undefined
        );
        if (avUnused) {
          rawLevels.push({
            id: `${timeframe}:${p.isHigh ? 'A' : 'V'}_${p.idx}`,
            kind: p.isHigh ? 'A' : 'V',
            side,
            price: p.price,
            invalidationPrice: p.invalidationPrice,
            originIdx: p.idx,
            originTime: p.time,
            confirmIdx: p.confirmIdx,
            confirmTime: p.confirmTime,
            timeframe,
            used: false,
            invalidated: false,
            hasTurtleSoup: p.hasTurtleSoup,
            hasEngulfing,
            hasFvg: false,
            hasQmlOclConfluence: false,
            auraScore: (hasEngulfing ? 74 : 62) + (p.hasTurtleSoup ? 6 : 0),
            label: p.isHigh ? 'A' : 'V',
            strengthTag: hasEngulfing ? 'ENG' : p.hasTurtleSoup ? 'TS' : undefined,
          });
        }
      }
    }

    // RBS / SBR (Lecture 2 & 7): body close breaks any A/V pivot -> flips role (NEVER requires Turtle Soup!)
    if (showFlip) {
      let breakIdx = -1;
      for (let j = p.turnEndIdx + 1; j < n; j++) {
        if (p.isHigh ? candles[j].close > p.price : candles[j].close < p.price) {
          breakIdx = j;
          break;
        }
      }
      if (breakIdx >= 0) {
        const breakBar = candles[breakIdx];
        const flipSide: 'bull' | 'bear' = p.isHigh ? 'bull' : 'bear';
        const flipInv =
          flipSide === 'bull'
            ? Math.min(p.price, breakBar.low)
            : Math.max(p.price, breakBar.high);
        const flipConfirmIdx = Math.max(breakIdx, p.confirmIdx);
        const flipUnused = isStrictlyUnusedAuraLevel(
          candles,
          breakIdx,
          p.price,
          flipSide,
          flipInv,
          getAtr(breakIdx),
          enforceLiquidityInvalidation,
          causalHistoryOnly ? flipConfirmIdx : undefined
        );
        if (flipUnused) {
          const hasFvg = hasNearbyFvg(
            candles,
            breakIdx,
            flipSide,
            causalHistoryOnly ? flipConfirmIdx : undefined
          );
          rawLevels.push({
            id: `${timeframe}:${flipSide === 'bull' ? 'RBS' : 'SBR'}_${p.idx}_${breakIdx}`,
            kind: flipSide === 'bull' ? 'RBS' : 'SBR',
            side: flipSide,
            price: p.price,
            invalidationPrice: flipInv,
            originIdx: p.idx,
            originTime: p.time,
            confirmIdx: flipConfirmIdx,
            confirmTime: candles[flipConfirmIdx].time,
            timeframe,
            used: false,
            invalidated: false,
            hasTurtleSoup: p.hasTurtleSoup,
            hasEngulfing: false,
            hasFvg,
            hasQmlOclConfluence: false,
            auraScore: hasFvg ? 81 : 68,
            label: flipSide === 'bull' ? 'RBS' : 'SBR',
            strengthTag: hasFvg ? '+FVG' : undefined,
          });
        }
      }
    }
  }

  // 3. Same-Color OCL (Lectures 1, 3, 7) — wicks ignored, NO Turtle Soup needed; OB + FVG strengthens!
  const oclLevels: AuraKeyLevel[] = [];
  if (showOcl) {
    for (let i = 1; i < n; i++) {
      const a = candles[i - 1];
      const b = candles[i];
      const atr = getAtr(i);
      const isBothBull = a.close > a.open && b.close > b.open && b.close > a.close;
      const isBothBear = a.close < a.open && b.close < b.open && b.close < a.close;
      if (!isBothBull && !isBothBear) continue;

      // Require meaningful body displacement (avoid flat doji micro-ticks)
      const combinedMove = Math.abs(b.close - a.open);
      if (combinedMove < atr * 0.65 || bodySize(b) < atr * 0.25) continue;

      const side: 'bull' | 'bear' = isBothBull ? 'bull' : 'bear';
      const levelPrice = a.close; // Exact close of candle 1 / open boundary
      const inv = isBothBull ? a.open : a.open;
      if (
        !isStrictlyUnusedAuraLevel(
          candles,
          i,
          levelPrice,
          side,
          inv,
          atr,
          enforceLiquidityInvalidation,
          causalHistoryOnly ? i : undefined
        )
      ) {
        continue;
      }

      // Lecture 7 Strengthened OCL: OB + FVG alignment (strictly causal at `i` in history mode)
      const isObFvgOcl = causalHistoryOnly
        ? i >= 2 && (isBothBull ? candles[i - 2].high < b.low : candles[i - 2].low > b.high)
        : i + 1 < n && (isBothBull ? a.high < candles[i + 1].low : a.low > candles[i + 1].high);

      const oclLv: AuraKeyLevel = {
        id: `${timeframe}:${isBothBull ? 'OCL_BULL' : 'OCL_BEAR'}_${i}`,
        kind: isBothBull ? 'OCL_BULL' : 'OCL_BEAR',
        side,
        price: levelPrice,
        invalidationPrice: inv,
        originIdx: i,
        originTime: b.time,
        confirmIdx: i,
        confirmTime: b.time,
        timeframe,
        used: false,
        invalidated: false,
        hasTurtleSoup: false,
        hasEngulfing: false,
        hasFvg: isObFvgOcl,
        hasQmlOclConfluence: false,
        auraScore: isObFvgOcl ? 88 : 54,
        label: 'OCL',
        strengthTag: isObFvgOcl ? '+FVG' : undefined,
      };
      oclLevels.push(oclLv);
      rawLevels.push(oclLv);
    }
  }

  // 4. Alchemist QML (Lectures 5 & 12):
  //    - Initial A/V shape does NOT need Turtle Soup
  //    - Body-to-Body MSS (Line Chart close strictly past left-side swing body price!)
  //    - Left-shoulder QML MUST stay completely unmitigated BOTH before MSS completes and after!
  //    - Never refined to lower TF (`noRefine: true`), boosted to 100 when confluent with OCL!
  if (showQml && pivots.length >= 3) {
    const highPivots = pivots.filter((p) => p.isHigh);
    const lowPivots = pivots.filter((p) => !p.isHigh);

    // Bearish QML (Sell)
    for (let h = 1; h < highPivots.length; h++) {
      const head = highPivots[h];
      const leftShoulder = highPivots[h - 1];
      if (headHighExtreme(head, candles) <= leftShoulder.invalidationPrice) continue;

      // Most recent V-low directly attached between leftShoulder and head
      let attachedLow: LinePivot | null = null;
      for (const lp of lowPivots) {
        if (lp.idx > leftShoulder.idx && lp.idx < head.idx) {
          attachedLow = lp; // Most recent left-side leg directly before head
        }
      }
      if (!attachedLow) continue;

      // Body-to-Body MSS strictly below attachedLow.price (Line Chart body close, NOT wick!)
      let mssIdx = -1;
      for (let j = head.idx + 1; j < n; j++) {
        if (candles[j].close > head.invalidationPrice) break;
        if (candles[j].close < attachedLow.price) {
          mssIdx = j;
          break;
        }
      }
      if (mssIdx < 0) continue;

      // Lecture 12: Must remain unmitigated BOTH between head & MSS and after MSS!
      let tappedBeforeMss = false;
      for (let j = head.idx + 1; j <= mssIdx; j++) {
        // After dropping below leftShoulder.price, ensure price didn't retest leftShoulder before MSS finished
        if (j > head.idx + 1 && candles[j - 1].close < leftShoulder.price && candles[j].high >= leftShoulder.price) {
          tappedBeforeMss = true;
          break;
        }
      }
      if (tappedBeforeMss) continue;

      const qmlConfirmIdx = Math.max(mssIdx, head.confirmIdx);
      const qmlUnused = isStrictlyUnusedAuraLevel(
        candles,
        mssIdx,
        leftShoulder.price,
        'bear',
        head.invalidationPrice,
        getAtr(mssIdx),
        enforceLiquidityInvalidation,
        causalHistoryOnly ? qmlConfirmIdx : undefined
      );
      if (!qmlUnused) continue;

      const oclTol = Math.max(getAtr(leftShoulder.idx) * 0.28, Math.abs(leftShoulder.price) * 0.0003);
      const hasQmlOcl = oclLevels.some(
        (o) =>
          o.side === 'bear' &&
          Math.abs(o.price - leftShoulder.price) <= oclTol &&
          (!causalHistoryOnly || o.confirmIdx <= qmlConfirmIdx)
      );

      rawLevels.push({
        id: `${timeframe}:QML_BEAR_${leftShoulder.idx}_${head.idx}`,
        kind: 'QML_BEAR',
        side: 'bear',
        price: leftShoulder.price,
        invalidationPrice: head.invalidationPrice,
        originIdx: leftShoulder.idx,
        originTime: leftShoulder.time,
        confirmIdx: qmlConfirmIdx,
        confirmTime: candles[qmlConfirmIdx].time,
        timeframe,
        used: false,
        invalidated: false,
        hasTurtleSoup: leftShoulder.hasTurtleSoup,
        hasEngulfing: false,
        hasFvg: hasNearbyFvg(candles, mssIdx, 'bear', causalHistoryOnly ? qmlConfirmIdx : undefined),
        hasQmlOclConfluence: hasQmlOcl,
        noRefine: true,
        auraScore: hasQmlOcl ? 100 : 83,
        label: hasQmlOcl ? 'QML+OCL' : 'QML',
        strengthTag: hasQmlOcl ? '★' : undefined,
      });
    }

    // Bullish QML (Buy)
    for (let l = 1; l < lowPivots.length; l++) {
      const head = lowPivots[l];
      const leftShoulder = lowPivots[l - 1];
      if (headLowExtreme(head, candles) >= leftShoulder.invalidationPrice) continue;

      let attachedHigh: LinePivot | null = null;
      for (const hp of highPivots) {
        if (hp.idx > leftShoulder.idx && hp.idx < head.idx) {
          attachedHigh = hp;
        }
      }
      if (!attachedHigh) continue;

      let mssIdx = -1;
      for (let j = head.idx + 1; j < n; j++) {
        if (candles[j].close < head.invalidationPrice) break;
        if (candles[j].close > attachedHigh.price) {
          mssIdx = j;
          break;
        }
      }
      if (mssIdx < 0) continue;

      let tappedBeforeMss = false;
      for (let j = head.idx + 1; j <= mssIdx; j++) {
        if (j > head.idx + 1 && candles[j - 1].close > leftShoulder.price && candles[j].low <= leftShoulder.price) {
          tappedBeforeMss = true;
          break;
        }
      }
      if (tappedBeforeMss) continue;

      const qmlConfirmIdx = Math.max(mssIdx, head.confirmIdx);
      const qmlUnused = isStrictlyUnusedAuraLevel(
        candles,
        mssIdx,
        leftShoulder.price,
        'bull',
        head.invalidationPrice,
        getAtr(mssIdx),
        enforceLiquidityInvalidation,
        causalHistoryOnly ? qmlConfirmIdx : undefined
      );
      if (!qmlUnused) continue;

      const oclTol = Math.max(getAtr(leftShoulder.idx) * 0.28, Math.abs(leftShoulder.price) * 0.0003);
      const hasQmlOcl = oclLevels.some(
        (o) =>
          o.side === 'bull' &&
          Math.abs(o.price - leftShoulder.price) <= oclTol &&
          (!causalHistoryOnly || o.confirmIdx <= qmlConfirmIdx)
      );

      rawLevels.push({
        id: `${timeframe}:QML_BULL_${leftShoulder.idx}_${head.idx}`,
        kind: 'QML_BULL',
        side: 'bull',
        price: leftShoulder.price,
        invalidationPrice: head.invalidationPrice,
        originIdx: leftShoulder.idx,
        originTime: leftShoulder.time,
        confirmIdx: qmlConfirmIdx,
        confirmTime: candles[qmlConfirmIdx].time,
        timeframe,
        used: false,
        invalidated: false,
        hasTurtleSoup: leftShoulder.hasTurtleSoup,
        hasEngulfing: false,
        hasFvg: hasNearbyFvg(candles, mssIdx, 'bull', causalHistoryOnly ? qmlConfirmIdx : undefined),
        hasQmlOclConfluence: hasQmlOcl,
        noRefine: true,
        auraScore: hasQmlOcl ? 100 : 83,
        label: hasQmlOcl ? 'QML+OCL' : 'QML',
        strengthTag: hasQmlOcl ? '★' : undefined,
      });
    }
  }

  if (causalHistoryOnly) {
    // Keep chronologically ordered historical levels (dedup only exact-same-bar duplicates)
    rawLevels.sort((a, b) => a.confirmIdx - b.confirmIdx || b.auraScore - a.auraScore);
    const causalDeduped: AuraKeyLevel[] = [];
    for (const lv of rawLevels) {
      const tol = Math.max(getAtr(lv.confirmIdx) * 0.08, Math.abs(lv.price) * 0.00008);
      const dup = causalDeduped.some(
        (d) =>
          d.side === lv.side &&
          Math.abs(d.confirmIdx - lv.confirmIdx) <= 2 &&
          Math.abs(d.price - lv.price) <= tol
      );
      if (!dup) causalDeduped.push(lv);
    }
    return causalDeduped;
  }

  // Deduplicate levels at the exact same price on this TF (keep highest Aura strength score)
  const dedupTol = Math.max(getAtr(n - 1) * 0.08, Math.abs(candles[n - 1].close) * 0.00008);
  rawLevels.sort((a, b) => b.auraScore - a.auraScore || b.confirmIdx - a.confirmIdx);
  const deduped: AuraKeyLevel[] = [];
  for (const lv of rawLevels) {
    const dup = deduped.some(
      (d) => d.side === lv.side && Math.abs(d.price - lv.price) <= dedupTol
    );
    if (!dup) deduped.push(lv);
  }

  return deduped;
}

// Helper extensions avoided in interface — clean standalone helpers for head extreme comparison
function headHighExtreme(p: LinePivot, candles: Candle[]): number {
  return Math.max(p.invalidationPrice, candles[p.idx]?.high ?? p.price);
}

function headLowExtreme(p: LinePivot, candles: Candle[]): number {
  return Math.min(p.invalidationPrice, candles[p.idx]?.low ?? p.price);
}

/**
 * Applies Aura Forex's Lecture 1, 6, 7 & 10 selection rules to a timeframe's unused levels:
 *   1. External Leg 50% Filter: Buy strictly <= eq50 (Discount), Sell strictly >= eq50 (Premium).
 *   2. First & Last Wave Rule: Keep ONLY the First level (closest to 50% / current price) and
 *      the Last / Apex level (closest to leg extreme) per side — discard all middle clutter!
 *   3. Strength Tie-Breaker (Lecture 10): Tag the higher-scored level as `isBestSelection: true`.
 */
export function selectAuraWaveLevels(
  levels: AuraKeyLevel[],
  candles: Candle[],
  options: {
    selectionMode?: AuraSelectionMode;
    enforce50Filter?: boolean;
    maxPerSide?: number;
  } = {}
): { selected: AuraKeyLevel[]; externalLeg: ExternalSwingLeg | null } {
  const n = candles.length;
  if (n < 6 || levels.length === 0) {
    return { selected: [], externalLeg: computeExternalSwingLeg(candles) };
  }

  const selectionMode = options.selectionMode ?? 'first_last';
  const enforce50Filter = options.enforce50Filter !== false;
  const externalLeg = computeExternalSwingLeg(candles);
  const lastClose = candles[n - 1].close;
  const atrArr = calcATR(candles, Math.min(14, Math.max(2, n - 2)));
  const lastAtr = atrArr[n - 1];
  const refAtr =
    lastAtr != null && Number.isFinite(lastAtr) && lastAtr > 0
      ? lastAtr
      : Math.max(Math.abs(lastClose) * 0.001, 1e-6);
  const minSep = Math.max(refAtr * 0.65, Math.abs(lastClose) * 0.0005);

  const selected: AuraKeyLevel[] = [];

  for (const side of ['bear', 'bull'] as const) {
    let sidePool = levels.filter((lv) => !lv.used && !lv.invalidated && lv.side === side);
    if (sidePool.length === 0) continue;

    // 1. Lecture 6/7/10 External Leg 50% Premium/Discount Filter
    if (enforce50Filter && externalLeg) {
      const filtered50 = sidePool.filter((lv) =>
        side === 'bear' ? lv.price >= externalLeg.eq50 : lv.price <= externalLeg.eq50
      );
      if (filtered50.length > 0) {
        sidePool = filtered50;
      }
    }

    if (selectionMode === 'all') {
      const cap = options.maxPerSide ?? 4;
      const sorted = [...sidePool]
        .sort((a, b) => Math.abs(a.price - lastClose) - Math.abs(b.price - lastClose))
        .slice(0, cap);
      if (sorted.length > 0) {
        let bestIdx = 0;
        for (let i = 1; i < sorted.length; i++) {
          if (sorted[i].auraScore > sorted[bestIdx].auraScore) bestIdx = i;
        }
        sorted.forEach((lv, i) =>
          selected.push({ ...lv, isBestSelection: i === bestIdx })
        );
      }
      continue;
    }

    // Order from closest to 50%/price ("First") out toward the leg extreme ("Last / Apex")
    const ordered = [...sidePool].sort((a, b) =>
      side === 'bear' ? a.price - b.price : b.price - a.price
    );

    // Pick First (closest valid beyond 50%) and Last (extreme valid in wave)
    const first = ordered[0];
    let last: AuraKeyLevel | null = null;
    for (let k = ordered.length - 1; k >= 1; k--) {
      if (Math.abs(ordered[k].price - first.price) >= minSep) {
        last = ordered[k];
        break;
      }
    }

    const pair: AuraKeyLevel[] = last
      ? [
          { ...first, waveRole: 'first' },
          { ...last, waveRole: 'last' },
        ]
      : [{ ...first, waveRole: 'first' }];

    // Lecture 10 Single-Best Priority Ranking
    const best =
      pair.length === 2
        ? pair[1].auraScore > pair[0].auraScore
          ? pair[1]
          : pair[0]
        : pair[0];

    if (selectionMode === 'best_one' || options.maxPerSide === 1) {
      selected.push({ ...best, isBestSelection: true });
    } else {
      for (const item of pair) {
        selected.push({
          ...item,
          isBestSelection: item.id === best.id,
        });
      }
    }
  }

  return { selected, externalLeg };
}

/**
 * Full Aura Forex 12-Lecture Multi-Timeframe MSNR Engine:
 *   - Strictly unused levels only (0.00-cent cross-chart parity via `syncHtfCandlesWithLtf`)
 *   - Step 1 (HTF Anchor — "First Trick"): On HTF (4H / 1D / 1W / 1M), A & V require Turtle Soup
 *     wick sweep (plus RBS/SBR, same-color OCL, QML, 0.5 CE).
 *   - Step 2 (HTF -> LTF Refining): Once an HTF anchor exists, stepping down HTF -> LTF
 *     (4H -> 1H -> 30m -> 15m -> 5m) accepts ANY matching unused LTF level inside/near that
 *     HTF anchor — including A, V (no second Turtle Soup required!), RBS, SBR, OCL, QML, or 0.5 CE —
 *     and marks the best possible LTF refinement!
 *   - 1m / 3m: projects 5m/15m/1H/4H cleanly with ZERO <5m micro-noise (Lectures 3 & 12)
 */
export function calcAuraMultiTimeframeMsnr(
  input: AuraMultiTimeframeInput
): AuraMultiTimeframeResult {
  const { symbol, activeTimeframe, activeCandles, htfCandlesByTf, higherTimeframes, options } =
    input;

  if (activeCandles.length < 6) {
    return { levels: [], externalLeg: null };
  }

  const activeRank = TF_RANK[activeTimeframe] ?? 0;
  const uniqueHigherTfs = Array.from(new Set(higherTimeframes))
    .filter((tf) => (TF_RANK[tf] ?? 0) > activeRank)
    .sort((a, b) => (TF_RANK[b] ?? 0) - (TF_RANK[a] ?? 0));

  const selectionMode = options.selectionMode ?? 'first_last';
  const enforce50Filter = options.enforce50Filter !== false;
  const externalLeg = computeExternalSwingLeg(activeCandles);

  const atrArr = calcATR(activeCandles, Math.min(14, Math.max(2, activeCandles.length - 2)));
  const lastAtr = atrArr[activeCandles.length - 1];
  const lastClose = activeCandles[activeCandles.length - 1].close;
  const safeLtfAtr =
    lastAtr != null && Number.isFinite(lastAtr) && lastAtr > 0
      ? lastAtr
      : Math.max(Math.abs(lastClose) * 0.001, 1e-6);

  // Once HTF already passed the Turtle Soup anchor check, LTF refinement accepts ANY matching
  // unused level (A, V without a 2nd TS, RBS, SBR, OCL, QML, 0.5 CE)
  const ltfRefineOptions: AuraMsnrOptions = {
    ...options,
    enforceTurtleSoupAV: false,
  };

  const combined: AuraKeyLevel[] = [];
  const addedIds = new Set<string>();
  const pushUnique = (lv: AuraKeyLevel) => {
    if (addedIds.has(lv.id)) return;
    addedIds.add(lv.id);
    combined.push(lv);
  };

  const htfAnchorLevels: AuraKeyLevel[] = [];

  // 1. Project Higher Timeframes top-down (exact-cent synced with active chart!)
  for (const htf of uniqueHigherTfs) {
    const rawHtf = htfCandlesByTf[htf];
    if (!rawHtf || rawHtf.length < 6) continue;
    const syncedHtf = syncHtfCandlesWithLtf(rawHtf, activeCandles, htf, symbol);
    if (syncedHtf.length < 6) continue;

    const htfRank = TF_RANK[htf] ?? 0;

    if (htfRank <= TF_RANK['30m'] && htfAnchorLevels.length > 0) {
      // Entry-TF projections onto lower charts (30m/15m/5m) refine HTF anchors with ANY matching unused level
      const refinePool = calcAuraSingleTfKeyLevels(syncedHtf, htf, ltfRefineOptions);
      const refined = pickBestMatchingRefinements(refinePool, htfAnchorLevels, safeLtfAtr, lastClose);
      for (const r of refined) {
        htfAnchorLevels.push(r);
        pushUnique(r);
      }
    } else if (htfRank === TF_RANK['1H'] && htfAnchorLevels.length > 0) {
      // 1H sitting below 4H/1D: refine 4H/1D anchors with ANY matching 1H level (A/V/RBS/SBR/OCL/QML/CE)
      // AND also retain clean 1H anchor swings when no 1H refinement already covers that side
      const refinePool1H = calcAuraSingleTfKeyLevels(syncedHtf, htf, ltfRefineOptions);
      const refined1H = pickBestMatchingRefinements(refinePool1H, htfAnchorLevels, safeLtfAtr, lastClose);
      const refinedSides = new Set(refined1H.map((r) => r.side));
      for (const r of refined1H) {
        htfAnchorLevels.push(r);
        pushUnique(r);
      }

      const strictPool1H = calcAuraSingleTfKeyLevels(syncedHtf, htf, options);
      const { selected } = selectAuraWaveLevels(strictPool1H, syncedHtf, {
        selectionMode: selectionMode === 'all' ? 'first_last' : selectionMode,
        enforce50Filter,
        maxPerSide: 1,
      });
      for (const lv of selected) {
        if (!refinedSides.has(lv.side)) {
          htfAnchorLevels.push(lv);
          pushUnique(lv);
        }
      }
    } else {
      // Primary HTF anchor (4H, 1D, 1W, 1M — or 1H when it is the highest TF loaded):
      // enforces the "first trick" (A/V with Turtle Soup, plus RBS/SBR/OCL/QML/CE)
      const htfPool = calcAuraSingleTfKeyLevels(syncedHtf, htf, options);
      const { selected } = selectAuraWaveLevels(htfPool, syncedHtf, {
        selectionMode: selectionMode === 'all' ? 'first_last' : selectionMode,
        enforce50Filter,
        maxPerSide: htfRank >= TF_RANK['4H'] ? 1 : 2,
      });
      for (const lv of selected) {
        htfAnchorLevels.push(lv);
        pushUnique(lv);
      }
    }
  }

  // 2. Active Chart Timeframe
  if (activeRank >= TF_RANK['4H']) {
    // 4H / 1D / 1W / 1M: clean own HTF anchors (A/V with mandatory Turtle Soup, RBS/SBR, OCL, QML, 0.5 CE)
    const activePool = calcAuraSingleTfKeyLevels(activeCandles, activeTimeframe, options);
    const { selected } = selectAuraWaveLevels(activePool, activeCandles, {
      selectionMode,
      enforce50Filter,
      maxPerSide: 2,
    });
    for (const lv of selected) pushUnique(lv);
  } else if (activeRank === TF_RANK['1H']) {
    // 1H chart: if 4H/1D anchors exist, refine them with ANY matching unused 1H level (A/V/RBS/SBR/OCL/QML/CE),
    // plus keep clean 1H own swings when distinct!
    if (htfAnchorLevels.length > 0) {
      const refinePool1H = calcAuraSingleTfKeyLevels(activeCandles, activeTimeframe, ltfRefineOptions);
      const refined1H = pickBestMatchingRefinements(refinePool1H, htfAnchorLevels, safeLtfAtr, lastClose);
      for (const r of refined1H) pushUnique(r);
    }
    const strictPool1H = calcAuraSingleTfKeyLevels(activeCandles, activeTimeframe, options);
    const { selected } = selectAuraWaveLevels(strictPool1H, activeCandles, {
      selectionMode,
      enforce50Filter,
      maxPerSide: 2,
    });
    for (const lv of selected) pushUnique(lv);
  } else if (activeRank >= TF_RANK['5m']) {
    // Entry Refining Timeframes: 30m, 15m, 5m
    if (htfAnchorLevels.length === 0) {
      // Single-TF mode (MTF off): enforce full single-TF Aura rules cleanly
      const activePool = calcAuraSingleTfKeyLevels(activeCandles, activeTimeframe, options);
      const { selected } = selectAuraWaveLevels(activePool, activeCandles, {
        selectionMode,
        enforce50Filter,
      });
      for (const lv of selected) pushUnique(lv);
    } else {
      // Step-down LTF Refining: HTF already satisfied the "first trick" (A/V + Turtle Soup),
      // so ANY matching unused LTF level (A, V, RBS, SBR, OCL, QML, 0.5 CE) inside/near the HTF
      // anchor is valid — pick the single best refinement per side, zero mid-range clutter!
      const refinePool = calcAuraSingleTfKeyLevels(activeCandles, activeTimeframe, ltfRefineOptions);
      const refined = pickBestMatchingRefinements(
        refinePool,
        htfAnchorLevels,
        safeLtfAtr,
        lastClose
      );
      for (const r of refined) pushUnique(r);
    }
  } else {
    // Sub-5m (1m / 3m): Lectures 3 & 12 forbid marking <5m levels when HTF/5m context exists
    if (combined.length === 0) {
      const activePool = calcAuraSingleTfKeyLevels(activeCandles, activeTimeframe, options);
      const { selected } = selectAuraWaveLevels(activePool, activeCandles, {
        selectionMode: 'best_one',
        enforce50Filter,
      });
      for (const lv of selected) pushUnique(lv);
    }
  }

  return { levels: combined, externalLeg };
}

/**
 * Aura Forex HTF -> LTF Refinement Selector:
 *   Once the HTF anchor (e.g. A or V with Turtle Soup) is locked in, ANY matching unused LTF level
 *   (`A`, `V`, `RBS`, `SBR`, `OCL`, `QML`, `0.5 CE`) inside/near that HTF `[body <-> wick]` zone
 *   is eligible — NO second Turtle Soup is required on the LTF!
 *
 *   Ranking priority per side:
 *     1. Matches highest HTF anchor (`4H`/`1D` > `1H`)
 *     2. Direction-aligned preference (at/below HTF for Buy; at/above HTF for Sell), while STILL
 *        accepting an inner-zone match if no outer match exists
 *     3. Highest Aura level quality (`QML+OCL` > `OB+FVG OCL` > `0.5 CE` > `RBS/SBR+FVG` > `QML` > `A/V` > `OCL`)
 *     4. Closest exact price distance to the HTF key level
 *   Never emits random mid-range noise when no LTF level matches an HTF anchor.
 */
function pickBestMatchingRefinements(
  ltfPool: AuraKeyLevel[],
  htfAnchors: AuraKeyLevel[],
  ltfAtr: number,
  lastClose: number
): AuraKeyLevel[] {
  const maxBand = Math.max(ltfAtr * 3.0, Math.abs(lastClose) * 0.0018);
  const slightTol = Math.max(ltfAtr * 0.35, Math.abs(lastClose) * 0.00025);
  const results: AuraKeyLevel[] = [];

  for (const side of ['bear', 'bull'] as const) {
    let bestCandidate: {
      lv: AuraKeyLevel;
      htfRank: number;
      directional: boolean;
      dist: number;
    } | null = null;

    for (const lv of ltfPool) {
      if (lv.side !== side || lv.used || lv.invalidated) continue;

      for (const anchor of htfAnchors) {
        if (anchor.side !== side || anchor.noRefine) continue;
        // Only refine higher-timeframe anchors into strictly lower timeframes
        if ((TF_RANK[anchor.timeframe] ?? 0) <= (TF_RANK[lv.timeframe] ?? 0)) continue;

        const zoneTop = Math.max(anchor.price, anchor.invalidationPrice);
        const zoneBot = Math.min(anchor.price, anchor.invalidationPrice);
        const inZone = lv.price >= zoneBot - maxBand && lv.price <= zoneTop + maxBand;
        if (!inZone) continue;

        // Prefer direction-aligned refinements (Buy <= HTF, Sell >= HTF), without discarding
        // genuine matches sitting inside the HTF zone if no outer-side match exists
        const directional =
          side === 'bull'
            ? lv.price <= anchor.price + slightTol
            : lv.price >= anchor.price - slightTol;

        const htfRank = TF_RANK[anchor.timeframe] ?? 0;
        const dist = Math.abs(lv.price - anchor.price);

        const isBetter =
          !bestCandidate ||
          htfRank > bestCandidate.htfRank ||
          (htfRank === bestCandidate.htfRank && directional !== bestCandidate.directional && directional) ||
          (htfRank === bestCandidate.htfRank &&
            directional === bestCandidate.directional &&
            lv.auraScore > bestCandidate.lv.auraScore + 8) ||
          (htfRank === bestCandidate.htfRank &&
            directional === bestCandidate.directional &&
            Math.abs(lv.auraScore - bestCandidate.lv.auraScore) <= 8 &&
            dist < bestCandidate.dist);

        if (isBetter) {
          bestCandidate = {
            lv: {
              ...lv,
              isRefined: true,
              refinedForTf: anchor.timeframe,
            },
            htfRank,
            directional,
            dist,
          };
        }
      }
    }

    if (bestCandidate) {
      results.push(bestCandidate.lv);
    }
  }

  return results;
}

