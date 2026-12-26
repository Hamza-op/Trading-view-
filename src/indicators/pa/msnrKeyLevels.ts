import { Candle } from '../../data/types';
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
  | 'OB_BEAR';

export interface MsnrKeyLevel {
  id: string;
  kind: MsnrKeyLevelKind;
  side: 'bull' | 'bear';
  price: number; // Exact MSNR body / open-close horizontal line price
  zoneTop: number; // Subtle zone band top (equals price for pure line levels)
  zoneBottom: number; // Subtle zone band bottom (equals price for pure line levels)
  invalidationPrice: number; // Wick extreme beyond which level is broken/invalidated
  originIdx: number;
  originTime: number;
  confirmIdx: number; // Causal bar index when level becomes known (zero lookahead)
  confirmTime: number;
  endTime: number; // Invalidated/used time if no longer fresh, otherwise last candle time
  used: boolean; // True if any COMPLETED bar after confirmIdx already tapped/used the level
  firstTapIdx?: number; // First bar index after confirmIdx that tapped the level (incl. live bar n-1)
  invalidated: boolean; // True if broken/violated per PDF rules
  invalidatedIdx?: number;
  mitigated: boolean; // Convenience alias: used || invalidated
  mitigatedIdx?: number;
  touches: number;
  label: string; // 'R', 'S', 'RBS', 'SBR', 'OCL', 'QM', 'Strong OB'
}

export interface MsnrKeyLevelsOptions {
  swingLength?: number;
  maxLevels?: number;
  showSR?: boolean;
  showFlip?: boolean;
  showOcl?: boolean;
  showQm?: boolean;
  showStrongOb?: boolean;
  /** Default true: only return fresh, valid, unused levels per Alchemist ISC 1.0 PDF rules. */
  onlyValid?: boolean;
  /** Internal flag used by Alchemist Entries to evaluate historical causal validity at bar `i`. */
  includeHistorical?: boolean;
}

const PRIORITY_BY_KIND: Record<MsnrKeyLevelKind, number> = {
  QM_BULL: 5,
  QM_BEAR: 5,
  OB_BULL: 4,
  OB_BEAR: 4,
  RBS: 3,
  SBR: 3,
  OCL_BULL: 2,
  OCL_BEAR: 2,
  R: 1,
  S: 1,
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
 * Computes all 7 MSNR Key Levels from Alchemist ISC 1.0 (pp. 3–4, 17–24, 29–33, 40–45):
 *   1. Resistance (R) — A-shape body turn peak
 *   2. Support (S) — V-shape body turn trough
 *   3. RBS — Resistance Become Support (role reversal after close above R)
 *   4. SBR — Support Become Resistance (role reversal after close below S)
 *   5. OCL — Open Candle Level (boundary between two consecutive momentum candles)
 *   6. QM — Quasimodo (left-shoulder body level after Head sweep + structural break)
 *   7. Strong OB — Engulfing Order Block preceded by a liquidity sweep
 *
 * Strictly causal and **valid/unused-only** by default:
 *   - Any level already tapped by a completed bar (`confirmIdx < j < n - 1`) is marked `used` and excluded.
 *   - Any level broken/violated (wick sweep or close through invalidation) is marked `invalidated` and excluded.
 *   - If the live/latest candle (`n - 1`) is actively tapping an intact level right now, it stays visible.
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
  const showQm = options.showQm !== false;
  const showStrongOb = options.showStrongOb !== false;
  const includeHistorical = Boolean(options.includeHistorical);
  const onlyValid = includeHistorical ? false : options.onlyValid !== false;

  const wasmLevels = wasmCalcMsnrKeyLevels(candles, {
    swingLength: swingLen,
    maxLevels,
    showSR,
    showFlip,
    showOcl,
    showQm,
    showStrongOb,
    onlyValid,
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
    };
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
  // 1. Body-Turn Structural Pivots (Resistance R & Support S)
  // --------------------------------------------------------------------------
  if (n >= swingLen * 2 + 2) {
    for (let i = swingLen; i < n - swingLen; i++) {
      const curr = candles[i];
      const prev = candles[i - 1];
      const next = candles[i + 1];

      let isLocalHigh = true;
      let isLocalLow = true;
      for (let k = i - swingLen; k <= i + swingLen; k++) {
        if (k === i) continue;
        if (k < i ? candles[k].high > curr.high : candles[k].high >= curr.high) {
          isLocalHigh = false;
        }
        if (k < i ? candles[k].low < curr.low : candles[k].low <= curr.low) {
          isLocalLow = false;
        }
      }

      const prevBull = prev.close >= prev.open;
      const prevBear = prev.close <= prev.open;
      const currBull = curr.close >= curr.open;
      const currBear = curr.close <= curr.open;
      const nextBear = next.close < next.open;
      const nextBull = next.close > next.open;

      const isATurn = isLocalHigh && ((currBull && nextBear) || (prevBull && currBear));
      const isVTurn = isLocalLow && ((currBear && nextBull) || (prevBear && currBull));

      const confirmIdx = i + swingLen;
      const confirmTime = candles[confirmIdx].time;

      if (isATurn) {
        const linePeak = currBull && nextBear ? Math.max(curr.close, next.open) : bodyTop(curr);
        pivots.push({
          idx: i,
          turnEndIdx: currBull && nextBear ? i + 1 : i,
          time: curr.time,
          confirmIdx,
          confirmTime,
          price: linePeak,
          invalidationPrice: curr.high,
          isHigh: true,
        });
      }
      if (isVTurn) {
        const lineTrough = currBear && nextBull ? Math.min(curr.close, next.open) : bodyBot(curr);
        pivots.push({
          idx: i,
          turnEndIdx: currBear && nextBull ? i + 1 : i,
          time: curr.time,
          confirmIdx,
          confirmTime,
          price: lineTrough,
          invalidationPrice: curr.low,
          isHigh: false,
        });
      }
    }
  }

  const allLevels: MsnrKeyLevel[] = [];

  for (const p of pivots) {
    // Check exact bar where pivot is broken by close (for RBS/SBR role reversal)
    let closeBreakIdx: number | undefined;
    for (let j = p.turnEndIdx + 1; j < n; j++) {
      const c = candles[j];
      if (p.isHigh ? c.close > p.invalidationPrice : c.close < p.invalidationPrice) {
        closeBreakIdx = j;
        break;
      }
    }

    const life = evaluateLifecycle({
      startIdx: p.turnEndIdx,
      price: p.price,
      side: p.isHigh ? 'bear' : 'bull',
      invalidationPrice: p.invalidationPrice,
      wickInvalidates: true, // Peak/trough wick sweep consumes liquidity -> no longer untouched R/S
      tapPrice: p.price,
      requireLatestOnCorrectSide: !includeHistorical,
    });

    if (showSR && (!onlyValid || (!life.used && !life.invalidated))) {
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

    // ------------------------------------------------------------------------
    // 2. Role-Reversal Flip Levels (RBS & SBR)
    // ------------------------------------------------------------------------
    if (showFlip && closeBreakIdx != null) {
      const breakBar = candles[closeBreakIdx];
      const flipAtr = getAtr(closeBreakIdx);
      const flipInv = p.isHigh
        ? Math.min(p.price - flipAtr * 0.25, breakBar.low)
        : Math.max(p.price + flipAtr * 0.25, breakBar.high);
      const closeInv = p.isHigh ? p.price - flipAtr * 0.1 : p.price + flipAtr * 0.1;

      const flipLife = evaluateLifecycle({
        startIdx: closeBreakIdx,
        price: p.price,
        side: p.isHigh ? 'bull' : 'bear',
        invalidationPrice: flipInv,
        closeInvalidation: closeInv,
        wickInvalidates: false,
        tapPrice: p.price,
        requireLatestOnCorrectSide: !includeHistorical,
      });

      if (!onlyValid || (!flipLife.used && !flipLife.invalidated)) {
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
  // 3. Open Candle Level (OCL_BULL & OCL_BEAR) — Book p. 4
  // --------------------------------------------------------------------------
  if (showOcl) {
    for (let i = 2; i < n; i++) {
      const a = candles[i - 1];
      const b = candles[i];
      const atrVal = getAtr(i);
      const aRange = candleRange(a);
      const bRange = candleRange(b);
      if (aRange <= 0 || bRange <= 0) continue;

      const aBody = bodySize(a);
      const bBody = bodySize(b);
      const aRatio = aBody / aRange;
      const bRatio = bBody / bRange;

      const isBullOcl =
        a.close > a.open &&
        b.close > b.open &&
        aRatio >= 0.42 &&
        bRatio >= 0.42 &&
        b.close - a.open >= 1.1 * atrVal &&
        b.close > a.close &&
        b.high > a.high &&
        bBody >= 0.45 * atrVal;

      const isBearOcl =
        a.close < a.open &&
        b.close < b.open &&
        aRatio >= 0.42 &&
        bRatio >= 0.42 &&
        a.open - b.close >= 1.1 * atrVal &&
        b.close < a.close &&
        b.low < a.low &&
        bBody >= 0.45 * atrVal;

      if (isBullOcl) {
        const levelPrice = b.open;
        const zTop = Math.max(a.close, b.open);
        const zBot = Math.min(a.close, b.open);
        const life = evaluateLifecycle({
          startIdx: i,
          price: levelPrice,
          side: 'bull',
          invalidationPrice: a.low,
          closeInvalidation: a.open,
          wickInvalidates: true,
          tapPrice: levelPrice,
          requireLatestOnCorrectSide: !includeHistorical,
        });

        if (!onlyValid || (!life.used && !life.invalidated)) {
          allLevels.push({
            id: `OCL_BULL_${i}`,
            kind: 'OCL_BULL',
            side: 'bull',
            price: levelPrice,
            zoneTop: zTop,
            zoneBottom: zBot,
            invalidationPrice: a.low,
            originIdx: i,
            originTime: b.time,
            confirmIdx: i,
            confirmTime: b.time,
            label: 'OCL',
            ...life,
          });
        }
      } else if (isBearOcl) {
        const levelPrice = b.open;
        const zTop = Math.max(a.close, b.open);
        const zBot = Math.min(a.close, b.open);
        const life = evaluateLifecycle({
          startIdx: i,
          price: levelPrice,
          side: 'bear',
          invalidationPrice: a.high,
          closeInvalidation: a.open,
          wickInvalidates: true,
          tapPrice: levelPrice,
          requireLatestOnCorrectSide: !includeHistorical,
        });

        if (!onlyValid || (!life.used && !life.invalidated)) {
          allLevels.push({
            id: `OCL_BEAR_${i}`,
            kind: 'OCL_BEAR',
            side: 'bear',
            price: levelPrice,
            zoneTop: zTop,
            zoneBottom: zBot,
            invalidationPrice: a.high,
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

  // --------------------------------------------------------------------------
  // 4. Quasimodo (QM_BEAR & QM_BULL) — Book p. 4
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

      if (!onlyValid || (!life.used && !life.invalidated)) {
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

      if (!onlyValid || (!life.used && !life.invalidated)) {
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
  // 5. Engulfing × Strong OB (OB_BULL & OB_BEAR) — Book p. 4 bottom row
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

          if (!onlyValid || (!life.used && !life.invalidated)) {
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

          if (!onlyValid || (!life.used && !life.invalidated)) {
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
  // 6. Prioritization & Same-Side Deduplication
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

  allLevels.sort((a, b) => {
    const aValid = !a.used && !a.invalidated;
    const bValid = !b.used && !b.invalidated;
    if (aValid !== bValid) return aValid ? -1 : 1;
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
