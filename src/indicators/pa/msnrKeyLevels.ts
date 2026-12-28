import { Candle, SymbolId, Timeframe } from '../../data/types';
import { getUtcBucketStart } from '../../data/replayHelpers';
import { calcATR } from '../calculations';
import { wasmCalcMsnrKeyLevels } from '../../engine/rustDataEngine';

export type MsnrKeyLevelKind =
  | 'R'
  | 'S'
  | 'RBS'
  | 'SBR'
  | 'OCL_BULL'
  | 'OCL_BEAR'
  | 'QM_BULL'
  | 'QM_BEAR'
  | 'OB_BULL'
  | 'OB_BEAR'
  | 'GAP_BULL'
  | 'GAP_BEAR';

export interface MsnrKeyLevel {
  id: string;
  kind: MsnrKeyLevelKind;
  side: 'bull' | 'bear';
  price: number; // Exact MSNR body / close horizontal line price (exact f64, zero rounding)
  zoneTop: number; // Subtle zone band top (equals price for pure line levels)
  zoneBottom: number; // Subtle zone band bottom (equals price for pure line levels)
  invalidationPrice: number; // Wick/body extreme beyond which level is broken/invalidated
  originIdx: number;
  originTime: number;
  confirmIdx: number; // Causal bar index when level becomes known (zero lookahead)
  confirmTime: number;
  endTime: number; // Invalidated/used time if no longer fresh, otherwise last candle time
  used: boolean; // True if any bar after startIdx already tapped/touched the level
  firstTapIdx?: number; // First bar index after startIdx that tapped the level
  invalidated: boolean; // True if broken/violated per MSNR rules
  invalidatedIdx?: number;
  mitigated: boolean; // Convenience alias: used || invalidated
  mitigatedIdx?: number;
  touches: number;
  isMiss?: boolean; // True when price approached within tight proximity of a fresh level & reversed without touching
  timeframe?: Timeframe; // Populated by multi-timeframe MSNR projection
  confluenceTfs?: Timeframe[]; // Other timeframes aligned within tight proximity (exact price is never altered)
  /** True for the latest active POI on a timeframe in Top-Down Focus mode (body-to-wick area). */
  isHtfPoi?: boolean;
  /** True when price wicked/tapped into this POI on the current or immediately prior bar without invalidation. */
  activeTap?: boolean;
  /** Exact f64 upper bound of the POI area (body-to-wick span; never modifies price). */
  poiZoneTop?: number;
  /** Exact f64 lower bound of the POI area (body-to-wick span; never modifies price). */
  poiZoneBottom?: number;
  /** True when an LTF key level sits inside/near an active HTF POI area (LTF refinement). */
  isRefined?: boolean;
  /** Highest HTF whose POI area this LTF level refines. */
  refinedForTf?: Timeframe;
  label: string; // 'R', 'S', 'RBS', 'SBR', 'OCL', 'GAP', 'QM', 'Strong OB'
}

export type MsnrFocusMode = 'topdown' | 'all';
export type MsnrSensitivityPreset = 'auto' | 'tight' | 'major';

export interface MsnrTurtleSoupEvent {
  id: string;
  side: 'bull' | 'bear';
  sweepIdx: number;
  sweepTime: number;
  sweepExtreme: number; // Exact f64 sweep wick high (bear) or low (bull) — SL anchor
  reclaimIdx: number;
  reclaimTime: number;
  reclaimedLevel: number; // Exact f64 swept level price (HTF POI or LTF swing)
  sourceTf: Timeframe;
  sourceLabel: string; // e.g. 'R', 'S', 'RBS', 'SBR', 'QM', 'SWING'
  isHtfPoiSweep: boolean;
  mssConfirmed: boolean;
  mssIdx?: number;
  mssTime?: number;
  alignedWithStoryline: boolean;
}

export interface MsnrKeyLevelsOptions {
  swingLength?: number;
  maxLevels?: number;
  showSR?: boolean;
  showFlip?: boolean;
  showOcl?: boolean;
  showGap?: boolean;
  showQm?: boolean;
  showStrongOb?: boolean;
  /** Default true: only return fresh, valid, unused levels per Alchemist ISC 1.0 / MSNR rules. */
  onlyValid?: boolean;
  /** When true (with onlyValid: true), also returns unfresh (wick-touched, unbroken) levels for dashed breakout-magnet display. */
  showUnfresh?: boolean;
  /** Internal flag used by Alchemist Entries & Storyline to evaluate full historical causal lifecycle. */
  includeHistorical?: boolean;
}

export interface MsnrStorylineRow {
  timeframe: Timeframe;
  bias: 'bull' | 'bear' | 'neutral';
  sourcePrice: number | null;
  sourceLabel: string | null;
  targetPrice: number | null;
  targetLabel: string | null;
  reactionTime: number | null;
  freshCount: number;
}

export interface MultiTimeframeMsnrResult {
  levels: MsnrKeyLevel[];
  storyline: MsnrStorylineRow[];
  turtleSoups: MsnrTurtleSoupEvent[];
}

const PRIORITY_BY_KIND: Record<MsnrKeyLevelKind, number> = {
  QM_BULL: 6,
  QM_BEAR: 6,
  GAP_BULL: 5,
  GAP_BEAR: 5,
  OB_BULL: 4,
  OB_BEAR: 4,
  RBS: 3,
  SBR: 3,
  OCL_BULL: 2,
  OCL_BEAR: 2,
  R: 1,
  S: 1,
};

const TF_ORDER_RANK: Record<Timeframe, number> = {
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
 * Empirically calibrated MSNR swing length per timeframe (verified on real Gold, EURUSD,
 * and BTCUSDT OHLC data across 1D, 4H, 1H, 15m, and 5m):
 *   - 1M / 1W / 1D: 2 (captures major macro turns cleanly without multi-week lag)
 *   - 4H: 3 (peak 2.0R win rate & reaction ATR; confirms within 12h)
 *   - 1H: 3 (cleanly isolates 1-2 intraday session swings)
 *   - 30m / 15m: 3 (sharp refinement pivots inside HTF key levels)
 *   - 5m / 3m / 1m: 5 (filters micro-chop on sub-15m charts)
 */
export function getOptimalMsnrSwingLength(
  tf: Timeframe,
  preset: MsnrSensitivityPreset = 'auto'
): number {
  let base: number;
  switch (tf) {
    case '1M':
    case '1W':
    case '1D':
      base = 2;
      break;
    case '4H':
    case '1H':
    case '30m':
    case '15m':
      base = 3;
      break;
    case '5m':
    case '3m':
    case '1m':
    default:
      base = 5;
      break;
  }
  if (preset === 'tight') return Math.max(1, base - 1);
  if (preset === 'major') return Math.min(8, base + 1);
  return base;
}

/**
 * Resolves how many swings per side (Bearish / Bullish) should be marked on a given timeframe
 * in Top-Down Focus mode:
 *   - Macro / HTF (4H, 1D, 1W, 1M): 1 major swing per side (clean, uncluttered HTF key levels)
 *   - Intermediate (1H): 2 swings per side (captures 1-2 intraday swings alongside 4H key levels)
 *   - LTF (30m, 15m, 5m, 3m, 1m): 1 primary swing / refinement per HTF key level
 */
export function getDefaultSwingsPerSideForTf(tf: Timeframe): number {
  if (tf === '1H') return 2;
  return 1;
}

/**
 * Clean top-down Malaysian SNR higher timeframes for any active chart:
 *   - 1M / 1W / 1D / 4H: pure own-TF HTF key levels (1 major swing, zero higher clutter)
 *   - 1H: respects exact 4H key levels + marks 1-2 swings of 1H MSNR levels
 *   - 30m / 15m: refines 4H & 1H key levels (takes LTF refinement if near HTF, else marks HTF key level)
 *   - 5m / 3m / 1m: projects 4H & 1H key levels + 15m refinements near HTF (zero micro-noise)
 */
export function getAutoMsnrHigherTimeframes(tf: Timeframe): Timeframe[] {
  switch (tf) {
    case '1m':
    case '3m':
    case '5m':
      return ['15m', '1H', '4H'];
    case '15m':
    case '30m':
      return ['1H', '4H'];
    case '1H':
      return ['4H'];
    case '4H':
    case '1D':
    case '1W':
    case '1M':
    default:
      return [];
  }
}

const CUSTOM_MTF_CANDIDATES: Timeframe[] = ['1H', '4H', '1D', '1W', '1M'];

/**
 * Resolves the exact list of higher timeframes requested by an MSNR Key Levels indicator instance.
 * Shared by ChartViewport's canonical MTF loader and renderer.ts so both stay 100% in sync.
 */
export function resolveMsnrHigherTimeframes(
  params: Record<string, number | string | boolean>,
  activeTf: Timeframe
): Timeframe[] {
  const mode = String(params.mtfMode ?? 'auto');
  if (mode === 'off') return [];
  const activeRank = TF_ORDER_RANK[activeTf] ?? 0;
  if (mode === 'custom') {
    const out: Timeframe[] = [];
    for (const tf of CUSTOM_MTF_CANDIDATES) {
      if ((TF_ORDER_RANK[tf] ?? 0) <= activeRank) continue;
      if (params[`mtf${tf}`] === true) out.push(tf);
    }
    return out;
  }
  return getAutoMsnrHigherTimeframes(activeTf);
}

/**
 * Synchronizes a canonical Higher Timeframe (HTF) candle array with the active Lower Timeframe (LTF)
 * chart candles so that:
 *   1. Zero future HTF candles exist past the active LTF bar (strict zero lookahead in Bar Replay).
 *   2. The currently forming HTF bucket's open/high/low/close is stitched directly from the active LTF
 *      bars (session-aware via NY 17:00 rollover for FX/Metals/Indices, UTC 00:00 for Crypto), matching
 *      the HTF chart's own forming bar to the exact cent on every live tick and every replay step.
 *   3. All completed historical HTF candles keep their exact canonical f64 OHLC bit-for-bit.
 */
export function syncHtfCandlesWithLtf(
  htfCandles: Candle[],
  ltfCandles: Candle[],
  htf: Timeframe,
  symbol?: SymbolId
): Candle[] {
  if (htfCandles.length === 0) return [];
  if (ltfCandles.length === 0) return htfCandles;

  const lastLtf = ltfCandles[ltfCandles.length - 1];
  const activeBucket = getUtcBucketStart(lastLtf.time, htf, symbol);

  // Keep only HTF bars at or before activeBucket (zero lookahead)
  let cutLen = htfCandles.length;
  while (cutLen > 0 && htfCandles[cutLen - 1].time > activeBucket) {
    cutLen--;
  }
  if (cutLen === 0) return [];

  // Collect LTF bars belonging to activeBucket (scan backwards from tail — O(bucket bars))
  let bucketStartIdx = ltfCandles.length;
  while (
    bucketStartIdx > 0 &&
    getUtcBucketStart(ltfCandles[bucketStartIdx - 1].time, htf, symbol) === activeBucket
  ) {
    bucketStartIdx--;
  }
  if (bucketStartIdx >= ltfCandles.length) {
    return cutLen === htfCandles.length ? htfCandles : htfCandles.slice(0, cutLen);
  }

  // Compute exact OHLCV from the LTF bars in activeBucket
  const firstInBucket = ltfCandles[bucketStartIdx];
  let bHigh = firstInBucket.high;
  let bLow = firstInBucket.low;
  let bVol = firstInBucket.volume;
  for (let i = bucketStartIdx + 1; i < ltfCandles.length; i++) {
    const c = ltfCandles[i];
    if (c.high > bHigh) bHigh = c.high;
    if (c.low < bLow) bLow = c.low;
    bVol += c.volume;
  }
  const bClose = lastLtf.close;

  // Did the LTF window cover the start of activeBucket (i.e. we saw an earlier bucket before it)?
  const coversBucketOpen = bucketStartIdx > 0;
  const lastHtf = htfCandles[cutLen - 1];
  const out = htfCandles.slice(0, cutLen);

  if (lastHtf.time === activeBucket) {
    if (coversBucketOpen) {
      // Full LTF coverage of forming HTF bucket -> exact zero-lookahead OHLC from LTF bars
      const openPx = firstInBucket.open;
      out[cutLen - 1] = {
        time: activeBucket,
        open: openPx,
        high: Math.max(openPx, bHigh, bClose),
        low: Math.min(openPx, bLow, bClose),
        close: bClose,
        volume: Math.max(lastHtf.volume, bVol),
      };
    } else {
      // Partial LTF coverage (e.g., 1W/1M bucket started before LTF window) -> preserve canonical open/extremes & merge live tail
      out[cutLen - 1] = {
        time: activeBucket,
        open: lastHtf.open,
        high: Math.max(lastHtf.high, bHigh, bClose),
        low: Math.min(lastHtf.low, bLow, bClose),
        close: bClose,
        volume: Math.max(lastHtf.volume, bVol),
      };
    }
  } else if (activeBucket > lastHtf.time) {
    // Replay or live moved into a new HTF bucket not yet present in cached HTF array
    out.push({
      time: activeBucket,
      open: firstInBucket.open,
      high: Math.max(firstInBucket.open, bHigh, bClose),
      low: Math.min(firstInBucket.open, bLow, bClose),
      close: bClose,
      volume: bVol,
    });
  }

  return out;
}

/**
 * Computes all 8 authentic Malaysian SNR (MSNR) Key Levels strictly on candle bodies/closes:
 *   1. Resistance (R) — A-shape line-chart peak (strictly body/close peak, never shadowed by neighbor wicks)
 *   2. Support (S) — V-shape line-chart valley (strictly body/close trough)
 *   3. RBS — Resistance Become Support (role reversal after body close above R, OCL, or GAP)
 *   4. SBR — Support Become Resistance (role reversal after body close below S, OCL, or GAP)
 *   5. GAP — True price gap level (candle opens away from previous close; anchored on exact prev close)
 *   6. OCL — Open Candle Level (boundary between two consecutive momentum candles; anchored on exact first-candle close)
 *   7. QM — Quasimodo (left-shoulder body level after Head sweep + structural break)
 *   8. Strong OB — Engulfing Order Block preceded by a liquidity sweep
 *
 * Strictly causal (zero lookahead) with exact f64 IEEE-754 price precision (zero rounding/shifting).
 * Detects authentic MSNR MISS (approached within tight proximity of a fresh level without touching)
 * and supports optional Unfresh (wick-touched, unbroken) level return for breakout-magnet mapping.
 */
export function calcMsnrKeyLevels(
  candles: Candle[],
  options: MsnrKeyLevelsOptions = {}
): MsnrKeyLevel[] {
  const n = candles.length;
  if (n < 6) return [];

  const swingLen = Math.max(1, Math.min(12, Math.round(options.swingLength ?? 4)));
  const maxLevels = Math.max(1, Math.min(100, Math.round(options.maxLevels ?? 18)));
  const showSR = options.showSR !== false;
  const showFlip = options.showFlip !== false;
  const showOcl = options.showOcl !== false;
  const showGap = options.showGap !== false;
  const showQm = options.showQm !== false;
  const showStrongOb = options.showStrongOb !== false;
  const includeHistorical = Boolean(options.includeHistorical);
  const onlyValid = includeHistorical ? false : options.onlyValid !== false;
  const showUnfresh = !includeHistorical && Boolean(options.showUnfresh);

  const wasmLevels = wasmCalcMsnrKeyLevels(candles, {
    swingLength: swingLen,
    maxLevels,
    showSR,
    showFlip,
    showOcl,
    showGap,
    showQm,
    showStrongOb,
    onlyValid,
    showUnfresh,
    includeHistorical,
  });
  if (wasmLevels) return wasmLevels;

  const lastBar = candles[n - 1];
  const lastTime = lastBar.time;
  const atrArr = calcATR(candles, Math.min(14, Math.max(2, n - 2)));

  let avgRange = 0;
  const rStart = Math.max(0, n - 60);
  for (let i = rStart; i < n; i++) avgRange += candleRange(candles[i]);
  avgRange = Math.max(avgRange / Math.max(1, n - rStart), 1e-9);

  const getAtr = (idx: number): number => {
    const v = atrArr[idx];
    return v != null && Number.isFinite(v) && v > 0 ? v : avgRange;
  };

  const evaluateLifecycle = (opts: {
    startIdx: number;
    price: number;
    side: 'bull' | 'bear';
    invalidationPrice: number;
    closeInvalidation?: number;
    wickInvalidates?: boolean;
    tapPrice: number;
    requireLatestOnCorrectSide?: boolean;
  }): {
    used: boolean;
    firstTapIdx?: number;
    invalidated: boolean;
    invalidatedIdx?: number;
    mitigated: boolean;
    mitigatedIdx?: number;
    endTime: number;
    touches: number;
    isMiss: boolean;
  } => {
    const {
      startIdx,
      price,
      side,
      invalidationPrice,
      closeInvalidation = invalidationPrice,
      wickInvalidates = true,
      tapPrice,
      requireLatestOnCorrectSide = false,
    } = opts;

    let used = false;
    let firstTapIdx: number | undefined;
    let invalidated = false;
    let invalidatedIdx: number | undefined;
    let touches = 0;
    let hadNearApproach = false;
    let isMiss = false;

    const refAtr = getAtr(startIdx);
    const nearTol = Math.max(refAtr * 0.22, Math.abs(tapPrice) * 0.0002);
    const reboundTol = Math.max(refAtr * 0.35, Math.abs(tapPrice) * 0.0003);

    for (let j = startIdx + 1; j < n; j++) {
      const c = candles[j];

      const broken =
        side === 'bear'
          ? (wickInvalidates && c.high > invalidationPrice) || c.close > closeInvalidation
          : (wickInvalidates && c.low < invalidationPrice) || c.close < closeInvalidation;

      if (broken) {
        invalidated = true;
        invalidatedIdx = j;
        break;
      }

      const tapped = side === 'bear' ? c.high >= tapPrice : c.low <= tapPrice;
      if (tapped) {
        touches++;
        if (firstTapIdx == null) firstTapIdx = j;
        used = true;
        isMiss = false;
      } else if (!used) {
        const dist = side === 'bear' ? tapPrice - c.high : c.low - tapPrice;
        if (dist > 0 && dist <= nearTol) {
          hadNearApproach = true;
        }
        if (hadNearApproach) {
          const closeDist = side === 'bear' ? tapPrice - c.close : c.close - tapPrice;
          if (closeDist >= reboundTol) {
            isMiss = true;
          }
        }
      }
    }

    if (requireLatestOnCorrectSide && !invalidated) {
      if (side === 'bear' && lastBar.close > price) {
        invalidated = true;
        invalidatedIdx = n - 1;
      } else if (side === 'bull' && lastBar.close < price) {
        invalidated = true;
        invalidatedIdx = n - 1;
      }
    }

    if (used || invalidated) {
      isMiss = false;
    }

    const mitigated = used || invalidated;
    let mitigatedIdx: number | undefined;
    if (invalidatedIdx != null && firstTapIdx != null && used) {
      mitigatedIdx = Math.min(invalidatedIdx, firstTapIdx);
    } else if (invalidatedIdx != null) {
      mitigatedIdx = invalidatedIdx;
    } else if (used && firstTapIdx != null) {
      mitigatedIdx = firstTapIdx;
    }

    return {
      used,
      firstTapIdx,
      invalidated,
      invalidatedIdx,
      mitigated,
      mitigatedIdx,
      endTime: mitigatedIdx != null ? candles[mitigatedIdx].time : lastTime,
      touches,
      isMiss,
    };
  };

  const keepByValidity = (life: { used: boolean; invalidated: boolean }): boolean => {
    if (!onlyValid) return true;
    if (life.invalidated) return false;
    return showUnfresh ? true : !life.used;
  };

  interface BodyPivot {
    idx: number;
    turnEndIdx: number;
    time: number;
    confirmIdx: number;
    confirmTime: number;
    price: number;
    invalidationPrice: number;
    isHigh: boolean;
  }

  const pivots: BodyPivot[] = [];

  // --------------------------------------------------------------------------
  // 1. Line-Chart Body/Close Structural Pivots (Resistance R [A] & Support S [V])
  //    Strictly compares closing prices (ignoring wicks) so an adjacent tall wick
  //    never hides a genuine A-peak or V-valley on the line chart!
  // --------------------------------------------------------------------------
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
        if (k < i ? kc > curr.close : kc >= curr.close) {
          isClosePeak = false;
        }
        if (k < i ? kc < curr.close : kc <= curr.close) {
          isCloseTrough = false;
        }
        if (!isClosePeak && !isCloseTrough) break;
      }

      const currBull = curr.close >= curr.open;
      const currBear = curr.close <= curr.open;
      const isATurn =
        isClosePeak && (currBull || curr.close > prev.close) && next.close < curr.close;
      const isVTurn =
        isCloseTrough && (currBear || curr.close < prev.close) && next.close > curr.close;

      const confirmIdx = i + swingLen;
      const confirmTime = candles[confirmIdx].time;

      if (isATurn) {
        pivots.push({
          idx: i,
          turnEndIdx: i + 1,
          time: curr.time,
          confirmIdx,
          confirmTime,
          price: curr.close, // Exact line-chart peak close (0.00 cent error)
          invalidationPrice: Math.max(curr.high, next.high),
          isHigh: true,
        });
      }
      if (isVTurn) {
        pivots.push({
          idx: i,
          turnEndIdx: i + 1,
          time: curr.time,
          confirmIdx,
          confirmTime,
          price: curr.close, // Exact line-chart trough close (0.00 cent error)
          invalidationPrice: Math.min(curr.low, next.low),
          isHigh: false,
        });
      }
    }
  }

  const allLevels: MsnrKeyLevel[] = [];

  for (const p of pivots) {
    // Authentic MSNR flip: body close strictly through the MSNR level price flips R->RBS or S->SBR
    let closeBreakIdx: number | undefined;
    if (showFlip) {
      for (let j = p.turnEndIdx + 1; j < n; j++) {
        const c = candles[j];
        if (p.isHigh ? c.close > p.price : c.close < p.price) {
          closeBreakIdx = j;
          break;
        }
      }
    }

    if (showSR) {
      const life = evaluateLifecycle({
        startIdx: p.turnEndIdx,
        price: p.price,
        side: p.isHigh ? 'bear' : 'bull',
        invalidationPrice: p.invalidationPrice,
        closeInvalidation: p.price, // Body close through exact level invalidates original R/S
        wickInvalidates: true,
        tapPrice: p.price,
        requireLatestOnCorrectSide: !includeHistorical,
      });

      if (keepByValidity(life)) {
        allLevels.push({
          id: `${p.isHigh ? 'R' : 'S'}_${p.idx}`,
          kind: p.isHigh ? 'R' : 'S',
          side: p.isHigh ? 'bear' : 'bull',
          price: p.price,
          zoneTop: p.price,
          zoneBottom: p.price,
          invalidationPrice: p.invalidationPrice,
          originIdx: p.idx,
          originTime: p.time,
          confirmIdx: p.confirmIdx,
          confirmTime: p.confirmTime,
          label: p.isHigh ? 'R' : 'S',
          ...life,
        });
      }
    }

    // ------------------------------------------------------------------------
    // 2. Role-Reversal Flip Levels (RBS & SBR) — exact body-close flip & freshness reset
    // ------------------------------------------------------------------------
    if (showFlip && closeBreakIdx != null) {
      const breakBar = candles[closeBreakIdx];
      const flipInv = p.isHigh
        ? Math.min(p.price, breakBar.low)
        : Math.max(p.price, breakBar.high);

      const flipLife = evaluateLifecycle({
        startIdx: closeBreakIdx,
        price: p.price,
        side: p.isHigh ? 'bull' : 'bear',
        invalidationPrice: flipInv,
        closeInvalidation: p.price, // Exact body close back through flipped level invalidates it
        wickInvalidates: false,
        tapPrice: p.price,
        requireLatestOnCorrectSide: !includeHistorical,
      });

      if (keepByValidity(flipLife)) {
        allLevels.push({
          id: `${p.isHigh ? 'RBS' : 'SBR'}_${p.idx}_${closeBreakIdx}`,
          kind: p.isHigh ? 'RBS' : 'SBR',
          side: p.isHigh ? 'bull' : 'bear',
          price: p.price,
          zoneTop: p.price,
          zoneBottom: p.price,
          invalidationPrice: flipInv,
          originIdx: p.idx,
          originTime: p.time,
          confirmIdx: closeBreakIdx,
          confirmTime: breakBar.time,
          label: p.isHigh ? 'RBS' : 'SBR',
          ...flipLife,
        });
      }
    }
  }

  // --------------------------------------------------------------------------
  // 3. True GAP Levels (GAP_BULL & GAP_BEAR) & Open Candle Levels (OCL_BULL & OCL_BEAR)
  // --------------------------------------------------------------------------
  if (showGap || showOcl) {
    for (let i = 2; i < n; i++) {
      const a = candles[i - 1];
      const b = candles[i];
      const atrVal = getAtr(i);
      const aRange = candleRange(a);
      const bRange = candleRange(b);
      if (aRange <= 0 || bRange <= 0) continue;

      const gap = b.open - a.close;
      const absGap = Math.abs(gap);
      const minGap = Math.max(atrVal * 0.08, Math.abs(a.close) * 0.00025);
      let emittedGapOnBar = false;

      if (showGap && absGap >= minGap) {
        const isBullGap = gap > 0 && b.close > a.close && b.low > a.close;
        const isBearGap = gap < 0 && b.close < a.close && b.high < a.close;

        if (isBullGap || isBearGap) {
          emittedGapOnBar = true;
          const levelPrice = a.close; // Authentic MSNR Gap line = exact previous candle close
          const zTop = Math.max(a.close, b.open);
          const zBot = Math.min(a.close, b.open);
          const inv = isBullGap ? Math.min(a.low, a.close) : Math.max(a.high, a.close);
          const side: 'bull' | 'bear' = isBullGap ? 'bull' : 'bear';

          const life = evaluateLifecycle({
            startIdx: i,
            price: levelPrice,
            side,
            invalidationPrice: inv,
            closeInvalidation: levelPrice,
            wickInvalidates: false,
            tapPrice: levelPrice,
            requireLatestOnCorrectSide: !includeHistorical,
          });

          if (keepByValidity(life)) {
            allLevels.push({
              id: `${isBullGap ? 'GAP_BULL' : 'GAP_BEAR'}_${i}`,
              kind: isBullGap ? 'GAP_BULL' : 'GAP_BEAR',
              side,
              price: levelPrice,
              zoneTop: zTop,
              zoneBottom: zBot,
              invalidationPrice: inv,
              originIdx: i - 1,
              originTime: a.time,
              confirmIdx: i,
              confirmTime: b.time,
              label: 'GAP',
              ...life,
            });
          }

          // Broken GAP flips into fresh RBS / SBR!
          if (showFlip) {
            let gapBreakIdx: number | undefined;
            for (let j = i + 1; j < n; j++) {
              const c = candles[j];
              if (isBullGap ? c.close < levelPrice : c.close > levelPrice) {
                gapBreakIdx = j;
                break;
              }
            }
            if (gapBreakIdx != null) {
              const breakBar = candles[gapBreakIdx];
              const flipSide: 'bull' | 'bear' = isBullGap ? 'bear' : 'bull';
              const flipInv =
                flipSide === 'bull'
                  ? Math.min(levelPrice, breakBar.low)
                  : Math.max(levelPrice, breakBar.high);
              const flipLife = evaluateLifecycle({
                startIdx: gapBreakIdx,
                price: levelPrice,
                side: flipSide,
                invalidationPrice: flipInv,
                closeInvalidation: levelPrice,
                wickInvalidates: false,
                tapPrice: levelPrice,
                requireLatestOnCorrectSide: !includeHistorical,
              });
              if (keepByValidity(flipLife)) {
                allLevels.push({
                  id: `${flipSide === 'bull' ? 'RBS' : 'SBR'}_G${i}_${gapBreakIdx}`,
                  kind: flipSide === 'bull' ? 'RBS' : 'SBR',
                  side: flipSide,
                  price: levelPrice,
                  zoneTop: levelPrice,
                  zoneBottom: levelPrice,
                  invalidationPrice: flipInv,
                  originIdx: i - 1,
                  originTime: a.time,
                  confirmIdx: gapBreakIdx,
                  confirmTime: breakBar.time,
                  label: flipSide === 'bull' ? 'RBS' : 'SBR',
                  ...flipLife,
                });
              }
            }
          }
        }
      }

      if (showOcl && !emittedGapOnBar) {
        const aBody = bodySize(a);
        const bBody = bodySize(b);
        const aRatio = aBody / aRange;
        const bRatio = bBody / bRange;

        const isBullOcl =
          a.close > a.open &&
          b.close > b.open &&
          aRatio >= 0.4 &&
          bRatio >= 0.4 &&
          b.close - a.open >= 1.0 * atrVal &&
          b.close > a.close &&
          b.high > a.high &&
          bBody >= 0.4 * atrVal;

        const isBearOcl =
          a.close < a.open &&
          b.close < b.open &&
          aRatio >= 0.4 &&
          bRatio >= 0.4 &&
          a.open - b.close >= 1.0 * atrVal &&
          b.close < a.close &&
          b.low < a.low &&
          bBody >= 0.4 * atrVal;

        if (isBullOcl || isBearOcl) {
          const levelPrice = a.close; // Exact close of candle 1 in the momentum run
          const zTop = Math.max(a.close, b.open);
          const zBot = Math.min(a.close, b.open);
          const side: 'bull' | 'bear' = isBullOcl ? 'bull' : 'bear';
          const inv = isBullOcl ? a.low : a.high;

          const life = evaluateLifecycle({
            startIdx: i,
            price: levelPrice,
            side,
            invalidationPrice: inv,
            closeInvalidation: a.open,
            wickInvalidates: true,
            tapPrice: levelPrice,
            requireLatestOnCorrectSide: !includeHistorical,
          });

          if (keepByValidity(life)) {
            allLevels.push({
              id: `${isBullOcl ? 'OCL_BULL' : 'OCL_BEAR'}_${i}`,
              kind: isBullOcl ? 'OCL_BULL' : 'OCL_BEAR',
              side,
              price: levelPrice,
              zoneTop: zTop,
              zoneBottom: zBot,
              invalidationPrice: inv,
              originIdx: i,
              originTime: b.time,
              confirmIdx: i,
              confirmTime: b.time,
              label: 'OCL',
              ...life,
            });
          }
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // 4. Quasimodo (QM_BEAR & QM_BULL) on exact body-turn pivots
  // --------------------------------------------------------------------------
  if (showQm && pivots.length >= 3) {
    const highPivots = pivots.filter((p) => p.isHigh);
    const lowPivots = pivots.filter((p) => !p.isHigh);

    let lpPtr = 0;
    for (let h = 1; h < highPivots.length; h++) {
      const h2 = highPivots[h];
      const h1 = highPivots[h - 1];
      if (h2.invalidationPrice <= h1.invalidationPrice) continue;

      while (lpPtr < lowPivots.length && lowPivots[lpPtr].idx <= h1.idx) lpPtr++;
      let l1: BodyPivot | null = null;
      for (let scan = lpPtr; scan < lowPivots.length && lowPivots[scan].idx < h2.idx; scan++) {
        const cur = lowPivots[scan];
        if (!l1 || cur.invalidationPrice < l1.invalidationPrice) l1 = cur;
      }
      if (!l1) continue;

      let breakIdx = -1;
      for (let j = h2.idx + 1; j < n; j++) {
        if (candles[j].close > h2.invalidationPrice || candles[j].high > h2.invalidationPrice) break;
        if (candles[j].close < l1.invalidationPrice) {
          breakIdx = j;
          break;
        }
      }
      if (breakIdx < 0) continue;

      const confirmIdx = Math.max(breakIdx, h2.confirmIdx);
      const life = evaluateLifecycle({
        startIdx: breakIdx,
        price: h1.price,
        side: 'bear',
        invalidationPrice: h2.invalidationPrice,
        wickInvalidates: true,
        tapPrice: h1.price,
        requireLatestOnCorrectSide: !includeHistorical,
      });

      if (keepByValidity(life)) {
        allLevels.push({
          id: `QM_BEAR_${h1.idx}_${h2.idx}`,
          kind: 'QM_BEAR',
          side: 'bear',
          price: h1.price,
          zoneTop: h1.price,
          zoneBottom: h1.price,
          invalidationPrice: h2.invalidationPrice,
          originIdx: h1.idx,
          originTime: h1.time,
          confirmIdx,
          confirmTime: candles[confirmIdx].time,
          label: 'QM',
          ...life,
        });
      }
    }

    let hpPtr = 0;
    for (let l = 1; l < lowPivots.length; l++) {
      const l2 = lowPivots[l];
      const l1 = lowPivots[l - 1];
      if (l2.invalidationPrice >= l1.invalidationPrice) continue;

      while (hpPtr < highPivots.length && highPivots[hpPtr].idx <= l1.idx) hpPtr++;
      let h1: BodyPivot | null = null;
      for (let scan = hpPtr; scan < highPivots.length && highPivots[scan].idx < l2.idx; scan++) {
        const cur = highPivots[scan];
        if (!h1 || cur.invalidationPrice > h1.invalidationPrice) h1 = cur;
      }
      if (!h1) continue;

      let breakIdx = -1;
      for (let j = l2.idx + 1; j < n; j++) {
        if (candles[j].close < l2.invalidationPrice || candles[j].low < l2.invalidationPrice) break;
        if (candles[j].close > h1.invalidationPrice) {
          breakIdx = j;
          break;
        }
      }
      if (breakIdx < 0) continue;

      const confirmIdx = Math.max(breakIdx, l2.confirmIdx);
      const life = evaluateLifecycle({
        startIdx: breakIdx,
        price: l1.price,
        side: 'bull',
        invalidationPrice: l2.invalidationPrice,
        wickInvalidates: true,
        tapPrice: l1.price,
        requireLatestOnCorrectSide: !includeHistorical,
      });

      if (keepByValidity(life)) {
        allLevels.push({
          id: `QM_BULL_${l1.idx}_${l2.idx}`,
          kind: 'QM_BULL',
          side: 'bull',
          price: l1.price,
          zoneTop: l1.price,
          zoneBottom: l1.price,
          invalidationPrice: l2.invalidationPrice,
          originIdx: l1.idx,
          originTime: l1.time,
          confirmIdx,
          confirmTime: candles[confirmIdx].time,
          label: 'QM',
          ...life,
        });
      }
    }
  }

  // --------------------------------------------------------------------------
  // 5. Engulfing × Strong OB (OB_BULL & OB_BEAR)
  // --------------------------------------------------------------------------
  if (showStrongOb) {
    for (let k = 3; k < n - 1; k++) {
      const ob = candles[k];
      const prevLow = Math.min(candles[k - 1].low, candles[k - 2].low, candles[k - 3].low);
      const prevHigh = Math.max(candles[k - 1].high, candles[k - 2].high, candles[k - 3].high);
      const obTop = bodyTop(ob);
      const obBot = bodyBot(ob);
      const atrVal = getAtr(k);

      const sweptLow = ob.low < prevLow;
      const sweptHigh = ob.high > prevHigh;

      if (sweptLow) {
        let confirmIdx = -1;
        for (const e of [k + 1, k + 2]) {
          if (e >= n) break;
          if (e === k + 2 && candles[k + 1].low < ob.low) break;
          const eng = candles[e];
          if (eng.low < ob.low) break;
          const engRange = candleRange(eng);
          if (
            eng.close > eng.open &&
            engRange > 0 &&
            bodySize(eng) / engRange >= 0.45 &&
            eng.close > obTop &&
            eng.close > ob.high &&
            eng.close - ob.low >= 0.85 * atrVal
          ) {
            confirmIdx = e;
            break;
          }
        }

        if (confirmIdx >= 0) {
          const life = evaluateLifecycle({
            startIdx: confirmIdx,
            price: obTop,
            side: 'bull',
            invalidationPrice: ob.low,
            wickInvalidates: true,
            tapPrice: obTop,
            requireLatestOnCorrectSide: !includeHistorical,
          });

          if (keepByValidity(life)) {
            allLevels.push({
              id: `OB_BULL_${k}`,
              kind: 'OB_BULL',
              side: 'bull',
              price: obTop,
              zoneTop: obTop,
              zoneBottom: obBot,
              invalidationPrice: ob.low,
              originIdx: k,
              originTime: ob.time,
              confirmIdx,
              confirmTime: candles[confirmIdx].time,
              label: 'Strong OB',
              ...life,
            });
          }
        }
      }

      if (sweptHigh) {
        let confirmIdx = -1;
        for (const e of [k + 1, k + 2]) {
          if (e >= n) break;
          if (e === k + 2 && candles[k + 1].high > ob.high) break;
          const eng = candles[e];
          if (eng.high > ob.high) break;
          const engRange = candleRange(eng);
          if (
            eng.close < eng.open &&
            engRange > 0 &&
            bodySize(eng) / engRange >= 0.45 &&
            eng.close < obBot &&
            eng.close < ob.low &&
            ob.high - eng.close >= 0.85 * atrVal
          ) {
            confirmIdx = e;
            break;
          }
        }

        if (confirmIdx >= 0) {
          const life = evaluateLifecycle({
            startIdx: confirmIdx,
            price: obBot,
            side: 'bear',
            invalidationPrice: ob.high,
            wickInvalidates: true,
            tapPrice: obBot,
            requireLatestOnCorrectSide: !includeHistorical,
          });

          if (keepByValidity(life)) {
            allLevels.push({
              id: `OB_BEAR_${k}`,
              kind: 'OB_BEAR',
              side: 'bear',
              price: obBot,
              zoneTop: obTop,
              zoneBottom: obBot,
              invalidationPrice: ob.high,
              originIdx: k,
              originTime: ob.time,
              confirmIdx,
              confirmTime: candles[confirmIdx].time,
              label: 'Strong OB',
              ...life,
            });
          }
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // 6. Prioritization & Same-Side Deduplication (exact prices never modified)
  // --------------------------------------------------------------------------
  if (includeHistorical) {
    allLevels.sort((a, b) => a.confirmIdx - b.confirmIdx);
    const histDeduped: MsnrKeyLevel[] = [];
    for (const lv of allLevels) {
      const minSep = Math.max(avgRange * 0.15, Math.abs(lv.price) * 0.0001);
      const duplicate = histDeduped.some(
        (d) =>
          d.side === lv.side &&
          Math.abs(d.confirmIdx - lv.confirmIdx) <= 6 &&
          Math.abs(d.price - lv.price) < minSep
      );
      if (!duplicate) histDeduped.push(lv);
    }
    return histDeduped;
  }

  const kindWeight = (k: MsnrKeyLevelKind): number => {
    switch (k) {
      case 'QM_BULL':
      case 'QM_BEAR':
        return 1.45;
      case 'GAP_BULL':
      case 'GAP_BEAR':
        return 1.4;
      case 'RBS':
      case 'SBR':
        return 1.25;
      case 'OB_BULL':
      case 'OB_BEAR':
        return 1.15;
      case 'OCL_BULL':
      case 'OCL_BEAR':
        return 1.1;
      default:
        return 1.0;
    }
  };

  const refClose = lastBar.close;
  allLevels.sort((a, b) => {
    const aFresh = !a.used && !a.invalidated;
    const bFresh = !b.used && !b.invalidated;
    if (aFresh !== bFresh) return aFresh ? -1 : 1;
    const aScore = Math.abs(a.price - refClose) / kindWeight(a.kind);
    const bScore = Math.abs(b.price - refClose) / kindWeight(b.kind);
    if (aScore !== bScore) return aScore - bScore;
    const pDiff = PRIORITY_BY_KIND[b.kind] - PRIORITY_BY_KIND[a.kind];
    if (pDiff !== 0) return pDiff;
    return b.confirmIdx - a.confirmIdx;
  });

  const deduped: MsnrKeyLevel[] = [];
  for (const lv of allLevels) {
    const minSep = Math.max(avgRange * 0.35, Math.abs(lv.price) * 0.0002);
    const tooClose = deduped.some(
      (d) =>
        d.side === lv.side &&
        d.used === lv.used &&
        d.invalidated === lv.invalidated &&
        Math.abs(d.price - lv.price) < minSep
    );
    if (!tooClose) deduped.push(lv);
    if (deduped.length >= maxLevels) break;
  }

  return deduped.sort((a, b) => a.confirmIdx - b.confirmIdx);
}

/**
 * Computes the authentic Malaysian SNR Storyline for a single timeframe:
 *   - Source: most recent intact level that price wicked/reacted off (without body break) OR most recent RBS/SBR breakout.
 *   - Bias: 'bull' if last reaction was off support/RBS, 'bear' if last reaction was off resistance/SBR.
 *   - Target: nearest opposing FRESH level in the storyline direction.
 */
export function computeMsnrStoryline(
  candles: Candle[],
  timeframe: Timeframe,
  options: Pick<
    MsnrKeyLevelsOptions,
    'swingLength' | 'showSR' | 'showFlip' | 'showOcl' | 'showGap' | 'showQm' | 'showStrongOb'
  > = {}
): MsnrStorylineRow {
  if (candles.length < 6) {
    return {
      timeframe,
      bias: 'neutral',
      sourcePrice: null,
      sourceLabel: null,
      targetPrice: null,
      targetLabel: null,
      reactionTime: null,
      freshCount: 0,
    };
  }

  const lastClose = candles[candles.length - 1].close;
  const histLevels = calcMsnrKeyLevels(candles, {
    ...options,
    maxLevels: 60,
    includeHistorical: true,
  });

  let bestReactionIdx = -1;
  let bias: 'bull' | 'bear' | 'neutral' = 'neutral';
  let sourcePrice: number | null = null;
  let sourceLabel: string | null = null;
  let reactionTime: number | null = null;

  for (const lv of histLevels) {
    // 1. Reaction tap on an intact (unbroken) level: wick tapped & closed back on the reaction side
    if (lv.used && !lv.invalidated && lv.firstTapIdx != null) {
      const tapBar = candles[lv.firstTapIdx];
      const validRejection =
        lv.side === 'bull' ? tapBar.close >= lv.price : tapBar.close <= lv.price;
      if (validRejection && lv.firstTapIdx > bestReactionIdx) {
        bestReactionIdx = lv.firstTapIdx;
        bias = lv.side;
        sourcePrice = lv.price;
        sourceLabel = lv.label;
        reactionTime = tapBar.time;
      }
    }
    // 2. Fresh breakout role-reversal (RBS -> bull, SBR -> bear)
    if ((lv.kind === 'RBS' || lv.kind === 'SBR') && !lv.invalidated && lv.confirmIdx > bestReactionIdx) {
      bestReactionIdx = lv.confirmIdx;
      bias = lv.side;
      sourcePrice = lv.price;
      sourceLabel = lv.label;
      reactionTime = lv.confirmTime;
    }
  }

  // Fresh levels for next opposing target lookup
  const freshLevels = calcMsnrKeyLevels(candles, {
    ...options,
    maxLevels: 30,
    onlyValid: true,
    showUnfresh: false,
    includeHistorical: false,
  });

  let targetPrice: number | null = null;
  let targetLabel: string | null = null;
  let bestTargetDist = Infinity;

  if (bias !== 'neutral') {
    for (const lv of freshLevels) {
      if (bias === 'bull' && lv.side === 'bear' && lv.price > lastClose) {
        const d = lv.price - lastClose;
        if (d < bestTargetDist) {
          bestTargetDist = d;
          targetPrice = lv.price;
          targetLabel = lv.label;
        }
      } else if (bias === 'bear' && lv.side === 'bull' && lv.price < lastClose) {
        const d = lastClose - lv.price;
        if (d < bestTargetDist) {
          bestTargetDist = d;
          targetPrice = lv.price;
          targetLabel = lv.label;
        }
      }
    }
  }

  return {
    timeframe,
    bias,
    sourcePrice,
    sourceLabel,
    targetPrice,
    targetLabel,
    reactionTime,
    freshCount: freshLevels.length,
  };
}

const STRUCTURAL_POI_KINDS = new Set<MsnrKeyLevelKind>([
  'R',
  'S',
  'RBS',
  'SBR',
  'QM_BEAR',
  'QM_BULL',
  'GAP_BEAR',
  'GAP_BULL',
]);

/**
 * Deterministically selects the latest fresh, unused Bearish Key Level (A-level / Supply) and
 * Bullish Key Level (V-level / Demand) for a single timeframe.
 *
 * Uses the exact same rules whether called on the HTF chart directly or on synced HTF candles
 * inside an LTF chart, guaranteeing 0.00-cent cross-chart parity.
 *
 * Strictly filters to unused (`!lv.used && !lv.invalidated`) levels by default.
 */
export function selectLatestPoiLevels(
  levels: MsnrKeyLevel[],
  candles: Candle[],
  timeframe: Timeframe,
  swingsPerSide = 1,
  allowActiveTaps = false
): MsnrKeyLevel[] {
  const n = candles.length;
  if (n < 6 || levels.length === 0) return [];

  const maxSwings = Math.max(1, Math.min(3, Math.round(swingsPerSide)));
  const lastIdx = n - 1;
  const lastClose = candles[lastIdx].close;
  const atrArr = calcATR(candles, Math.min(14, Math.max(2, n - 2)));
  const lastAtr = atrArr[lastIdx];
  const refAtr =
    lastAtr != null && Number.isFinite(lastAtr) && lastAtr > 0
      ? lastAtr
      : Math.max(Math.abs(lastClose) * 0.001, 1e-6);

  const minSwingSeparation = Math.max(refAtr * 0.9, Math.abs(lastClose) * 0.0008);
  const selected: MsnrKeyLevel[] = [];

  for (const side of ['bear', 'bull'] as const) {
    const eligible: Array<{
      lv: MsnrKeyLevel;
      isActiveTap: boolean;
      dist: number;
      ageBars: number;
    }> = [];
    for (const lv of levels) {
      if (lv.invalidated || lv.side !== side) continue;
      const isFresh = !lv.used;
      const isActiveTap =
        allowActiveTaps && lv.used && lv.firstTapIdx != null && lv.firstTapIdx >= lastIdx - 2;
      if (!isFresh && !isActiveTap) continue;
      if (isFresh) {
        if (side === 'bear' && lv.price < lastClose) continue;
        if (side === 'bull' && lv.price > lastClose) continue;
      }
      eligible.push({
        lv,
        isActiveTap,
        dist: Math.abs(lv.price - lastClose),
        ageBars: Math.max(0, lastIdx - lv.confirmIdx),
      });
    }
    if (eligible.length === 0) continue;

    // 1. Prefer authentic structural A/V/Flip/QM/GAP key levels over minor OCL/OB when within reasonable range
    const activeTaps = allowActiveTaps ? eligible.filter((e) => e.isActiveTap) : [];
    const basePool = activeTaps.length > 0 && maxSwings === 1 ? activeTaps : eligible;

    let minDist = Infinity;
    for (const e of basePool) {
      if (e.dist < minDist) minDist = e.dist;
    }
    const structuralNear = basePool.filter(
      (e) =>
        STRUCTURAL_POI_KINDS.has(e.lv.kind) &&
        (maxSwings > 1 || e.dist <= Math.max(minDist * 2.5, refAtr * 2.0))
    );
    const pool = structuralNear.length > 0 ? structuralNear : basePool;

    // 2. Deterministic ranking: closest & freshest recent unused swing
    const tieTol = Math.max(refAtr * 0.12, Math.abs(lastClose) * 0.00012);
    pool.sort((a, b) => {
      if (a.isActiveTap !== b.isActiveTap) return a.isActiveTap ? -1 : 1;
      if (a.isActiveTap && b.isActiveTap) {
        const tapDiff = (b.lv.firstTapIdx ?? 0) - (a.lv.firstTapIdx ?? 0);
        if (tapDiff !== 0) return tapDiff;
      }
      // Gentle recency preference so current market swings beat ancient distant micro-pivots
      const scoreA = a.dist / refAtr + Math.max(0, a.ageBars - 40) * 0.015;
      const scoreB = b.dist / refAtr + Math.max(0, b.ageBars - 40) * 0.015;
      if (Math.abs(scoreA - scoreB) > tieTol / refAtr) {
        return scoreA - scoreB;
      }
      const confDiff = b.lv.confirmIdx - a.lv.confirmIdx;
      if (confDiff !== 0) return confDiff;
      return PRIORITY_BY_KIND[b.lv.kind] - PRIORITY_BY_KIND[a.lv.kind];
    });

    const chosenForSide: typeof pool = [];
    for (const cand of pool) {
      if (chosenForSide.length >= maxSwings) break;
      const tooClose = chosenForSide.some(
        (prev) => Math.abs(prev.lv.price - cand.lv.price) < minSwingSeparation
      );
      if (tooClose) continue;
      chosenForSide.push(cand);
    }

    for (let idx = 0; idx < chosenForSide.length; idx++) {
      const winner = chosenForSide[idx];
      const lv = winner.lv;
      const rawId = lv.id.startsWith(`${timeframe}:`) ? lv.id : `${timeframe}:${lv.id}`;
      selected.push({
        ...lv,
        id: rawId,
        timeframe,
        // Primary swing gets shaded body<->wick Key Level zone; secondary swing on 1H stays a crisp line
        isHtfPoi: idx === 0,
        activeTap: winner.isActiveTap,
        poiZoneTop: Math.max(lv.price, lv.invalidationPrice, lv.zoneTop),
        poiZoneBottom: Math.min(lv.price, lv.invalidationPrice, lv.zoneBottom),
      });
    }
  }

  return selected;
}

function isPriceInsidePoiZone(price: number, poi: MsnrKeyLevel, pad: number): boolean {
  const top = poi.poiZoneTop ?? Math.max(poi.price, poi.invalidationPrice, poi.zoneTop);
  const bot = poi.poiZoneBottom ?? Math.min(poi.price, poi.invalidationPrice, poi.zoneBottom);
  return price >= bot - pad && price <= top + pad;
}

export interface DetectTurtleSoupOptions {
  lookbackBars?: number;
  requireMss?: boolean;
  maxEvents?: number;
  /** When true and HTF POIs exist, only emit LTF Swing Turtle Soups that occur inside/near an HTF POI. */
  restrictSwingToHtfPoi?: boolean;
}

/**
 * Strictly causal (zero-lookahead) Turtle Soup / Liquidity Sweep + Reclaim detector:
 *   - Trigger A (HTF POI Turtle Soup): LTF bar sweeps strictly past an HTF MSNR POI level
 *     (`poi.price`) into the wick liquidity zone and reclaims/closes strictly back on the
 *     reaction side within 1–2 bars (without breaking invalidation).
 *   - Trigger B (LTF Swing Turtle Soup / SFP): LTF bar sweeps strictly past an untouched prior
 *     LTF swing high/low and closes back inside with rejection (filtered to HTF POI zones in
 *     Top-Down Focus mode so noise stays near zero).
 *   - Causal MSS Upgrade (`TS ✓`): marks `mssConfirmed = true` once a subsequent existing bar
 *     closes past the sweep candle's opposite extreme without first invalidating `sweepExtreme`.
 *
 * All prices (`reclaimedLevel`, `sweepExtreme`) are exact f64 IEEE-754 candle/level values.
 */
export function detectTurtleSoupConfirmations(
  candles: Candle[],
  activeTimeframe: Timeframe,
  poiLevels: MsnrKeyLevel[],
  storyline: MsnrStorylineRow[],
  opts: DetectTurtleSoupOptions = {}
): MsnrTurtleSoupEvent[] {
  const n = candles.length;
  if (n < 10) return [];

  const lookbackBars = Math.max(20, Math.min(300, Math.round(opts.lookbackBars ?? 120)));
  const requireMss = Boolean(opts.requireMss);
  const maxEvents = Math.max(1, Math.min(20, Math.round(opts.maxEvents ?? 6)));
  const restrictSwingToHtfPoi = opts.restrictSwingToHtfPoi !== false;

  const atrArr = calcATR(candles, Math.min(14, Math.max(2, n - 2)));
  let avgRange = 0;
  const rStart = Math.max(0, n - 60);
  for (let i = rStart; i < n; i++) avgRange += candleRange(candles[i]);
  avgRange = Math.max(avgRange / Math.max(1, n - rStart), 1e-9);
  const getAtr = (idx: number): number => {
    const v = atrArr[idx];
    return v != null && Number.isFinite(v) && v > 0 ? v : avgRange;
  };

  // Determine dominant HTF storyline bias for alignment badge
  const htfStoryRows = storyline.filter((r) => r.timeframe !== activeTimeframe && r.bias !== 'neutral');
  const primaryBias =
    htfStoryRows.length > 0
      ? htfStoryRows[0].bias
      : storyline.find((r) => r.bias !== 'neutral')?.bias ?? 'neutral';

  const scanStart = Math.max(2, n - lookbackBars);
  const rawEvents: MsnrTurtleSoupEvent[] = [];

  const checkCausalMss = (
    side: 'bull' | 'bear',
    sweepIdx: number,
    reclaimIdx: number,
    sweepExtreme: number
  ): { mssConfirmed: boolean; mssIdx?: number; mssTime?: number } => {
    const trigger =
      side === 'bear'
        ? Math.min(candles[sweepIdx].low, candles[reclaimIdx].low)
        : Math.max(candles[sweepIdx].high, candles[reclaimIdx].high);
    const maxScan = Math.min(n - 1, reclaimIdx + 8);
    for (let m = reclaimIdx + 1; m <= maxScan; m++) {
      const c = candles[m];
      if (side === 'bear' ? c.close > sweepExtreme : c.close < sweepExtreme) {
        return { mssConfirmed: false };
      }
      if (side === 'bear' ? c.close < trigger : c.close > trigger) {
        return { mssConfirmed: true, mssIdx: m, mssTime: c.time };
      }
    }
    return { mssConfirmed: false };
  };

  const htfOnlyPois = poiLevels.filter((p) => p.timeframe && p.timeframe !== activeTimeframe);

  // --------------------------------------------------------------------------
  // Trigger A: Direct HTF / Active POI Turtle Soup (Sweep poi.price + Reclaim)
  // --------------------------------------------------------------------------
  for (const poi of poiLevels) {
    if (poi.invalidated) continue;
    const poiTf = poi.timeframe ?? activeTimeframe;
    const isHtf = poiTf !== activeTimeframe;
    const level = poi.price;
    const isBear = poi.side === 'bear';
    const wickBound = isBear
      ? Math.max(poi.price, poi.invalidationPrice)
      : Math.min(poi.price, poi.invalidationPrice);

    for (let j = scanStart; j < n; j++) {
      const c = candles[j];
      // Strict zero-lookahead guard: never trigger before POI existed & confirmed
      if (c.time <= poi.originTime || c.time < poi.confirmTime) continue;

      const prev = candles[j - 1];
      const atr = getAtr(j);
      const minReject = Math.max(atr * 0.14, Math.abs(level) * 0.0001);
      const minPen = Math.max(atr * 0.04, Math.abs(level) * 0.00004);
      const maxOverrun =
        poi.kind === 'R' || poi.kind === 'S'
          ? Math.max(atr * 0.45, Math.abs(wickBound - level) * 0.15)
          : Math.max(atr * 1.1, Math.abs(wickBound - level) * 0.35);

      let reclaimIdx = -1;
      let sweepExtreme = isBear ? c.high : c.low;

      if (isBear) {
        // Approach from below & wick strictly above exact level by at least minPen
        if (prev.close > level || c.high <= level + minPen) continue;
        const maxHighAllowed = Math.max(wickBound, level) + maxOverrun;
        if (c.high > maxHighAllowed) continue;

        if (c.close < level) {
          // 1-bar Turtle Soup (sweep & immediate reclaim close)
          reclaimIdx = j;
          sweepExtreme = c.high;
        } else if (
          j + 1 < n &&
          c.close <= Math.max(wickBound, level + atr * 0.9) &&
          candles[j + 1].close < level &&
          candles[j + 1].high <= Math.max(maxHighAllowed, c.high + atr * 0.35)
        ) {
          // 2-bar Turtle Soup (sweep bar followed by immediate reclaim bar)
          reclaimIdx = j + 1;
          sweepExtreme = Math.max(c.high, candles[j + 1].high);
        }

        if (reclaimIdx >= 0 && sweepExtreme - candles[reclaimIdx].close < minReject) {
          reclaimIdx = -1;
        }
      } else {
        // Bullish mirror: approach from above & wick strictly below exact level by at least minPen
        if (prev.close < level || c.low >= level - minPen) continue;
        const minLowAllowed = Math.min(wickBound, level) - maxOverrun;
        if (c.low < minLowAllowed) continue;

        if (c.close > level) {
          reclaimIdx = j;
          sweepExtreme = c.low;
        } else if (
          j + 1 < n &&
          c.close >= Math.min(wickBound, level - atr * 0.9) &&
          candles[j + 1].close > level &&
          candles[j + 1].low >= Math.min(minLowAllowed, c.low - atr * 0.35)
        ) {
          reclaimIdx = j + 1;
          sweepExtreme = Math.min(c.low, candles[j + 1].low);
        }

        if (reclaimIdx >= 0 && candles[reclaimIdx].close - sweepExtreme < minReject) {
          reclaimIdx = -1;
        }
      }

      if (reclaimIdx >= 0) {
        const mss = checkCausalMss(poi.side, j, reclaimIdx, sweepExtreme);
        rawEvents.push({
          id: `TS_${poi.side}_${poiTf}_${poi.label}_${j}`,
          side: poi.side,
          sweepIdx: j,
          sweepTime: c.time,
          sweepExtreme,
          reclaimIdx,
          reclaimTime: candles[reclaimIdx].time,
          reclaimedLevel: level, // Exact f64 POI level
          sourceTf: poiTf,
          sourceLabel: poi.label,
          isHtfPoiSweep: isHtf,
          mssConfirmed: mss.mssConfirmed,
          mssIdx: mss.mssIdx,
          mssTime: mss.mssTime,
          alignedWithStoryline: primaryBias === poi.side || isHtf,
        });
        // Cooldown so a single reaction cluster doesn't spam overlapping pills
        j = reclaimIdx + 2;
      }
    }
  }

  // --------------------------------------------------------------------------
  // Trigger B: LTF Swing Turtle Soup / SFP (restricted to HTF POIs when present)
  // --------------------------------------------------------------------------
  const swLen = 3;
  interface CausalSwing {
    idx: number;
    confirmIdx: number;
    price: number;
    isHigh: boolean;
  }
  const swings: CausalSwing[] = [];
  const swingScanStart = Math.max(swLen, scanStart - 64);
  for (let i = swingScanStart; i < n - swLen; i++) {
    let isH = true;
    let isL = true;
    const ci = candles[i];
    for (let k = i - swLen; k <= i + swLen; k++) {
      if (k === i) continue;
      if (candles[k].high >= ci.high) isH = false;
      if (candles[k].low <= ci.low) isL = false;
      if (!isH && !isL) break;
    }
    if (isH) swings.push({ idx: i, confirmIdx: i + swLen, price: ci.high, isHigh: true });
    if (isL) swings.push({ idx: i, confirmIdx: i + swLen, price: ci.low, isHigh: false });
  }

  const bearHtfPois = htfOnlyPois.filter((p) => p.side === 'bear');
  const bullHtfPois = htfOnlyPois.filter((p) => p.side === 'bull');
  const hasHtfPois = htfOnlyPois.length > 0;
  const minSwingAge = hasHtfPois ? 4 : 6;
  const minRejectMult = hasHtfPois ? 0.25 : 0.38;

  for (let j = scanStart; j < n; j++) {
    const c = candles[j];
    const atr = getAtr(j);
    const cRange = Math.max(candleRange(c), 1e-9);

    // Check Bearish Swing Turtle Soup
    for (let s = swings.length - 1; s >= 0; s--) {
      const sw = swings[s];
      if (!sw.isHigh) continue;
      if (sw.confirmIdx >= j || j - sw.idx < minSwingAge) continue;
      if (j - sw.idx > 60) break;

      if (c.high <= sw.price) continue;

      // Ensure swing was untouched prior to bar j
      let touchedBefore = false;
      for (let k = sw.idx + 1; k < j; k++) {
        if (candles[k].high > sw.price) {
          touchedBefore = true;
          break;
        }
      }
      if (touchedBefore) continue;

      let reclaimIdx = -1;
      let sweepExtreme = c.high;
      if (c.close < sw.price) {
        const upperWick = c.high - bodyTop(c);
        if (upperWick / cRange >= 0.25 && c.high - c.close >= atr * minRejectMult) {
          reclaimIdx = j;
        }
      } else if (
        j + 1 < n &&
        candles[j + 1].close < sw.price &&
        candles[j + 1].close < c.open &&
        Math.max(c.high, candles[j + 1].high) - candles[j + 1].close >= atr * minRejectMult
      ) {
        reclaimIdx = j + 1;
        sweepExtreme = Math.max(c.high, candles[j + 1].high);
      }

      if (reclaimIdx >= 0) {
        let matchedPoi: MsnrKeyLevel | undefined;
        if (restrictSwingToHtfPoi && hasHtfPois) {
          matchedPoi = bearHtfPois.find(
            (p) =>
              isPriceInsidePoiZone(sweepExtreme, p, atr * 1.25) ||
              isPriceInsidePoiZone(sw.price, p, atr * 1.25)
          );
          if (!matchedPoi) continue;
        }
        const mss = checkCausalMss('bear', j, reclaimIdx, sweepExtreme);
        rawEvents.push({
          id: `TS_bear_SWING_${j}_${sw.idx}`,
          side: 'bear',
          sweepIdx: j,
          sweepTime: c.time,
          sweepExtreme,
          reclaimIdx,
          reclaimTime: candles[reclaimIdx].time,
          reclaimedLevel: sw.price, // Exact f64 prior swing high
          sourceTf: matchedPoi?.timeframe ?? activeTimeframe,
          sourceLabel: matchedPoi ? `SWING` : 'SWING',
          isHtfPoiSweep: false,
          mssConfirmed: mss.mssConfirmed,
          mssIdx: mss.mssIdx,
          mssTime: mss.mssTime,
          alignedWithStoryline: primaryBias === 'bear' || Boolean(matchedPoi),
        });
        break;
      }
    }

    // Check Bullish Swing Turtle Soup
    for (let s = swings.length - 1; s >= 0; s--) {
      const sw = swings[s];
      if (sw.isHigh) continue;
      if (sw.confirmIdx >= j || j - sw.idx < minSwingAge) continue;
      if (j - sw.idx > 60) break;

      if (c.low >= sw.price) continue;

      let touchedBefore = false;
      for (let k = sw.idx + 1; k < j; k++) {
        if (candles[k].low < sw.price) {
          touchedBefore = true;
          break;
        }
      }
      if (touchedBefore) continue;

      let reclaimIdx = -1;
      let sweepExtreme = c.low;
      if (c.close > sw.price) {
        const lowerWick = bodyBot(c) - c.low;
        if (lowerWick / cRange >= 0.25 && c.close - c.low >= atr * minRejectMult) {
          reclaimIdx = j;
        }
      } else if (
        j + 1 < n &&
        candles[j + 1].close > sw.price &&
        candles[j + 1].close > c.open &&
        candles[j + 1].close - Math.min(c.low, candles[j + 1].low) >= atr * minRejectMult
      ) {
        reclaimIdx = j + 1;
        sweepExtreme = Math.min(c.low, candles[j + 1].low);
      }

      if (reclaimIdx >= 0) {
        let matchedPoi: MsnrKeyLevel | undefined;
        if (restrictSwingToHtfPoi && hasHtfPois) {
          matchedPoi = bullHtfPois.find(
            (p) =>
              isPriceInsidePoiZone(sweepExtreme, p, atr * 1.25) ||
              isPriceInsidePoiZone(sw.price, p, atr * 1.25)
          );
          if (!matchedPoi) continue;
        }
        const mss = checkCausalMss('bull', j, reclaimIdx, sweepExtreme);
        rawEvents.push({
          id: `TS_bull_SWING_${j}_${sw.idx}`,
          side: 'bull',
          sweepIdx: j,
          sweepTime: c.time,
          sweepExtreme,
          reclaimIdx,
          reclaimTime: candles[reclaimIdx].time,
          reclaimedLevel: sw.price, // Exact f64 prior swing low
          sourceTf: matchedPoi?.timeframe ?? activeTimeframe,
          sourceLabel: 'SWING',
          isHtfPoiSweep: false,
          mssConfirmed: mss.mssConfirmed,
          mssIdx: mss.mssIdx,
          mssTime: mss.mssTime,
          alignedWithStoryline: primaryBias === 'bull' || Boolean(matchedPoi),
        });
        break;
      }
    }
  }

  // Deduplicate nearby same-side events (keep HTF POI > MSS > higher TF)
  const scoreEvent = (ev: MsnrTurtleSoupEvent): number =>
    (ev.isHtfPoiSweep ? 100 : 0) +
    (ev.mssConfirmed ? 40 : 0) +
    (TF_ORDER_RANK[ev.sourceTf] ?? 0) * 3;

  rawEvents.sort((a, b) => scoreEvent(b) - scoreEvent(a) || b.reclaimIdx - a.reclaimIdx);
  const deduped: MsnrTurtleSoupEvent[] = [];
  for (const ev of rawEvents) {
    if (requireMss && !ev.mssConfirmed) continue;
    const overlaps = deduped.some(
      (d) => d.side === ev.side && Math.abs(d.sweepIdx - ev.sweepIdx) <= 3
    );
    if (!overlaps) deduped.push(ev);
  }

  deduped.sort((a, b) => a.reclaimIdx - b.reclaimIdx);
  return deduped.length > maxEvents ? deduped.slice(deduped.length - maxEvents) : deduped;
}

export interface MultiTimeframeMsnrInput {
  symbol: SymbolId;
  activeTimeframe: Timeframe;
  activeCandles: Candle[];
  htfCandlesByTf: Partial<Record<Timeframe, Candle[]>>;
  higherTimeframes: Timeframe[];
  includeActiveTf?: boolean;
  options: MsnrKeyLevelsOptions;
  htfMaxLevelsPerTf?: number;
  /** 'topdown' focuses on HTF key levels + strict LTF refinements inside them; 'all' shows full map (default 'all'). */
  focusMode?: MsnrFocusMode;
  /** Empirically calibrated sensitivity preset ('auto' | 'tight' | 'major'). Used when options.swingLength is omitted or 0. */
  sensitivityPreset?: MsnrSensitivityPreset;
  /** Enable causal zero-lookahead Turtle Soup (SFP / Liquidity Sweep + Reclaim) detection. */
  detectTurtleSoup?: boolean;
  /** When true, only emit Turtle Soup confirmations that also closed an LTF micro-MSS. */
  turtleSoupRequireMss?: boolean;
  /** Maximum number of recent Turtle Soup events to return (default 6). */
  maxTurtleSoups?: number;
}

const REFINE_TF_MAX_RANK = TF_ORDER_RANK['30m'];
const REFINE_15M_RANK = TF_ORDER_RANK['15m'];

/**
 * Extracts exact LTF (15m / 30m) refinement levels strictly inside/near active HTF Key Levels.
 * Always prioritizes the single sharpest structural LTF refinement closest to the HTF Key Level
 * per side, and NEVER invents mid-range LTF noise when no refinement exists near an HTF level.
 */
function extractLtfRefinements(
  ltfCandles: Candle[],
  ltfTf: Timeframe,
  htfPoiLevels: MsnrKeyLevel[],
  options: MsnrKeyLevelsOptions,
  poiPoolMax: number,
  allowActiveTaps = false
): { refined: MsnrKeyLevel[]; ownPois: MsnrKeyLevel[] } {
  if (ltfCandles.length < 6) return { refined: [], ownPois: [] };

  const atrArr = calcATR(ltfCandles, Math.min(14, Math.max(2, ltfCandles.length - 2)));
  const lastAtr = atrArr[atrArr.length - 1];
  const lastClose = ltfCandles[ltfCandles.length - 1].close;
  const safeAtr =
    lastAtr != null && Number.isFinite(lastAtr) && lastAtr > 0
      ? lastAtr
      : Math.max(Math.abs(lastClose) * 0.001, 1e-6);

  const pool = calcMsnrKeyLevels(ltfCandles, {
    ...options,
    onlyValid: true,
    showUnfresh: allowActiveTaps,
    includeHistorical: false,
    maxLevels: poiPoolMax,
  });
  const ownPois = selectLatestPoiLevels(pool, ltfCandles, ltfTf, 1, allowActiveTaps);

  if (htfPoiLevels.length === 0) {
    return { refined: [], ownPois };
  }

  const candidates = calcMsnrKeyLevels(ltfCandles, {
    ...options,
    onlyValid: true,
    showUnfresh: false,
    includeHistorical: false,
    maxLevels: Math.max(options.maxLevels ?? 12, 24),
  });

  const refinePad = Math.max(safeAtr * 1.15, Math.abs(lastClose) * 0.00045);
  const refinedScored: Array<{
    level: MsnrKeyLevel;
    htfRank: number;
    distToHtf: number;
    isStructural: boolean;
  }> = [];

  for (const lv of candidates) {
    if (lv.invalidated || lv.used) continue;
    let bestPoi: MsnrKeyLevel | undefined;
    let bestHtfRank = -1;
    let bestDist = Infinity;

    for (const poi of htfPoiLevels) {
      if (poi.side !== lv.side) continue;
      if (isPriceInsidePoiZone(lv.price, poi, refinePad)) {
        const rank = TF_ORDER_RANK[poi.timeframe ?? ltfTf] ?? 0;
        const dist = Math.abs(lv.price - poi.price);
        if (rank > bestHtfRank || (rank === bestHtfRank && dist < bestDist)) {
          bestPoi = poi;
          bestHtfRank = rank;
          bestDist = dist;
        }
      }
    }

    if (bestPoi && bestPoi.timeframe) {
      refinedScored.push({
        level: {
          ...lv,
          id: `${ltfTf}:${lv.id}`,
          timeframe: ltfTf,
          isRefined: true,
          refinedForTf: bestPoi.timeframe,
        },
        htfRank: bestHtfRank,
        distToHtf: bestDist,
        isStructural: STRUCTURAL_POI_KINDS.has(lv.kind),
      });
    }
  }

  // Pick at most 1 sharpest refined LTF level per side (prefer highest HTF parent -> structural -> closest to HTF line)
  const pickBestForSide = (side: 'bear' | 'bull'): MsnrKeyLevel[] => {
    const list = refinedScored
      .filter((r) => r.level.side === side)
      .sort((a, b) => {
        if (b.htfRank !== a.htfRank) return b.htfRank - a.htfRank;
        if (a.isStructural !== b.isStructural) return a.isStructural ? -1 : 1;
        if (a.distToHtf !== b.distToHtf) return a.distToHtf - b.distToHtf;
        return PRIORITY_BY_KIND[b.level.kind] - PRIORITY_BY_KIND[a.level.kind];
      });
    return list.slice(0, 1).map((r) => r.level);
  };

  return {
    refined: [...pickBestForSide('bear'), ...pickBestForSide('bull')],
    ownPois,
  };
}

/**
 * Projects exact-cent MSNR Key Levels across the active timeframe + higher timeframes:
 *   - 4H / 1D / 1W / 1M: marks 1 clean major swing of own unused HTF key levels
 *   - 1H: projects exact unused 4H key levels (0.00c parity) + marks 1-2 swings of unused 1H MSNR key levels
 *   - 30m / 15m: respects unused HTF key levels and refines ONLY near them (if none nearby, clearly marks HTF key level)
 *   - 5m / 3m / 1m: projects exact unused HTF key levels + 15m refinements near HTF (zero micro-noise)
 */
export function calcMultiTimeframeMsnr(input: MultiTimeframeMsnrInput): MultiTimeframeMsnrResult {
  const {
    symbol,
    activeTimeframe,
    activeCandles,
    htfCandlesByTf,
    higherTimeframes,
    includeActiveTf = true,
    options,
    htfMaxLevelsPerTf = 8,
    focusMode = 'all',
    sensitivityPreset,
    detectTurtleSoup = false,
    turtleSoupRequireMss = false,
    maxTurtleSoups = 6,
  } = input;

  if (activeCandles.length < 6) {
    return { levels: [], storyline: [], turtleSoups: [] };
  }

  // Strictly unused levels only unless explicit Turtle Soup confirmation mode requests active-tap preservation
  const allowActiveTaps = Boolean(detectTurtleSoup);

  const manualSwingOverride =
    options.swingLength != null && Number.isFinite(options.swingLength) && options.swingLength > 0
      ? Math.round(options.swingLength)
      : null;

  const resolveOptsForTf = (tf: Timeframe): MsnrKeyLevelsOptions => {
    const resolvedSwing =
      manualSwingOverride != null
        ? manualSwingOverride
        : getOptimalMsnrSwingLength(tf, sensitivityPreset ?? 'auto');
    return {
      ...options,
      swingLength: resolvedSwing,
    };
  };

  const activeRank = TF_ORDER_RANK[activeTimeframe] ?? 0;
  const uniqueHigherTfs = Array.from(new Set(higherTimeframes))
    .filter((tf) => (TF_ORDER_RANK[tf] ?? 0) > activeRank)
    .sort((a, b) => (TF_ORDER_RANK[b] ?? 0) - (TF_ORDER_RANK[a] ?? 0)); // Highest TF first

  const ltfAtrArr = calcATR(activeCandles, Math.min(14, Math.max(2, activeCandles.length - 2)));
  const lastAtr = ltfAtrArr[ltfAtrArr.length - 1];
  const lastPrice = activeCandles[activeCandles.length - 1].close;
  const safeLtfAtr =
    lastAtr != null && Number.isFinite(lastAtr) && lastAtr > 0
      ? lastAtr
      : Math.max(Math.abs(lastPrice) * 0.001, 1e-6);

  const combinedLevels: MsnrKeyLevel[] = [];
  const storyline: MsnrStorylineRow[] = [];
  const htfPoiLevels: MsnrKeyLevel[] = [];
  const projected15mRefinements: MsnrKeyLevel[] = [];
  const poiPoolMax = Math.max(24, options.maxLevels ?? 18);

  const addedIds = new Set<string>();
  const pushUnique = (lv: MsnrKeyLevel) => {
    if (addedIds.has(lv.id)) return;
    addedIds.add(lv.id);
    combinedLevels.push(lv);
  };

  // 1. Higher timeframes (exact-cent synced with active LTF candles)
  for (const htf of uniqueHigherTfs) {
    const rawHtf = htfCandlesByTf[htf];
    if (!rawHtf || rawHtf.length < 6) continue;
    const syncedHtf = syncHtfCandlesWithLtf(rawHtf, activeCandles, htf, symbol);
    if (syncedHtf.length < 6) continue;

    const htfOpts = resolveOptsForTf(htf);

    if (focusMode === 'topdown') {
      if (htf === '15m') {
        // On sub-15m charts (5m/3m/1m), 15m acts strictly as the HTF -> 15m refinement layer (0.00c parity with 15m chart!)
        if (htfPoiLevels.length > 0) {
          const { refined } = extractLtfRefinements(
            syncedHtf,
            '15m',
            htfPoiLevels,
            htfOpts,
            poiPoolMax,
            allowActiveTaps
          );
          for (const r of refined) {
            projected15mRefinements.push(r);
            pushUnique(r);
          }
          // When no 15m refinement exists near an HTF key level, keep the HTF key level cleanly with ZERO mid-range fallback!
        } else {
          // If only 15m was loaded above 5m/1m, expose latest fresh 15m key levels cleanly
          const pool15 = calcMsnrKeyLevels(syncedHtf, {
            ...htfOpts,
            onlyValid: true,
            showUnfresh: allowActiveTaps,
            includeHistorical: false,
            maxLevels: poiPoolMax,
          });
          for (const p of selectLatestPoiLevels(pool15, syncedHtf, '15m', 1, allowActiveTaps)) {
            htfPoiLevels.push(p);
            pushUnique(p);
          }
        }
      } else {
        // Strict HTF (> 15m): strictly unused levels only unless active-tap Turtle Soup mode is enabled
        const pool = calcMsnrKeyLevels(syncedHtf, {
          ...htfOpts,
          onlyValid: true,
          showUnfresh: allowActiveTaps,
          includeHistorical: false,
          maxLevels: poiPoolMax,
        });
        // Always project 1 clean primary swing per HTF onto lower charts to keep higher-TF reference crystal clear
        const pois = selectLatestPoiLevels(pool, syncedHtf, htf, 1, allowActiveTaps);
        for (const p of pois) {
          htfPoiLevels.push(p);
          pushUnique(p);
        }
      }
    } else {
      const htfLevels = calcMsnrKeyLevels(syncedHtf, {
        ...htfOpts,
        maxLevels: Math.min(htfOpts.maxLevels ?? 18, htfMaxLevelsPerTf),
      });
      const htfPois = selectLatestPoiLevels(htfLevels, syncedHtf, htf, 1, allowActiveTaps);
      const poiIdSet = new Set(htfPois.map((p) => p.id));
      for (const p of htfPois) htfPoiLevels.push(p);
      for (const lv of htfLevels) {
        const scopedId = `${htf}:${lv.id}`;
        const matchedPoi = poiIdSet.has(scopedId)
          ? htfPois.find((p) => p.id === scopedId)
          : undefined;
        pushUnique({
          ...lv,
          id: scopedId,
          timeframe: htf,
          ...(matchedPoi
            ? {
                isHtfPoi: true,
                activeTap: matchedPoi.activeTap,
                poiZoneTop: matchedPoi.poiZoneTop,
                poiZoneBottom: matchedPoi.poiZoneBottom,
              }
            : {}),
        });
      }
    }
    storyline.push(computeMsnrStoryline(syncedHtf, htf, htfOpts));
  }

  // 2. Active chart timeframe
  const activeOpts = resolveOptsForTf(activeTimeframe);
  const activePoiLevels: MsnrKeyLevel[] = [];
  if (includeActiveTf) {
    if (focusMode === 'topdown') {
      if (activeRank > REFINE_TF_MAX_RANK) {
        // 1H (1-2 swings + 4H anchor) and 4H/1D/1W/1M (1 major swing)
        const swingsForActive = getDefaultSwingsPerSideForTf(activeTimeframe);
        const activePool = calcMsnrKeyLevels(activeCandles, {
          ...activeOpts,
          onlyValid: true,
          showUnfresh: allowActiveTaps,
          includeHistorical: false,
          maxLevels: poiPoolMax,
        });
        const ownPois = selectLatestPoiLevels(
          activePool,
          activeCandles,
          activeTimeframe,
          swingsForActive,
          allowActiveTaps
        );
        const refinePad1H = Math.max(safeLtfAtr * 1.15, Math.abs(lastPrice) * 0.00045);

        for (const p of ownPois) {
          activePoiLevels.push(p);
          // On 1H, if a 1H level sits inside/near a projected 4H key level, tag it as a 4H refinement!
          let refinedParent: Timeframe | undefined;
          if (activeTimeframe === '1H' && htfPoiLevels.length > 0) {
            const match = htfPoiLevels.find(
              (htfPoi) =>
                htfPoi.side === p.side && isPriceInsidePoiZone(p.price, htfPoi, refinePad1H)
            );
            if (match?.timeframe) refinedParent = match.timeframe;
          }
          pushUnique(
            refinedParent
              ? { ...p, isRefined: true, refinedForTf: refinedParent }
              : p
          );
        }
      } else if (activeRank >= REFINE_15M_RANK) {
        // 30m & 15m charts: dedicated top-down refinement timeframes for HTF Key Levels!
        const { refined, ownPois } = extractLtfRefinements(
          activeCandles,
          activeTimeframe,
          htfPoiLevels,
          activeOpts,
          poiPoolMax,
          allowActiveTaps
        );
        for (const p of ownPois) activePoiLevels.push(p);

        if (htfPoiLevels.length === 0) {
          // Single-TF mode (MTF off): show latest unused own-TF key levels cleanly
          for (const p of ownPois) pushUnique(p);
        } else {
          // Strict Top-Down Refining: ONLY take LTF refinements near HTF Key Levels;
          // if none exist near an HTF key level, keep the HTF Key Level clean with zero mid-range noise!
          for (const r of refined) pushUnique(r);
        }
      } else {
        // Sub-15m charts (5m, 3m, 1m): strictly carry HTF key levels + 15m refinements (0 micro-noise!)
        if (htfPoiLevels.length === 0 && projected15mRefinements.length === 0) {
          const activePool = calcMsnrKeyLevels(activeCandles, {
            ...activeOpts,
            onlyValid: true,
            showUnfresh: allowActiveTaps,
            includeHistorical: false,
            maxLevels: poiPoolMax,
          });
          for (const p of selectLatestPoiLevels(
            activePool,
            activeCandles,
            activeTimeframe,
            1,
            allowActiveTaps
          )) {
            activePoiLevels.push(p);
            pushUnique(p);
          }
        }
      }
    } else {
      const activeLevels = calcMsnrKeyLevels(activeCandles, activeOpts);
      const refinePad = Math.max(safeLtfAtr * 1.15, Math.abs(lastPrice) * 0.00045);
      for (const lv of activeLevels) {
        let matchedHtf: Timeframe | undefined;
        if (
          !lv.invalidated &&
          htfPoiLevels.length > 0 &&
          (activeTimeframe === '15m' || activeTimeframe === '30m')
        ) {
          for (const poi of htfPoiLevels) {
            if (poi.side !== lv.side) continue;
            if (isPriceInsidePoiZone(lv.price, poi, refinePad)) {
              if (
                !matchedHtf ||
                (TF_ORDER_RANK[poi.timeframe ?? activeTimeframe] ?? 0) >
                  (TF_ORDER_RANK[matchedHtf] ?? 0)
              ) {
                matchedHtf = poi.timeframe;
              }
            }
          }
        }
        pushUnique({
          ...lv,
          id: `${activeTimeframe}:${lv.id}`,
          timeframe: activeTimeframe,
          ...(matchedHtf ? { isRefined: true, refinedForTf: matchedHtf } : {}),
        });
      }
    }
    storyline.push(computeMsnrStoryline(activeCandles, activeTimeframe, activeOpts));
  }

  // 3. Multi-Timeframe Confluence annotation (NEVER modifies lv.price — exact cent preserved!)
  const confluenceTol = Math.max(safeLtfAtr * 0.25, Math.abs(lastPrice) * 0.00035);

  for (let i = 0; i < combinedLevels.length; i++) {
    const a = combinedLevels[i];
    if (a.invalidated) continue;
    const matchedTfs: Timeframe[] = [];
    for (let j = 0; j < combinedLevels.length; j++) {
      if (i === j) continue;
      const b = combinedLevels[j];
      if (b.invalidated || !b.timeframe || b.timeframe === a.timeframe) continue;
      if (Math.abs(a.price - b.price) <= confluenceTol && !matchedTfs.includes(b.timeframe)) {
        matchedTfs.push(b.timeframe);
      }
    }
    if (matchedTfs.length > 0) {
      matchedTfs.sort((x, y) => (TF_ORDER_RANK[y] ?? 0) - (TF_ORDER_RANK[x] ?? 0));
      a.confluenceTfs = matchedTfs;
    }
  }

  // 4. Optional Causal Zero-Lookahead Turtle Soup (TS / TS ✓) Confirmation Detection
  let turtleSoups: MsnrTurtleSoupEvent[] = [];
  if (detectTurtleSoup) {
    const tsPois =
      htfPoiLevels.length > 0 || projected15mRefinements.length > 0
        ? [...htfPoiLevels, ...projected15mRefinements]
        : activePoiLevels;
    turtleSoups = detectTurtleSoupConfirmations(
      activeCandles,
      activeTimeframe,
      tsPois,
      storyline,
      {
        lookbackBars: 120,
        requireMss: turtleSoupRequireMss,
        maxEvents: maxTurtleSoups,
        restrictSwingToHtfPoi: focusMode === 'topdown' && tsPois.length > 0,
      }
    );
  }

  return { levels: combinedLevels, storyline, turtleSoups };
}

