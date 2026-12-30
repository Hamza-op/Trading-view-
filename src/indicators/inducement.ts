import { Candle } from '../data/types';
import { calcATR } from './calculations';
import { wasmCalcInducementStructure } from '../engine/rustDataEngine';

export type InducementMode = 'mechanical' | 'swing';
export type StructureBreakMode = 'close' | 'wick';
export type TrendDirection = 'bullish' | 'bearish';

export interface InducementOptions {
  /** Detection mode: 'mechanical' (valid candle pullback, zero lag) or 'swing' (causal pivot pullback) */
  mode?: InducementMode;
  /** Causal swing lookback used to seed initial structure and for 'swing' mode internal pivots (default: 4) */
  swingLength?: number;
  /** Minimum pullback depth in ATR multiples to filter micro-tick noise (default: 0.15; 0 = raw 1-tick mechanical) */
  minPullbackAtr?: number;
  /** Confirmation rule for BOS/CHoCH: 'close' (standard SMC; wick = Sweep) or 'wick' (default: 'close') */
  bosBreakMode?: StructureBreakMode;
  /** Maximum number of recent historical swept IDMs / BOS / CHoCH / sweeps to return (default: 4) */
  maxHistory?: number;
}

export interface InducementPoint {
  id: string;
  /** 'bullish' = sell-side inducement low in an uptrend (waiting to be swept down); 'bearish' = buy-side inducement high in a downtrend */
  direction: TrendDirection;
  price: number;
  originIndex: number;
  originTime: number;
  /** When the pullback completed and became an active inducement */
  confirmedIndex: number;
  confirmedTime: number;
  status: 'active' | 'swept';
  sweptIndex?: number;
  sweptTime?: number;
  sweptPrice?: number;
}

export interface StructureEvent {
  id: string;
  kind: 'BOS' | 'CHoCH' | 'SWEEP';
  direction: TrendDirection;
  price: number;
  fromIndex: number;
  fromTime: number;
  toIndex: number;
  toTime: number;
}

export interface StructuralLevel {
  price: number;
  index: number;
  time: number;
}

export interface InducementResult {
  trend: TrendDirection | null;
  /** Currently active (unswept) Inducement level, if one exists on the live leg */
  activeIdm: InducementPoint | null;
  /** Whether the current leg's IDM has already been swept (confirming the leg extreme as true structure) */
  idmSweptInLeg: boolean;
  /** Recent swept Inducement levels (capped to maxHistory, oldest -> newest) */
  sweptIdms: InducementPoint[];
  /** Recent confirmed BOS, CHoCH, and external Sweep events (capped to maxHistory * 2) */
  structureEvents: StructureEvent[];
  /** Current protected structural level (Strong Low in bullish / Strong High in bearish — break = CHoCH) */
  protectedLevel: StructuralLevel | null;
  /** Current confirmed target extreme (Weak High in bullish / Weak Low in bearish — only locked once IDM is swept) */
  confirmedTarget: StructuralLevel | null;
  /** Running provisional extreme before IDM sweep */
  provisionalExtreme: StructuralLevel | null;
}

interface PivotCandidate {
  price: number;
  index: number;
  time: number;
}

/**
 * Helper: finds the last valid mechanical pullback inside an impulse segment `[startIdx .. endIdx]`
 * strictly separated from `startIdx` so a major structural extreme is never misclassified as IDM.
 *
 * Mechanical SMC valid-pullback rule:
 * - Bullish impulse: track running highest candle and its `motherLow`; inside bars (`low >= motherLow`)
 *   are ignored. Once a candle trades strictly below `motherLow`, track the lowest pullback trough;
 *   when a later candle breaks above the running high, that trough is a valid pullback (IDM candidate).
 * - Bearish impulse: exact mirror using `motherHigh` and `high > motherHigh`.
 */
function findLastValidPullbackInLeg(
  candles: Candle[],
  startIdx: number,
  endIdx: number,
  direction: TrendDirection,
  atr: (number | null)[],
  minPullbackAtr: number
): PivotCandidate | null {
  if (startIdx < 0 || endIdx <= startIdx + 1 || endIdx >= candles.length) return null;

  let legExtreme = direction === 'bullish' ? candles[startIdx].high : candles[startIdx].low;
  let motherOpp = direction === 'bullish' ? candles[startIdx].low : candles[startIdx].high;
  let inPullback = false;
  let pbExtreme: PivotCandidate | null = null;
  let lastValid: PivotCandidate | null = null;
  const protectedPrice = direction === 'bullish' ? candles[startIdx].low : candles[startIdx].high;

  for (let i = startIdx + 1; i <= endIdx; i++) {
    const c = candles[i];
    const rawAtr = atr[i];
    const atrVal = rawAtr != null && Number.isFinite(rawAtr) && rawAtr > 0 ? rawAtr : 0;
    const minDepth = minPullbackAtr > 0 ? atrVal * minPullbackAtr : 0;

    if (direction === 'bullish') {
      if (lastValid && c.low < lastValid.price) {
        lastValid = null;
      }
      const brokeMother = c.low < motherOpp;
      const brokeLegHigh = c.high > legExtreme;

      if (brokeMother && brokeLegHigh) {
        if (c.close >= c.open) {
          // Bullish outside candle: dipped below motherLow first, then expanded to new high
          const candidateLow = inPullback && pbExtreme && pbExtreme.price < c.low ? pbExtreme : { price: c.low, index: i, time: c.time };
          if (
            candidateLow.index > startIdx &&
            candidateLow.price > protectedPrice &&
            legExtreme - candidateLow.price >= minDepth
          ) {
            lastValid = candidateLow;
          }
          legExtreme = c.high;
          motherOpp = c.low;
          inPullback = false;
          pbExtreme = null;
        } else {
          // Bearish outside candle: new high first, then pulled below motherLow
          if (inPullback && pbExtreme && pbExtreme.index > startIdx && pbExtreme.price > protectedPrice && legExtreme - pbExtreme.price >= minDepth) {
            lastValid = pbExtreme;
          }
          legExtreme = c.high;
          motherOpp = c.low;
          inPullback = false;
          pbExtreme = null;
        }
      } else if (brokeLegHigh) {
        if (inPullback && pbExtreme && pbExtreme.index > startIdx && pbExtreme.price > protectedPrice && legExtreme - pbExtreme.price >= minDepth) {
          lastValid = pbExtreme;
        }
        legExtreme = c.high;
        motherOpp = c.low;
        inPullback = false;
        pbExtreme = null;
      } else if (inPullback) {
        if (pbExtreme && c.low < pbExtreme.price) {
          pbExtreme = { price: c.low, index: i, time: c.time };
        }
      } else if (brokeMother) {
        inPullback = true;
        pbExtreme = { price: c.low, index: i, time: c.time };
      }
    } else {
      if (lastValid && c.high > lastValid.price) {
        lastValid = null;
      }
      const brokeMother = c.high > motherOpp;
      const brokeLegLow = c.low < legExtreme;

      if (brokeMother && brokeLegLow) {
        if (c.close < c.open) {
          // Bearish outside candle: poked above motherHigh first, then dumped to new low
          const candidateHigh = inPullback && pbExtreme && pbExtreme.price > c.high ? pbExtreme : { price: c.high, index: i, time: c.time };
          if (
            candidateHigh.index > startIdx &&
            candidateHigh.price < protectedPrice &&
            candidateHigh.price - legExtreme >= minDepth
          ) {
            lastValid = candidateHigh;
          }
          legExtreme = c.low;
          motherOpp = c.high;
          inPullback = false;
          pbExtreme = null;
        } else {
          if (inPullback && pbExtreme && pbExtreme.index > startIdx && pbExtreme.price < protectedPrice && pbExtreme.price - legExtreme >= minDepth) {
            lastValid = pbExtreme;
          }
          legExtreme = c.low;
          motherOpp = c.high;
          inPullback = false;
          pbExtreme = null;
        }
      } else if (brokeLegLow) {
        if (inPullback && pbExtreme && pbExtreme.index > startIdx && pbExtreme.price < protectedPrice && pbExtreme.price - legExtreme >= minDepth) {
          lastValid = pbExtreme;
        }
        legExtreme = c.low;
        motherOpp = c.high;
        inPullback = false;
        pbExtreme = null;
      } else if (inPullback) {
        if (pbExtreme && c.high > pbExtreme.price) {
          pbExtreme = { price: c.high, index: i, time: c.time };
        }
      } else if (brokeMother) {
        inPullback = true;
        pbExtreme = { price: c.high, index: i, time: c.time };
      }
    }
  }

  return lastValid;
}

/**
 * Finds the exact bar index with the lowest low (for bullish protected Strong Low)
 * or highest high (for bearish protected Strong High) within `[fromIdx .. toIdx]`.
 */
function findExtremeInWindow(
  candles: Candle[],
  fromIdx: number,
  toIdx: number,
  kind: 'high' | 'low'
): StructuralLevel {
  const start = Math.max(0, Math.min(fromIdx, candles.length - 1));
  const end = Math.max(start, Math.min(toIdx, candles.length - 1));
  let bestIdx = start;
  let bestPrice = kind === 'high' ? candles[start].high : candles[start].low;
  for (let i = start + 1; i <= end; i++) {
    const val = kind === 'high' ? candles[i].high : candles[i].low;
    if (kind === 'high' ? val >= bestPrice : val <= bestPrice) {
      bestPrice = val;
      bestIdx = i;
    }
  }
  return { price: bestPrice, index: bestIdx, time: candles[bestIdx].time };
}

/**
 * Checks whether bar `pIdx` is a causal pivot high/low confirmed at bar `curIdx` (`pIdx = curIdx - len`).
 * Uses ONLY `candles[0..curIdx]` (100% zero-lookahead).
 */
function isCausalPivot(candles: Candle[], pIdx: number, len: number, kind: 'high' | 'low'): boolean {
  if (pIdx - len < 0 || pIdx + len >= candles.length) return false;
  const center = kind === 'high' ? candles[pIdx].high : candles[pIdx].low;
  for (let k = pIdx - len; k <= pIdx + len; k++) {
    if (k === pIdx) continue;
    const val = kind === 'high' ? candles[k].high : candles[k].low;
    if (kind === 'high' ? val > center : val < center) return false;
    // Tie-breaking: prefer the later bar so duplicate equal highs/lows only fire once
    if (k < pIdx && val === center) return false;
  }
  return true;
}

/**
 * Canonical Zero-Lookahead SMC Inducement (IDM) + Structure Engine.
 *
 * Key mechanical SMC invariants enforced strictly bar-by-bar (causal, Bar Replay safe):
 * 1. Inside bars NEVER form a valid pullback or Inducement.
 * 2. A valid pullback requires trading beyond the mother candle's opposite extreme (`low < motherLow`
 *    in an uptrend, `high > motherHigh` in a downtrend) and then resuming beyond the running extreme.
 * 3. As an impulse makes new highs/lows without sweeping IDM, IDM shifts forward to the most recent
 *    valid pullback (closest internal liquidity trap to current price).
 * 4. A running High (in uptrend) or Low (in downtrend) is provisional until its IDM is swept;
 *    sweeping IDM locks it in as the Confirmed Structural Target (`Weak High` / `Weak Low`).
 * 5. A true `BOS` requires IDM to have been swept first AND a break (close by default) beyond the
 *    confirmed target. A wick-only pierce without close prints a Liquidity Sweep (`SWEEP`) instead.
 * 6. Breaking the protected structural level (`Strong Low` in uptrend / `Strong High` in downtrend)
 *    prints a `CHoCH` immediately (no prior IDM required) and flips the structural bias.
 */
export function calcInducementStructure(
  candles: Candle[],
  opts: InducementOptions = {}
): InducementResult {
  const mode: InducementMode = opts.mode === 'swing' ? 'swing' : 'mechanical';
  const swingLength = Math.max(2, Math.min(12, Math.round(opts.swingLength ?? 4)));
  const minPullbackAtr = Math.max(0, Math.min(1.5, Number(opts.minPullbackAtr ?? 0.15)));
  const bosBreakMode: StructureBreakMode = opts.bosBreakMode === 'wick' ? 'wick' : 'close';
  const maxHistory = Math.max(1, Math.min(12, Math.round(opts.maxHistory ?? 4)));

  if (candles.length < swingLength * 2 + 2) {
    return {
      trend: null,
      activeIdm: null,
      idmSweptInLeg: false,
      sweptIdms: [],
      structureEvents: [],
      protectedLevel: null,
      confirmedTarget: null,
      provisionalExtreme: null,
    };
  }

  const wasmRes = wasmCalcInducementStructure(candles, {
    mode,
    swingLength,
    minPullbackAtr,
    bosBreakMode,
    maxHistory,
  });
  if (wasmRes) return wasmRes;

  const atr = calcATR(candles, 14);
  const internalSwingLen = Math.max(1, Math.min(4, Math.floor(swingLength / 2) || 1));

  // Bootstrap causal pivots until first structural break seeds the trend
  let seedPivotHigh: StructuralLevel | null = null;
  let seedPivotLow: StructuralLevel | null = null;

  let trend: TrendDirection | null = null;
  let protectedLevel: StructuralLevel | null = null;
  let confirmedTarget: StructuralLevel | null = null;
  let legExtreme: StructuralLevel | null = null;
  let motherOpp = 0;
  let inPullback = false;
  let pbExtreme: PivotCandidate | null = null;
  let activeIdm: InducementPoint | null = null;
  let idmSweptInLeg = false;
  let retracementExtreme: StructuralLevel | null = null;

  const sweptIdms: InducementPoint[] = [];
  const structureEvents: StructureEvent[] = [];
  let seq = 0;

  const initNewLeg = (
    dir: TrendDirection,
    newProtected: StructuralLevel,
    breakIdx: number
  ) => {
    trend = dir;
    protectedLevel = newProtected;
    confirmedTarget = null;
    idmSweptInLeg = false;
    retracementExtreme = null;
    inPullback = false;
    pbExtreme = null;

    const c = candles[breakIdx];
    legExtreme = {
      price: dir === 'bullish' ? c.high : c.low,
      index: breakIdx,
      time: c.time,
    };
    motherOpp = dir === 'bullish' ? c.low : c.high;

    // Seed initial IDM if a valid internal pullback already formed inside the impulse leg from protectedLevel -> breakIdx
    const preBreakPb =
      mode === 'mechanical'
        ? findLastValidPullbackInLeg(
            candles,
            newProtected.index,
            breakIdx,
            dir,
            atr,
            minPullbackAtr
          )
        : null;
    if (preBreakPb) {
      activeIdm = {
        id: `idm_${++seq}`,
        direction: dir,
        price: preBreakPb.price,
        originIndex: preBreakPb.index,
        originTime: preBreakPb.time,
        confirmedIndex: breakIdx,
        confirmedTime: c.time,
        status: 'active',
      };
    } else {
      activeIdm = null;
    }
  };

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];

    // Phase 0: Seed initial trend from causal swing pivots (zero lookahead)
    if (trend === null) {
      const pIdx = i - swingLength;
      if (pIdx >= swingLength) {
        if (isCausalPivot(candles, pIdx, swingLength, 'high')) {
          seedPivotHigh = { price: candles[pIdx].high, index: pIdx, time: candles[pIdx].time };
        }
        if (isCausalPivot(candles, pIdx, swingLength, 'low')) {
          seedPivotLow = { price: candles[pIdx].low, index: pIdx, time: candles[pIdx].time };
        }
      }

      if (seedPivotHigh && seedPivotLow) {
        const bullBreak = bosBreakMode === 'close' ? c.close > seedPivotHigh.price : c.high > seedPivotHigh.price;
        const bearBreak = bosBreakMode === 'close' ? c.close < seedPivotLow.price : c.low < seedPivotLow.price;

        if (bullBreak && !bearBreak) {
          const strongLow = findExtremeInWindow(candles, seedPivotHigh.index, i, 'low');
          initNewLeg('bullish', strongLow, i);
        } else if (bearBreak && !bullBreak) {
          const strongHigh = findExtremeInWindow(candles, seedPivotLow.index, i, 'high');
          initNewLeg('bearish', strongHigh, i);
        }
      }
      continue;
    }

    if (!protectedLevel || !legExtreme) continue;
    const rawAtr = atr[i];
    const atrVal = rawAtr != null && Number.isFinite(rawAtr) && rawAtr > 0 ? rawAtr : 0;
    const minDepth = minPullbackAtr > 0 ? atrVal * minPullbackAtr : 0;

    if (trend === 'bullish') {
      // 1. Check Bearish CHoCH (breaking protected Strong Low flips bias immediately; no IDM required)
      const chochBroken =
        bosBreakMode === 'close' ? c.close < protectedLevel.price : c.low < protectedLevel.price;
      if (chochBroken) {
        // If an active IDM existed above the Strong Low, mark it swept on the way down
        if (activeIdm && c.low < activeIdm.price) {
          sweptIdms.push({
            ...activeIdm,
            status: 'swept',
            sweptIndex: i,
            sweptTime: c.time,
            sweptPrice: c.low,
          });
          activeIdm = null;
        }
        structureEvents.push({
          id: `st_${++seq}`,
          kind: 'CHoCH',
          direction: 'bearish',
          price: protectedLevel.price,
          fromIndex: protectedLevel.index,
          fromTime: protectedLevel.time,
          toIndex: i,
          toTime: c.time,
        });
        const newStrongHigh = findExtremeInWindow(candles, protectedLevel.index, i, 'high');
        initNewLeg('bearish', newStrongHigh, i);
        continue;
      }

      // External sweep of Strong Low (wick below protectedLevel, closed back above)
      if (bosBreakMode === 'close' && c.low < protectedLevel.price && c.close >= protectedLevel.price) {
        if (activeIdm && c.low < activeIdm.price) {
          sweptIdms.push({
            ...activeIdm,
            status: 'swept',
            sweptIndex: i,
            sweptTime: c.time,
            sweptPrice: c.low,
          });
          activeIdm = null;
          idmSweptInLeg = true;
          if (!confirmedTarget) confirmedTarget = { ...legExtreme };
        }
        structureEvents.push({
          id: `st_${++seq}`,
          kind: 'SWEEP',
          direction: 'bearish',
          price: protectedLevel.price,
          fromIndex: protectedLevel.index,
          fromTime: protectedLevel.time,
          toIndex: i,
          toTime: c.time,
        });
        protectedLevel = { price: c.low, index: i, time: c.time };
        if (retracementExtreme == null || c.low <= retracementExtreme.price) {
          retracementExtreme = { price: c.low, index: i, time: c.time };
        }
        continue;
      }

      // 2. If IDM was already swept, confirmedTarget (Weak High) is locked — watch for Bullish BOS or Sweep
      if (idmSweptInLeg && confirmedTarget) {
        if (!retracementExtreme || c.low <= retracementExtreme.price) {
          retracementExtreme = { price: c.low, index: i, time: c.time };
        }
        const bosBroken =
          bosBreakMode === 'close' ? c.close > confirmedTarget.price : c.high > confirmedTarget.price;
        if (bosBroken) {
          structureEvents.push({
            id: `st_${++seq}`,
            kind: 'BOS',
            direction: 'bullish',
            price: confirmedTarget.price,
            fromIndex: confirmedTarget.index,
            fromTime: confirmedTarget.time,
            toIndex: i,
            toTime: c.time,
          });
          const newStrongLow =
            retracementExtreme ?? findExtremeInWindow(candles, confirmedTarget.index, i, 'low');
          initNewLeg('bullish', newStrongLow, i);
          continue;
        }
        if (bosBreakMode === 'close' && c.high > confirmedTarget.price && c.close <= confirmedTarget.price) {
          structureEvents.push({
            id: `st_${++seq}`,
            kind: 'SWEEP',
            direction: 'bullish',
            price: confirmedTarget.price,
            fromIndex: confirmedTarget.index,
            fromTime: confirmedTarget.time,
            toIndex: i,
            toTime: c.time,
          });
          confirmedTarget = { price: c.high, index: i, time: c.time };
          legExtreme = { price: c.high, index: i, time: c.time };
          continue;
        }
        continue;
      }

      // 3. IDM has NOT been swept yet on this bullish leg:
      //    First check if current bar sweeps activeIdm (confirming legExtreme as confirmedTarget!)
      const sweptActiveIdm = activeIdm != null && c.low < activeIdm.price;
      if (sweptActiveIdm && activeIdm) {
        // If this bar also printed a higher high BEFORE sweeping IDM (bearish outside bar), include it in legExtreme
        if (c.high > legExtreme.price && c.close < c.open) {
          legExtreme = { price: c.high, index: i, time: c.time };
        }
        sweptIdms.push({
          ...activeIdm,
          status: 'swept',
          sweptIndex: i,
          sweptTime: c.time,
          sweptPrice: c.low,
        });
        activeIdm = null;
        idmSweptInLeg = true;
        confirmedTarget = { ...legExtreme };
        retracementExtreme = findExtremeInWindow(candles, confirmedTarget.index, i, 'low');
        inPullback = false;
        pbExtreme = null;
        continue;
      }

      // 4. Update valid pullback & shift activeIdm upward as price prints new highs
      if (mode === 'mechanical') {
        const brokeMother = c.low < motherOpp;
        const brokeLegHigh = c.high > legExtreme.price;

        if (brokeMother && brokeLegHigh) {
          if (c.close >= c.open) {
            const candidate =
              inPullback && pbExtreme && pbExtreme.price < c.low
                ? pbExtreme
                : { price: c.low, index: i, time: c.time };
            if (
              candidate.index > protectedLevel.index &&
              candidate.price > protectedLevel.price &&
              legExtreme.price - candidate.price >= minDepth
            ) {
              activeIdm = {
                id: `idm_${++seq}`,
                direction: 'bullish',
                price: candidate.price,
                originIndex: candidate.index,
                originTime: candidate.time,
                confirmedIndex: i,
                confirmedTime: c.time,
                status: 'active',
              };
            }
            legExtreme = { price: c.high, index: i, time: c.time };
            motherOpp = c.low;
            inPullback = false;
            pbExtreme = null;
          } else {
            if (
              inPullback &&
              pbExtreme &&
              pbExtreme.index > protectedLevel.index &&
              pbExtreme.price > protectedLevel.price &&
              legExtreme.price - pbExtreme.price >= minDepth
            ) {
              activeIdm = {
                id: `idm_${++seq}`,
                direction: 'bullish',
                price: pbExtreme.price,
                originIndex: pbExtreme.index,
                originTime: pbExtreme.time,
                confirmedIndex: i,
                confirmedTime: c.time,
                status: 'active',
              };
            }
            legExtreme = { price: c.high, index: i, time: c.time };
            motherOpp = c.low;
            inPullback = false;
            pbExtreme = null;
          }
        } else if (brokeLegHigh) {
          if (
            inPullback &&
            pbExtreme &&
            pbExtreme.index > protectedLevel.index &&
            pbExtreme.price > protectedLevel.price &&
            legExtreme.price - pbExtreme.price >= minDepth
          ) {
            activeIdm = {
              id: `idm_${++seq}`,
              direction: 'bullish',
              price: pbExtreme.price,
              originIndex: pbExtreme.index,
              originTime: pbExtreme.time,
              confirmedIndex: i,
              confirmedTime: c.time,
              status: 'active',
            };
          }
          legExtreme = { price: c.high, index: i, time: c.time };
          motherOpp = c.low;
          inPullback = false;
          pbExtreme = null;
        } else if (inPullback) {
          if (pbExtreme && c.low < pbExtreme.price) {
            pbExtreme = { price: c.low, index: i, time: c.time };
          }
        } else if (brokeMother) {
          inPullback = true;
          pbExtreme = { price: c.low, index: i, time: c.time };
        }
      } else {
        // 'swing' mode: causal internal swing pivot low inside the bullish leg
        if (c.high > legExtreme.price) {
          legExtreme = { price: c.high, index: i, time: c.time };
        }
        const pIdx = i - internalSwingLen;
        if (
          pIdx > protectedLevel.index &&
          isCausalPivot(candles, pIdx, internalSwingLen, 'low')
        ) {
          const pLow = candles[pIdx].low;
          if (
            pLow > protectedLevel.price &&
            legExtreme.price - pLow >= minDepth &&
            pLow < c.low // must still be unswept at confirmation time
          ) {
            activeIdm = {
              id: `idm_${++seq}`,
              direction: 'bullish',
              price: pLow,
              originIndex: pIdx,
              originTime: candles[pIdx].time,
              confirmedIndex: i,
              confirmedTime: c.time,
              status: 'active',
            };
          }
        }
      }
    } else {
      // ======================== BEARISH TREND (EXACT MIRROR) ========================
      // 1. Check Bullish CHoCH (breaking protected Strong High flips bias immediately; no IDM required)
      const chochBroken =
        bosBreakMode === 'close' ? c.close > protectedLevel.price : c.high > protectedLevel.price;
      if (chochBroken) {
        if (activeIdm && c.high > activeIdm.price) {
          sweptIdms.push({
            ...activeIdm,
            status: 'swept',
            sweptIndex: i,
            sweptTime: c.time,
            sweptPrice: c.high,
          });
          activeIdm = null;
        }
        structureEvents.push({
          id: `st_${++seq}`,
          kind: 'CHoCH',
          direction: 'bullish',
          price: protectedLevel.price,
          fromIndex: protectedLevel.index,
          fromTime: protectedLevel.time,
          toIndex: i,
          toTime: c.time,
        });
        const newStrongLow = findExtremeInWindow(candles, protectedLevel.index, i, 'low');
        initNewLeg('bullish', newStrongLow, i);
        continue;
      }

      // External sweep of Strong High (wick above protectedLevel, closed back below)
      if (bosBreakMode === 'close' && c.high > protectedLevel.price && c.close <= protectedLevel.price) {
        if (activeIdm && c.high > activeIdm.price) {
          sweptIdms.push({
            ...activeIdm,
            status: 'swept',
            sweptIndex: i,
            sweptTime: c.time,
            sweptPrice: c.high,
          });
          activeIdm = null;
          idmSweptInLeg = true;
          if (!confirmedTarget) confirmedTarget = { ...legExtreme };
        }
        structureEvents.push({
          id: `st_${++seq}`,
          kind: 'SWEEP',
          direction: 'bullish',
          price: protectedLevel.price,
          fromIndex: protectedLevel.index,
          fromTime: protectedLevel.time,
          toIndex: i,
          toTime: c.time,
        });
        protectedLevel = { price: c.high, index: i, time: c.time };
        if (retracementExtreme == null || c.high >= retracementExtreme.price) {
          retracementExtreme = { price: c.high, index: i, time: c.time };
        }
        continue;
      }

      // 2. If IDM was already swept, confirmedTarget (Weak Low) is locked — watch for Bearish BOS or Sweep
      if (idmSweptInLeg && confirmedTarget) {
        if (!retracementExtreme || c.high >= retracementExtreme.price) {
          retracementExtreme = { price: c.high, index: i, time: c.time };
        }
        const bosBroken =
          bosBreakMode === 'close' ? c.close < confirmedTarget.price : c.low < confirmedTarget.price;
        if (bosBroken) {
          structureEvents.push({
            id: `st_${++seq}`,
            kind: 'BOS',
            direction: 'bearish',
            price: confirmedTarget.price,
            fromIndex: confirmedTarget.index,
            fromTime: confirmedTarget.time,
            toIndex: i,
            toTime: c.time,
          });
          const newStrongHigh =
            retracementExtreme ?? findExtremeInWindow(candles, confirmedTarget.index, i, 'high');
          initNewLeg('bearish', newStrongHigh, i);
          continue;
        }
        if (bosBreakMode === 'close' && c.low < confirmedTarget.price && c.close >= confirmedTarget.price) {
          structureEvents.push({
            id: `st_${++seq}`,
            kind: 'SWEEP',
            direction: 'bearish',
            price: confirmedTarget.price,
            fromIndex: confirmedTarget.index,
            fromTime: confirmedTarget.time,
            toIndex: i,
            toTime: c.time,
          });
          confirmedTarget = { price: c.low, index: i, time: c.time };
          legExtreme = { price: c.low, index: i, time: c.time };
          continue;
        }
        continue;
      }

      // 3. Check if current bar sweeps activeIdm (confirming legExtreme as confirmedTarget!)
      const sweptActiveIdm = activeIdm != null && c.high > activeIdm.price;
      if (sweptActiveIdm && activeIdm) {
        if (c.low < legExtreme.price && c.close >= c.open) {
          legExtreme = { price: c.low, index: i, time: c.time };
        }
        sweptIdms.push({
          ...activeIdm,
          status: 'swept',
          sweptIndex: i,
          sweptTime: c.time,
          sweptPrice: c.high,
        });
        activeIdm = null;
        idmSweptInLeg = true;
        confirmedTarget = { ...legExtreme };
        retracementExtreme = findExtremeInWindow(candles, confirmedTarget.index, i, 'high');
        inPullback = false;
        pbExtreme = null;
        continue;
      }

      // 4. Update valid pullback & shift activeIdm downward as price prints new lows
      if (mode === 'mechanical') {
        const brokeMother = c.high > motherOpp;
        const brokeLegLow = c.low < legExtreme.price;

        if (brokeMother && brokeLegLow) {
          if (c.close < c.open) {
            const candidate =
              inPullback && pbExtreme && pbExtreme.price > c.high
                ? pbExtreme
                : { price: c.high, index: i, time: c.time };
            if (
              candidate.index > protectedLevel.index &&
              candidate.price < protectedLevel.price &&
              candidate.price - legExtreme.price >= minDepth
            ) {
              activeIdm = {
                id: `idm_${++seq}`,
                direction: 'bearish',
                price: candidate.price,
                originIndex: candidate.index,
                originTime: candidate.time,
                confirmedIndex: i,
                confirmedTime: c.time,
                status: 'active',
              };
            }
            legExtreme = { price: c.low, index: i, time: c.time };
            motherOpp = c.high;
            inPullback = false;
            pbExtreme = null;
          } else {
            if (
              inPullback &&
              pbExtreme &&
              pbExtreme.index > protectedLevel.index &&
              pbExtreme.price < protectedLevel.price &&
              pbExtreme.price - legExtreme.price >= minDepth
            ) {
              activeIdm = {
                id: `idm_${++seq}`,
                direction: 'bearish',
                price: pbExtreme.price,
                originIndex: pbExtreme.index,
                originTime: pbExtreme.time,
                confirmedIndex: i,
                confirmedTime: c.time,
                status: 'active',
              };
            }
            legExtreme = { price: c.low, index: i, time: c.time };
            motherOpp = c.high;
            inPullback = false;
            pbExtreme = null;
          }
        } else if (brokeLegLow) {
          if (
            inPullback &&
            pbExtreme &&
            pbExtreme.index > protectedLevel.index &&
            pbExtreme.price < protectedLevel.price &&
            pbExtreme.price - legExtreme.price >= minDepth
          ) {
            activeIdm = {
              id: `idm_${++seq}`,
              direction: 'bearish',
              price: pbExtreme.price,
              originIndex: pbExtreme.index,
              originTime: pbExtreme.time,
              confirmedIndex: i,
              confirmedTime: c.time,
              status: 'active',
            };
          }
          legExtreme = { price: c.low, index: i, time: c.time };
          motherOpp = c.high;
          inPullback = false;
          pbExtreme = null;
        } else if (inPullback) {
          if (pbExtreme && c.high > pbExtreme.price) {
            pbExtreme = { price: c.high, index: i, time: c.time };
          }
        } else if (brokeMother) {
          inPullback = true;
          pbExtreme = { price: c.high, index: i, time: c.time };
        }
      } else {
        // 'swing' mode: causal internal swing pivot high inside the bearish leg
        if (c.low < legExtreme.price) {
          legExtreme = { price: c.low, index: i, time: c.time };
        }
        const pIdx = i - internalSwingLen;
        if (
          pIdx > protectedLevel.index &&
          isCausalPivot(candles, pIdx, internalSwingLen, 'high')
        ) {
          const pHigh = candles[pIdx].high;
          if (
            pHigh < protectedLevel.price &&
            pHigh - legExtreme.price >= minDepth &&
            pHigh > c.high
          ) {
            activeIdm = {
              id: `idm_${++seq}`,
              direction: 'bearish',
              price: pHigh,
              originIndex: pIdx,
              originTime: candles[pIdx].time,
              confirmedIndex: i,
              confirmedTime: c.time,
              status: 'active',
            };
          }
        }
      }
    }
  }

  return {
    trend,
    activeIdm,
    idmSweptInLeg,
    sweptIdms: sweptIdms.slice(-maxHistory),
    structureEvents: structureEvents.slice(-maxHistory * 2),
    protectedLevel,
    confirmedTarget,
    provisionalExtreme: !idmSweptInLeg ? legExtreme : null,
  };
}

export interface AuraSmcOrderBlock {
  id: string;
  side: 'bull' | 'bear';
  top: number;
  bottom: number;
  /** Exact OCL open-close boundary between the OB candle and the FVG impulse candle (Lecture 7). */
  oclBoundary: number;
  originIndex: number;
  originTime: number;
  label: string;
}

export interface AuraSmcRefinements {
  /** Active SMC leg 50% Premium/Discount equilibrium between Protected Strong level & Target/Extreme. */
  equilibrium50: {
    price: number;
    startTime: number;
    legHigh: number;
    legLow: number;
  } | null;
  /** Strictly unmitigated Lecture 7 Order Blocks backed by an adjacent FVG on the correct side of 50%. */
  orderBlocks: AuraSmcOrderBlock[];
}

/**
 * Aura Forex Lecture 7 SMC Refinement Layer (strictly zero-lookahead):
 *   1. Computes the 50% Premium / Discount equilibrium of the active SMC dealing range.
 *   2. Identifies strictly UNMITIGATED Order Blocks paired with an immediately adjacent 3-candle FVG
 *      (Sarvesh / Aura Lecture 7 definition) on the correct side of 50% (<50% Bull OB, >50% Bear OB),
 *      preferring the Extreme and First valid OB beyond 50%.
 */
export function calcAuraSmcRefinements(
  candles: Candle[],
  res: InducementResult,
  options: { maxOrderBlocks?: number; enforce50Filter?: boolean } = {}
): AuraSmcRefinements {
  const n = candles.length;
  if (n < 6 || !res.protectedLevel) {
    return { equilibrium50: null, orderBlocks: [] };
  }

  const maxObs = Math.max(1, Math.min(4, Math.round(options.maxOrderBlocks ?? 2)));
  const enforce50 = options.enforce50Filter !== false;
  const opp = res.confirmedTarget ?? res.provisionalExtreme;

  let equilibrium50: AuraSmcRefinements['equilibrium50'] = null;
  if (opp) {
    const legHigh = Math.max(res.protectedLevel.price, opp.price);
    const legLow = Math.min(res.protectedLevel.price, opp.price);
    if (legHigh > legLow) {
      equilibrium50 = {
        price: (legHigh + legLow) / 2,
        startTime: Math.min(res.protectedLevel.time, opp.time),
        legHigh,
        legLow,
      };
    }
  }

  const candidates: AuraSmcOrderBlock[] = [];
  const scanStart = Math.max(1, Math.min(res.protectedLevel.index, n - 120));

  for (let i = scanStart; i < n - 2; i++) {
    const ob = candles[i];
    const imp = candles[i + 1];
    const c3 = candles[i + 2];

    // Bullish OB + FVG: ob is adjacent candle below bullish FVG (ob.high < c3.low) with bullish impulse
    const isBullObFvg = imp.close > imp.open && ob.high < c3.low;
    // Bearish OB + FVG: ob is adjacent candle above bearish FVG (ob.low > c3.high) with bearish impulse
    const isBearObFvg = imp.close < imp.open && ob.low > c3.high;
    if (!isBullObFvg && !isBearObFvg) continue;

    const side: 'bull' | 'bear' = isBullObFvg ? 'bull' : 'bear';
    if (res.trend === 'bullish' && side !== 'bull') continue;
    if (res.trend === 'bearish' && side !== 'bear') continue;

    const top = Math.max(ob.open, ob.close, isBullObFvg ? ob.high : ob.high);
    const bottom = Math.min(ob.open, ob.close, isBullObFvg ? ob.low : ob.low);
    const oclBoundary = ob.close;

    // 50% Premium / Discount filter
    if (enforce50 && equilibrium50) {
      const mid = (top + bottom) / 2;
      if (side === 'bull' && mid > equilibrium50.price) continue;
      if (side === 'bear' && mid < equilibrium50.price) continue;
    }

    // Strictly UNMITIGATED check: must not have been tapped/broken after FVG formed (bar i+2)
    let mitigated = false;
    for (let j = i + 3; j < n; j++) {
      if (side === 'bull') {
        if (candles[j].low <= top) {
          mitigated = true;
          break;
        }
      } else {
        if (candles[j].high >= bottom) {
          mitigated = true;
          break;
        }
      }
    }
    if (mitigated) continue;

    // Must sit on active reaction side of live close
    const lastClose = candles[n - 1].close;
    if (side === 'bull' && lastClose <= top) continue;
    if (side === 'bear' && lastClose >= bottom) continue;

    candidates.push({
      id: `SMC_OB_${side}_${i}`,
      side,
      top,
      bottom,
      oclBoundary,
      originIndex: i,
      originTime: ob.time,
      label: side === 'bull' ? 'OB+FVG (Demand)' : 'OB+FVG (Supply)',
    });
  }

  // Aura Lecture 1 & 10: keep First (nearest 50%/price) and Extreme (furthest toward protected level)
  if (candidates.length <= maxObs) {
    return { equilibrium50, orderBlocks: candidates };
  }
  const ordered = [...candidates].sort((a, b) =>
    a.side === 'bull' ? b.top - a.top : a.bottom - b.bottom
  );
  const picked =
    maxObs === 1
      ? [ordered[0]]
      : [ordered[0], ordered[ordered.length - 1]];

  return { equilibrium50, orderBlocks: picked };
}

