import { Candle } from '../../data/types';
import { calcATR } from '../calculations';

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
  endTime: number; // Mitigation/break time if mitigated, otherwise last candle time
  mitigated: boolean;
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
  showMitigated?: boolean;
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
 * Computes all 7 MSNR Key Levels from Alchemist ISC 1.0 (pp. 3–4) on the active timeframe:
 *   1. Resistance (R) — A-shape body turn peak
 *   2. Support (S) — V-shape body turn trough
 *   3. RBS — Resistance Become Support (role reversal after close above R)
 *   4. SBR — Support Become Resistance (role reversal after close below S)
 *   5. OCL — Open Candle Level (boundary between two consecutive momentum candles)
 *   6. QM — Quasimodo (left-shoulder body level after Head sweep + structural break)
 *   7. Strong OB — Engulfing Order Block preceded by a liquidity sweep
 *
 * Strictly causal: each level includes `confirmIdx` representing the exact bar
 * index when it becomes known without lookahead.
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
  const showMitigated = Boolean(options.showMitigated);

  const lastTime = candles[n - 1].time;
  const atrArr = calcATR(candles, Math.min(14, Math.max(2, n - 2)));

  let avgRange = 0;
  const rStart = Math.max(0, n - 60);
  for (let i = rStart; i < n; i++) avgRange += candleRange(candles[i]);
  avgRange = Math.max(avgRange / Math.max(1, n - rStart), 1e-9);

  const getAtr = (idx: number): number => {
    const v = atrArr[idx];
    return v != null && Number.isFinite(v) && v > 0 ? v : avgRange;
  };

  interface BodyPivot {
    idx: number;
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
        // Left side allows >= to win, right side requires strict > to prevent duplicate ties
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
        // Line-chart A-shape peak uses the body junction (close/open peak), NOT the wick high
        const linePeak = currBull && nextBear ? Math.max(curr.close, next.open) : bodyTop(curr);
        pivots.push({
          idx: i,
          time: curr.time,
          confirmIdx,
          confirmTime,
          price: linePeak,
          invalidationPrice: curr.high,
          isHigh: true,
        });
      }
      if (isVTurn) {
        // Line-chart V-shape trough uses the body junction (close/open trough), NOT the wick low
        const lineTrough = currBear && nextBull ? Math.min(curr.close, next.open) : bodyBot(curr);
        pivots.push({
          idx: i,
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

  // Process R/S and Flip (RBS/SBR) levels
  for (const p of pivots) {
    let touches = 0;
    let mitigated = false;
    let mitigatedIdx: number | undefined;
    let endTime = lastTime;

    for (let j = p.confirmIdx + 1; j < n; j++) {
      const c = candles[j];
      if (p.isHigh) {
        if (c.close > p.invalidationPrice) {
          mitigated = true;
          mitigatedIdx = j;
          endTime = c.time;
          break;
        }
        if (c.high >= p.price && c.close <= p.invalidationPrice) {
          touches++;
        }
      } else {
        if (c.close < p.invalidationPrice) {
          mitigated = true;
          mitigatedIdx = j;
          endTime = c.time;
          break;
        }
        if (c.low <= p.price && c.close >= p.invalidationPrice) {
          touches++;
        }
      }
    }

    if (showSR && (!mitigated || showMitigated)) {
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
        endTime,
        mitigated,
        mitigatedIdx,
        touches,
        label: p.isHigh ? 'R' : 'S',
      });
    }

    // ------------------------------------------------------------------------
    // 2. Role-Reversal Flip Levels (RBS & SBR)
    // ------------------------------------------------------------------------
    if (showFlip && mitigated && mitigatedIdx != null) {
      const breakIdx = mitigatedIdx;
      const breakBar = candles[breakIdx];
      const flipAtr = getAtr(breakIdx);
      let flipTouches = 0;
      let flipMitigated = false;
      let flipMitIdx: number | undefined;
      let flipEndTime = lastTime;

      const flipInv = p.isHigh
        ? Math.min(p.price - flipAtr * 0.25, breakBar.low)
        : Math.max(p.price + flipAtr * 0.25, breakBar.high);

      for (let j = breakIdx + 1; j < n; j++) {
        const c = candles[j];
        if (p.isHigh) {
          // RBS (bullish support) invalidated if a bar closes cleanly below p.price - buffer
          if (c.close < p.price - flipAtr * 0.15) {
            flipMitigated = true;
            flipMitIdx = j;
            flipEndTime = c.time;
            break;
          }
          if (c.low <= p.price && c.close >= p.price - flipAtr * 0.15) {
            flipTouches++;
          }
        } else {
          // SBR (bearish resistance) invalidated if a bar closes cleanly above p.price + buffer
          if (c.close > p.price + flipAtr * 0.15) {
            flipMitigated = true;
            flipMitIdx = j;
            flipEndTime = c.time;
            break;
          }
          if (c.high >= p.price && c.close <= p.price + flipAtr * 0.15) {
            flipTouches++;
          }
        }
      }

      if (!flipMitigated || showMitigated) {
        allLevels.push({
          id: `${p.isHigh ? 'RBS' : 'SBR'}_${p.idx}_${breakIdx}`,
          kind: p.isHigh ? 'RBS' : 'SBR',
          side: p.isHigh ? 'bull' : 'bear',
          price: p.price,
          zoneTop: p.price,
          zoneBottom: p.price,
          invalidationPrice: flipInv,
          originIdx: p.idx,
          originTime: p.time,
          confirmIdx: breakIdx,
          confirmTime: breakBar.time,
          endTime: flipEndTime,
          mitigated: flipMitigated,
          mitigatedIdx: flipMitIdx,
          touches: flipTouches,
          label: p.isHigh ? 'RBS' : 'SBR',
        });
      }
    }
  }

  // --------------------------------------------------------------------------
  // 3. Open Candle Level (OCL_BULL & OCL_BEAR) — Book p. 4
  //    Boundary between two consecutive solid momentum candles in same direction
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
        let touches = 0;
        let mitigated = false;
        let mitigatedIdx: number | undefined;
        let endTime = lastTime;

        for (let j = i + 1; j < n; j++) {
          const c = candles[j];
          if (c.close < a.open) {
            mitigated = true;
            mitigatedIdx = j;
            endTime = c.time;
            break;
          }
          if (c.low <= levelPrice && c.close >= a.open) {
            touches++;
          }
        }

        if (!mitigated || showMitigated) {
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
            endTime,
            mitigated,
            mitigatedIdx,
            touches,
            label: 'OCL',
          });
        }
      } else if (isBearOcl) {
        const levelPrice = b.open;
        const zTop = Math.max(a.close, b.open);
        const zBot = Math.min(a.close, b.open);
        let touches = 0;
        let mitigated = false;
        let mitigatedIdx: number | undefined;
        let endTime = lastTime;

        for (let j = i + 1; j < n; j++) {
          const c = candles[j];
          if (c.close > a.open) {
            mitigated = true;
            mitigatedIdx = j;
            endTime = c.time;
            break;
          }
          if (c.high >= levelPrice && c.close <= a.open) {
            touches++;
          }
        }

        if (!mitigated || showMitigated) {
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
            endTime,
            mitigated,
            mitigatedIdx,
            touches,
            label: 'OCL',
          });
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // 4. Quasimodo (QM_BEAR & QM_BULL) — Book p. 4
  //    Bearish: H1 (left shoulder) -> L1 -> H2 (head > H1) -> close below L1
  //    Bullish: L1 (left shoulder) -> H1 -> L2 (head < L1) -> close above H1
  // --------------------------------------------------------------------------
  if (showQm && pivots.length >= 3) {
    const highPivots = pivots.filter((p) => p.isHigh);
    const lowPivots = pivots.filter((p) => !p.isHigh);

    // Bearish QM
    for (let h = 1; h < highPivots.length; h++) {
      const h2 = highPivots[h];
      const h1 = highPivots[h - 1];
      if (h2.invalidationPrice <= h1.invalidationPrice) continue;

      // Find mid low L1 strictly between H1 and H2 (lowest low between them)
      const betweenLows = lowPivots.filter((lp) => lp.idx > h1.idx && lp.idx < h2.idx);
      if (betweenLows.length === 0) continue;
      const l1 = betweenLows.reduce((minP, cur) =>
        cur.invalidationPrice < minP.invalidationPrice ? cur : minP
      );

      // Scan after H2 for break below L1.invalidationPrice before closing above H2.invalidationPrice
      let breakIdx = -1;
      for (let j = h2.idx + 1; j < n; j++) {
        if (candles[j].close > h2.invalidationPrice) break;
        if (candles[j].close < l1.invalidationPrice) {
          breakIdx = j;
          break;
        }
      }
      if (breakIdx < 0) continue;

      const confirmIdx = Math.max(breakIdx, h2.confirmIdx);
      let touches = 0;
      let mitigated = false;
      let mitigatedIdx: number | undefined;
      let endTime = lastTime;

      for (let j = confirmIdx + 1; j < n; j++) {
        const c = candles[j];
        if (c.close > h2.invalidationPrice) {
          mitigated = true;
          mitigatedIdx = j;
          endTime = c.time;
          break;
        }
        if (c.high >= h1.price && c.close <= h2.invalidationPrice) {
          touches++;
        }
      }

      if (!mitigated || showMitigated) {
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
          endTime,
          mitigated,
          mitigatedIdx,
          touches,
          label: 'QM',
        });
      }
    }

    // Bullish QM
    for (let l = 1; l < lowPivots.length; l++) {
      const l2 = lowPivots[l];
      const l1 = lowPivots[l - 1];
      if (l2.invalidationPrice >= l1.invalidationPrice) continue;

      const betweenHighs = highPivots.filter((hp) => hp.idx > l1.idx && hp.idx < l2.idx);
      if (betweenHighs.length === 0) continue;
      const h1 = betweenHighs.reduce((maxP, cur) =>
        cur.invalidationPrice > maxP.invalidationPrice ? cur : maxP
      );

      let breakIdx = -1;
      for (let j = l2.idx + 1; j < n; j++) {
        if (candles[j].close < l2.invalidationPrice) break;
        if (candles[j].close > h1.invalidationPrice) {
          breakIdx = j;
          break;
        }
      }
      if (breakIdx < 0) continue;

      const confirmIdx = Math.max(breakIdx, l2.confirmIdx);
      let touches = 0;
      let mitigated = false;
      let mitigatedIdx: number | undefined;
      let endTime = lastTime;

      for (let j = confirmIdx + 1; j < n; j++) {
        const c = candles[j];
        if (c.close < l2.invalidationPrice) {
          mitigated = true;
          mitigatedIdx = j;
          endTime = c.time;
          break;
        }
        if (c.low <= l1.price && c.close >= l2.invalidationPrice) {
          touches++;
        }
      }

      if (!mitigated || showMitigated) {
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
          endTime,
          mitigated,
          mitigatedIdx,
          touches,
          label: 'QM',
        });
      }
    }
  }

  // --------------------------------------------------------------------------
  // 5. Engulfing × Strong OB (OB_BULL & OB_BEAR) — Book p. 4 bottom row
  //    MUST first sweep liquidity of prior 1–3 bars, then engulf with displacement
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
        // Check 1-candle (k+1) or 2-candle (k+2) bullish engulfing without breaking ob.low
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
          let touches = 0;
          let mitigated = false;
          let mitigatedIdx: number | undefined;
          let endTime = lastTime;

          for (let j = confirmIdx + 1; j < n; j++) {
            const c = candles[j];
            if (c.close < ob.low) {
              mitigated = true;
              mitigatedIdx = j;
              endTime = c.time;
              break;
            }
            if (c.low <= obTop && c.close >= ob.low) {
              touches++;
            }
          }

          if (!mitigated || showMitigated) {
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
              endTime,
              mitigated,
              mitigatedIdx,
              touches,
              label: 'Strong OB',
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
          let touches = 0;
          let mitigated = false;
          let mitigatedIdx: number | undefined;
          let endTime = lastTime;

          for (let j = confirmIdx + 1; j < n; j++) {
            const c = candles[j];
            if (c.close > ob.high) {
              mitigated = true;
              mitigatedIdx = j;
              endTime = c.time;
              break;
            }
            if (c.high >= obBot && c.close <= ob.high) {
              touches++;
            }
          }

          if (!mitigated || showMitigated) {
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
              endTime,
              mitigated,
              mitigatedIdx,
              touches,
              label: 'Strong OB',
            });
          }
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // 6. Prioritization & Same-Side Deduplication
  // --------------------------------------------------------------------------
  allLevels.sort((a, b) => {
    // Active levels before mitigated
    if (a.mitigated !== b.mitigated) return a.mitigated ? 1 : -1;
    // Higher conviction kind first (QM > OB > RBS/SBR > OCL > R/S)
    const pDiff = PRIORITY_BY_KIND[b.kind] - PRIORITY_BY_KIND[a.kind];
    if (pDiff !== 0) return pDiff;
    // Most recently confirmed first
    return b.confirmIdx - a.confirmIdx;
  });

  const deduped: MsnrKeyLevel[] = [];
  for (const lv of allLevels) {
    const minSep = Math.max(avgRange * 0.35, Math.abs(lv.price) * 0.0002);
    const tooClose = deduped.some(
      (d) => d.side === lv.side && d.mitigated === lv.mitigated && Math.abs(d.price - lv.price) < minSep
    );
    if (!tooClose) deduped.push(lv);
    if (deduped.length >= maxLevels) break;
  }

  // Return chronologically by confirmation for clean deterministic rendering
  return deduped.sort((a, b) => a.confirmIdx - b.confirmIdx);
}
