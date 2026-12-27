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
  label: string; // 'R', 'S', 'RBS', 'SBR', 'OCL', 'GAP', 'QM', 'Strong OB'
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
 * Authentic Malaysian SNR top-down higher timeframes for any active execution chart.
 * Returns strictly higher timeframes in ascending order.
 */
export function getAutoMsnrHigherTimeframes(tf: Timeframe): Timeframe[] {
  switch (tf) {
    case '1m':
    case '3m':
      return ['15m', '1H', '4H'];
    case '5m':
      return ['1H', '4H', '1D'];
    case '15m':
      return ['1H', '4H', '1D'];
    case '30m':
      return ['4H', '1D'];
    case '1H':
      return ['4H', '1D', '1W'];
    case '4H':
      return ['1D', '1W'];
    case '1D':
      return ['1W', '1M'];
    case '1W':
      return ['1M'];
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

export interface MultiTimeframeMsnrInput {
  symbol: SymbolId;
  activeTimeframe: Timeframe;
  activeCandles: Candle[];
  htfCandlesByTf: Partial<Record<Timeframe, Candle[]>>;
  higherTimeframes: Timeframe[];
  includeActiveTf?: boolean;
  options: MsnrKeyLevelsOptions;
  htfMaxLevelsPerTf?: number;
}

/**
 * Projects exact-cent MSNR Key Levels across the active timeframe + any selected higher timeframes,
 * annotates multi-timeframe confluence (without altering any level's exact f64 price!), and builds
 * the top-down Malaysian SNR Storyline summary.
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
  } = input;

  if (activeCandles.length < 6) {
    return { levels: [], storyline: [] };
  }

  const activeRank = TF_ORDER_RANK[activeTimeframe] ?? 0;
  const uniqueHigherTfs = Array.from(new Set(higherTimeframes))
    .filter((tf) => (TF_ORDER_RANK[tf] ?? 0) > activeRank)
    .sort((a, b) => (TF_ORDER_RANK[b] ?? 0) - (TF_ORDER_RANK[a] ?? 0)); // Highest TF first

  const combinedLevels: MsnrKeyLevel[] = [];
  const storyline: MsnrStorylineRow[] = [];

  // 1. Higher timeframes (exact-cent synced with active LTF candles)
  for (const htf of uniqueHigherTfs) {
    const rawHtf = htfCandlesByTf[htf];
    if (!rawHtf || rawHtf.length < 6) continue;
    const syncedHtf = syncHtfCandlesWithLtf(rawHtf, activeCandles, htf, symbol);
    if (syncedHtf.length < 6) continue;

    const htfLevels = calcMsnrKeyLevels(syncedHtf, {
      ...options,
      maxLevels: Math.min(options.maxLevels ?? 18, htfMaxLevelsPerTf),
    });
    for (const lv of htfLevels) {
      combinedLevels.push({
        ...lv,
        id: `${htf}:${lv.id}`,
        timeframe: htf,
      });
    }
    storyline.push(computeMsnrStoryline(syncedHtf, htf, options));
  }

  // 2. Active chart timeframe
  if (includeActiveTf) {
    const activeLevels = calcMsnrKeyLevels(activeCandles, options);
    for (const lv of activeLevels) {
      combinedLevels.push({
        ...lv,
        id: `${activeTimeframe}:${lv.id}`,
        timeframe: activeTimeframe,
      });
    }
    storyline.push(computeMsnrStoryline(activeCandles, activeTimeframe, options));
  }

  // 3. Multi-Timeframe Confluence annotation (NEVER modifies lv.price — exact cent preserved!)
  const ltfAtrArr = calcATR(activeCandles, Math.min(14, Math.max(2, activeCandles.length - 2)));
  const lastAtr = ltfAtrArr[ltfAtrArr.length - 1];
  const lastPrice = activeCandles[activeCandles.length - 1].close;
  const confluenceTol = Math.max(
    lastAtr != null && Number.isFinite(lastAtr) && lastAtr > 0 ? lastAtr * 0.25 : 0,
    Math.abs(lastPrice) * 0.00035
  );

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

  return { levels: combinedLevels, storyline };
}
