import { Candle, SymbolId, Timeframe } from '../data/types';
import { TIMEFRAME_SECONDS } from '../data/instruments';
import { aggregateCandlesByTimeframe } from '../data/replayHelpers';

// ============================================================================
// 1. MSNR — Malaysian Support & Resistance (A/V Body Levels, QML, RBS/SBR)
// ============================================================================
export interface MsnrLevel {
  time: number;
  endTime: number;
  price: number;
  kind: 'FRESH_R' | 'FRESH_S' | 'RBS' | 'SBR' | 'QML_BULL' | 'QML_BEAR';
  fresh: boolean;
  touches: number;
}

export function calcMSNR(candles: Candle[], swingLen = 4, maxLevels = 12): MsnrLevel[] {
  const n = candles.length;
  if (n < swingLen * 2 + 3) return [];

  const levels: MsnrLevel[] = [];
  const lastTime = candles[n - 1].time;

  // Step A: Detect clean A-shape (Bull->Bear body turn = Resistance) and V-shape (Bear->Bull body turn = Support)
  interface BodyPivot {
    idx: number;
    time: number;
    price: number; // Exact candle body close/open line (Malaysian SNR uses body level, not wick!)
    wickExtreme: number;
    isHigh: boolean;
  }

  const pivots: BodyPivot[] = [];

  for (let i = swingLen; i < n - 1; i++) {
    const prev = candles[i - 1];
    const curr = candles[i];
    const next = candles[i + 1];
    const bodyTop = Math.max(curr.open, curr.close);
    const bodyBot = Math.min(curr.open, curr.close);

    // Local structural A-shape (Resistance): bull->bear body turn at local high
    let isLocalHigh = true;
    let isLocalLow = true;
    for (let k = Math.max(0, i - swingLen); k <= Math.min(n - 1, i + Math.min(swingLen, n - 1 - i)); k++) {
      if (k === i) continue;
      if (candles[k].high > curr.high) isLocalHigh = false;
      if (candles[k].low < curr.low) isLocalLow = false;
    }

    const isATurn = isLocalHigh && (prev.close >= prev.open || curr.close < curr.open || next.close < next.open);
    const isVTurn = isLocalLow && (prev.close <= prev.open || curr.close > curr.open || next.close > next.open);

    if (isATurn) {
      pivots.push({
        idx: i,
        time: curr.time,
        price: bodyTop,
        wickExtreme: curr.high,
        isHigh: true,
      });
    } else if (isVTurn) {
      pivots.push({
        idx: i,
        time: curr.time,
        price: bodyBot,
        wickExtreme: curr.low,
        isHigh: false,
      });
    }
  }

  // Step B: Classify Fresh SNR, RBS/SBR flips, and Quasimodo (QML) shoulder levels
  const recentPivots = pivots.slice(-26);
  const lastHighs: BodyPivot[] = [];
  const lastLows: BodyPivot[] = [];

  for (let pIdx = 0; pIdx < recentPivots.length; pIdx++) {
    const p = recentPivots[pIdx];

    // Check subsequent candles for touches / breaks (mitigation & RBS/SBR role reversal)
    let touches = 0;
    let broken = false;
    let breakIdx = -1;

    for (let j = p.idx + 2; j < n; j++) {
      const c = candles[j];
      if (p.isHigh) {
        if (c.close > p.wickExtreme) {
          broken = true;
          breakIdx = j;
          break;
        }
        if (c.high >= p.price && c.close <= p.wickExtreme) {
          touches++;
        }
      } else {
        if (c.close < p.wickExtreme) {
          broken = true;
          breakIdx = j;
          break;
        }
        if (c.low <= p.price && c.close >= p.wickExtreme) {
          touches++;
        }
      }
    }

    // Check for Quasimodo (QM) pattern:
    // Bearish QML: Prior High -> Low -> Higher High -> Lower Low (left shoulder High becomes QML_BEAR)
    // Bullish QML: Prior Low -> High -> Lower Low -> Higher High (left shoulder Low becomes QML_BULL)
    let isQml = false;
    if (p.isHigh) {
      if (lastHighs.length >= 1 && lastLows.length >= 1) {
        const leftShoulder = lastHighs[lastHighs.length - 1];
        const midLow = lastLows[lastLows.length - 1];
        if (p.wickExtreme > leftShoulder.wickExtreme && midLow.idx > leftShoulder.idx && midLow.idx < p.idx) {
          // Confirm subsequent break below midLow (LL)
          const brokeLower = candles.slice(p.idx + 1).some((c) => c.close < midLow.wickExtreme);
          if (brokeLower) {
            levels.push({
              time: leftShoulder.time,
              endTime: lastTime,
              price: leftShoulder.price,
              kind: 'QML_BEAR',
              fresh: true,
              touches: 0,
            });
            isQml = true;
          }
        }
      }
      lastHighs.push(p);
    } else {
      if (lastLows.length >= 1 && lastHighs.length >= 1) {
        const leftShoulder = lastLows[lastLows.length - 1];
        const midHigh = lastHighs[lastHighs.length - 1];
        if (p.wickExtreme < leftShoulder.wickExtreme && midHigh.idx > leftShoulder.idx && midHigh.idx < p.idx) {
          const brokeHigher = candles.slice(p.idx + 1).some((c) => c.close > midHigh.wickExtreme);
          if (brokeHigher) {
            levels.push({
              time: leftShoulder.time,
              endTime: lastTime,
              price: leftShoulder.price,
              kind: 'QML_BULL',
              fresh: true,
              touches: 0,
            });
            isQml = true;
          }
        }
      }
      lastLows.push(p);
    }

    if (!isQml) {
      if (!broken) {
        levels.push({
          time: p.time,
          endTime: lastTime,
          price: p.price,
          kind: p.isHigh ? 'FRESH_R' : 'FRESH_S',
          fresh: touches === 0,
          touches,
        });
      } else if (breakIdx > 0 && breakIdx >= n - 60) {
        // Recent clean role-reversal Swap Zone (RBS = Resistance Become Support, SBR = Support Become Resistance)
        levels.push({
          time: p.time,
          endTime: lastTime,
          price: p.price,
          kind: p.isHigh ? 'RBS' : 'SBR',
          fresh: true,
          touches,
        });
      }
    }
  }

  // Compute ATR-relative spacing so deduplication adapts cleanly across BTC, XAU, Indices, EUR/USD & USD/JPY
  let avgBarRange = 0;
  const rStart = Math.max(0, n - 50);
  for (let i = rStart; i < n; i++) avgBarRange += candles[i].high - candles[i].low;
  avgBarRange /= Math.max(1, n - rStart);

  // Deduplicate nearby levels within max(0.45 * avgRange, 0.025% price) so intraday FX & high-vol BTC stay crisp
  const deduped: MsnrLevel[] = [];
  for (let i = levels.length - 1; i >= 0; i--) {
    const lv = levels[i];
    const minSep = Math.max(avgBarRange * 0.45, Math.abs(lv.price) * 0.00025);
    const tooClose = deduped.some((d) => Math.abs(d.price - lv.price) < minSep);
    if (!tooClose) deduped.push(lv);
    if (deduped.length >= maxLevels) break;
  }

  return deduped.reverse();
}

// ============================================================================
// 2. SMC — Smart Money Concepts (Order Blocks, Fair Value Gaps, Premium/Discount)
// ============================================================================
export interface SmcOrderBlock {
  startTime: number;
  endTime: number;
  top: number;
  bottom: number;
  mid: number;
  side: 'bull' | 'bear';
  mitigated: boolean;
}

export interface SmcFvg {
  startTime: number;
  endTime: number;
  top: number;
  bottom: number;
  ce: number; // 50% Consequent Encroachment
  side: 'bull' | 'bear';
  mitigated: boolean;
}

export interface SmcDealingRange {
  startTime: number;
  endTime: number;
  high: number;
  low: number;
  eq: number;
}

export interface SmcResult {
  orderBlocks: SmcOrderBlock[];
  fvgs: SmcFvg[];
  dealingRange: SmcDealingRange | null;
}

export function calcSMCZones(candles: Candle[], lookback = 80): SmcResult {
  const n = candles.length;
  if (n < 10) return { orderBlocks: [], fvgs: [], dealingRange: null };

  const startIdx = Math.max(2, n - Math.max(30, lookback));
  const lastTime = candles[n - 1].time;

  // Approximate recent average bar range for displacement filtering
  let avgRange = 0;
  for (let i = startIdx; i < n; i++) avgRange += candles[i].high - candles[i].low;
  avgRange /= Math.max(1, n - startIdx);

  const fvgs: SmcFvg[] = [];
  const orderBlocks: SmcOrderBlock[] = [];

  for (let i = startIdx; i < n; i++) {
    const c0 = candles[i - 2];
    const c1 = candles[i - 1];
    const c2 = candles[i];

    // Bullish FVG (BISI): c2.low > c0.high
    const bullGap = c2.low - c0.high;
    if (bullGap > avgRange * 0.28) {
      let mitigated = false;
      let endTime = lastTime;
      for (let j = i + 1; j < n; j++) {
        if (candles[j].low <= c0.high + bullGap * 0.5) {
          mitigated = true;
          endTime = candles[j].time;
          break;
        }
      }
      fvgs.push({
        startTime: c0.time,
        endTime,
        top: c2.low,
        bottom: c0.high,
        ce: (c2.low + c0.high) / 2,
        side: 'bull',
        mitigated,
      });

      // Associated Bullish Order Block: last bearish candle before the displacement leg (c0 or c1-2)
      for (let k = i - 1; k >= Math.max(0, i - 4); k--) {
        if (candles[k].close < candles[k].open) {
          const ob = candles[k];
          let obMit = false;
          let obEnd = lastTime;
          for (let j = i + 1; j < n; j++) {
            if (candles[j].close < ob.low) {
              obMit = true;
              obEnd = candles[j].time;
              break;
            }
          }
          if (!orderBlocks.some((existing) => existing.startTime === ob.time)) {
            orderBlocks.push({
              startTime: ob.time,
              endTime: obEnd,
              top: ob.high,
              bottom: ob.low,
              mid: (ob.high + ob.low) / 2,
              side: 'bull',
              mitigated: obMit,
            });
          }
          break;
        }
      }
    }

    // Bearish FVG (SIBI): c0.low > c2.high
    const bearGap = c0.low - c2.high;
    if (bearGap > avgRange * 0.28) {
      let mitigated = false;
      let endTime = lastTime;
      for (let j = i + 1; j < n; j++) {
        if (candles[j].high >= c2.high + bearGap * 0.5) {
          mitigated = true;
          endTime = candles[j].time;
          break;
        }
      }
      fvgs.push({
        startTime: c0.time,
        endTime,
        top: c0.low,
        bottom: c2.high,
        ce: (c0.low + c2.high) / 2,
        side: 'bear',
        mitigated,
      });

      // Associated Bearish Order Block: last bullish candle before bearish displacement
      for (let k = i - 1; k >= Math.max(0, i - 4); k--) {
        if (candles[k].close > candles[k].open) {
          const ob = candles[k];
          let obMit = false;
          let obEnd = lastTime;
          for (let j = i + 1; j < n; j++) {
            if (candles[j].close > ob.high) {
              obMit = true;
              obEnd = candles[j].time;
              break;
            }
          }
          if (!orderBlocks.some((existing) => existing.startTime === ob.time)) {
            orderBlocks.push({
              startTime: ob.time,
              endTime: obEnd,
              top: ob.high,
              bottom: ob.low,
              mid: (ob.high + ob.low) / 2,
              side: 'bear',
              mitigated: obMit,
            });
          }
          break;
        }
      }
    }
    void c1;
  }

  // Dealing Range (Premium > 50% / Equilibrium 50% / Discount < 50%) over trailing window
  const rangeWindow = candles.slice(Math.max(0, n - 60));
  let hi = -Infinity;
  let lo = Infinity;
  for (const c of rangeWindow) {
    if (c.high > hi) hi = c.high;
    if (c.low < lo) lo = c.low;
  }

  const dealingRange: SmcDealingRange | null =
    hi > lo
      ? {
          startTime: rangeWindow[0].time,
          endTime: lastTime,
          high: hi,
          low: lo,
          eq: (hi + lo) / 2,
        }
      : null;

  return {
    orderBlocks: orderBlocks.filter((o) => !o.mitigated).slice(-8),
    fvgs: fvgs.filter((f) => !f.mitigated).slice(-10),
    dealingRange,
  };
}

// ============================================================================
// 3. ICT — Inner Circle Trader (Midnight Open, OTE 62-79%, Killzones/Silver Bullet, EQH/EQL)
// ============================================================================
export interface IctMidnightOpen {
  startTime: number;
  endTime: number;
  price: number;
}

export interface IctOteZone {
  startTime: number;
  endTime: number;
  direction: 'bull' | 'bear';
  level618: number;
  level705: number;
  level790: number;
}

export interface IctLiquidityPool {
  fromTime: number;
  toTime: number;
  price: number;
  kind: 'EQH' | 'EQL';
}

export interface IctResult {
  midnightOpens: IctMidnightOpen[];
  oteZone: IctOteZone | null;
  liquidityPools: IctLiquidityPool[];
}

export function calcICTConcepts(candles: Candle[]): IctResult {
  const n = candles.length;
  if (n < 10) return { midnightOpens: [], oteZone: null, liquidityPools: [] };

  // A. Daily Midnight Open (00:00 UTC reference for Power of 3 AMD)
  const midnightOpens: IctMidnightOpen[] = [];
  let curDay = -1;
  for (let i = 0; i < n; i++) {
    const day = Math.floor(candles[i].time / 86400);
    if (day !== curDay) {
      if (midnightOpens.length > 0) {
        midnightOpens[midnightOpens.length - 1].endTime = candles[i - 1].time;
      }
      midnightOpens.push({
        startTime: candles[i].time,
        endTime: candles[n - 1].time,
        price: candles[i].open,
      });
      curDay = day;
    }
  }

  // Compute trailing average bar range so OTE & EQH/EQL scale accurately across all asset classes & timeframes
  const rangeStart = Math.max(0, n - 50);
  let avgRange = 0;
  for (let i = rangeStart; i < n; i++) avgRange += candles[i].high - candles[i].low;
  avgRange /= Math.max(1, n - rangeStart);

  // B. OTE (Optimal Trade Entry 0.618 - 0.705 - 0.79) on most recent major impulse leg
  const win = candles.slice(Math.max(0, n - 48));
  let hiIdx = 0;
  let loIdx = 0;
  for (let i = 1; i < win.length; i++) {
    if (win[i].high > win[hiIdx].high) hiIdx = i;
    if (win[i].low < win[loIdx].low) loIdx = i;
  }

  let oteZone: IctOteZone | null = null;
  const hiPrice = win[hiIdx].high;
  const loPrice = win[loIdx].low;
  const span = hiPrice - loPrice;
  if (span > avgRange * 1.2 && hiIdx !== loIdx) {
    if (loIdx < hiIdx) {
      // Bullish impulse leg (low -> high): OTE retracement sits in Discount below 50%
      oteZone = {
        startTime: win[hiIdx].time,
        endTime: candles[n - 1].time,
        direction: 'bull',
        level618: hiPrice - span * 0.618,
        level705: hiPrice - span * 0.705,
        level790: hiPrice - span * 0.79,
      };
    } else {
      // Bearish impulse leg (high -> low): OTE retracement sits in Premium above 50%
      oteZone = {
        startTime: win[loIdx].time,
        endTime: candles[n - 1].time,
        direction: 'bear',
        level618: loPrice + span * 0.618,
        level705: loPrice + span * 0.705,
        level790: loPrice + span * 0.79,
      };
    }
  }

  // C. Equal Highs (EQH) & Equal Lows (EQL) resting liquidity pools (ATR-normalized, unswept only)
  const swingHighs: Array<{ idx: number; time: number; price: number }> = [];
  const swingLows: Array<{ idx: number; time: number; price: number }> = [];
  const scanStart = Math.max(2, n - 100);
  for (let i = scanStart; i < n - 2; i++) {
    const c = candles[i];
    if (
      c.high >= candles[i - 1].high &&
      c.high >= candles[i - 2].high &&
      c.high > candles[i + 1].high &&
      c.high >= candles[i + 2].high
    ) {
      swingHighs.push({ idx: i, time: c.time, price: c.high });
    }
    if (
      c.low <= candles[i - 1].low &&
      c.low <= candles[i - 2].low &&
      c.low < candles[i + 1].low &&
      c.low <= candles[i + 2].low
    ) {
      swingLows.push({ idx: i, time: c.time, price: c.low });
    }
  }

  const liquidityPools: IctLiquidityPool[] = [];
  for (let i = 1; i < swingHighs.length; i++) {
    const a = swingHighs[i - 1];
    const b = swingHighs[i];
    const tol = Math.min(Math.abs(a.price) * 0.0018, Math.max(avgRange * 0.35, Math.abs(a.price) * 0.00012));
    if (Math.abs(a.price - b.price) <= tol) {
      const level = Math.max(a.price, b.price);
      // Skip already-swept resting liquidity so only live targets remain
      let swept = false;
      for (let j = b.idx + 1; j < n; j++) {
        if (candles[j].close > level) {
          swept = true;
          break;
        }
      }
      if (!swept) {
        liquidityPools.push({ fromTime: a.time, toTime: b.time, price: level, kind: 'EQH' });
      }
    }
  }
  for (let i = 1; i < swingLows.length; i++) {
    const a = swingLows[i - 1];
    const b = swingLows[i];
    const tol = Math.min(Math.abs(a.price) * 0.0018, Math.max(avgRange * 0.35, Math.abs(a.price) * 0.00012));
    if (Math.abs(a.price - b.price) <= tol) {
      const level = Math.min(a.price, b.price);
      let swept = false;
      for (let j = b.idx + 1; j < n; j++) {
        if (candles[j].close < level) {
          swept = true;
          break;
        }
      }
      if (!swept) {
        liquidityPools.push({ fromTime: a.time, toTime: b.time, price: level, kind: 'EQL' });
      }
    }
  }

  return {
    midnightOpens: midnightOpens.slice(-5),
    oteZone,
    liquidityPools: liquidityPools.slice(-6),
  };
}

// ============================================================================
// 4. CRT — Candle Range Theory (Reference Candle Range CRH/50%/CRL + Turtle Soup Sweep)
// ============================================================================
export interface CrtRange {
  startTime: number;
  endTime: number;
  crh: number; // Candle Range High
  crl: number; // Candle Range Low
  mid: number; // 50% Equilibrium
  sweepTime?: number;
  sweepSide?: 'bull' | 'bear'; // 'bull' = swept CRL & closed back inside; 'bear' = swept CRH & closed back inside
}

export function calcCRTRanges(candles: Candle[], minRangeMult = 1.45): CrtRange[] {
  const n = candles.length;
  if (n < 20) return [];

  const startIdx = Math.max(14, n - 120);
  const ranges: CrtRange[] = [];

  for (let i = startIdx; i < n - 1; i++) {
    // Trailing 14-bar average range
    let avgR = 0;
    for (let k = i - 14; k < i; k++) avgR += candles[k].high - candles[k].low;
    avgR /= 14;

    const ref = candles[i];
    const refRange = ref.high - ref.low;
    if (refRange < avgR * minRangeMult) continue;

    // Look ahead up to 10 bars (strictly inside available candles <= replayTimestamp) for CRT sweep + close back inside
    let sweepTime: number | undefined;
    let sweepSide: 'bull' | 'bear' | undefined;
    let endIdx = Math.min(n - 1, i + 10);

    for (let j = i + 1; j <= endIdx; j++) {
      const c = candles[j];
      // Bullish CRT Manipulation (sweeps CRL below, closes back above CRL inside range)
      if (c.low < ref.low && c.close > ref.low && c.close < ref.high) {
        sweepTime = c.time;
        sweepSide = 'bull';
        endIdx = Math.min(n - 1, j + 4);
        break;
      }
      // Bearish CRT Manipulation (sweeps CRH above, closes back below CRH inside range)
      if (c.high > ref.high && c.close < ref.high && c.close > ref.low) {
        sweepTime = c.time;
        sweepSide = 'bear';
        endIdx = Math.min(n - 1, j + 4);
        break;
      }
    }

    // Keep ranges that either have an active sweep or are the most recent un-invalidated CRT candle
    if (sweepSide || i >= n - 12) {
      ranges.push({
        startTime: ref.time,
        endTime: candles[endIdx].time,
        crh: ref.high,
        crl: ref.low,
        mid: (ref.high + ref.low) / 2,
        sweepTime,
        sweepSide,
      });
      i = endIdx; // Avoid overlapping CRT clutter
    }
  }

  return ranges.slice(-6);
}

// ============================================================================
// 5. LIT — Liquidity Inducement Trading (IDM Levels + Inducement Sweep + Extreme POI)
// ============================================================================
export interface LitInducement {
  idmTime: number;
  idmPrice: number;
  sweepTime?: number;
  side: 'bull' | 'bear'; // 'bull' = sell-side IDM swept before bullish extreme POI; 'bear' = buy-side IDM swept before bearish extreme POI
  poiTop: number;
  poiBottom: number;
  poiStartTime: number;
  poiEndTime: number;
  swept: boolean;
}

export function calcLITInducement(candles: Candle[], swingLen = 3): LitInducement[] {
  const n = candles.length;
  if (n < 20) return [];

  const lastTime = candles[n - 1].time;
  const results: LitInducement[] = [];

  // Collect minor internal swings (IDM candidates) & structural extremes
  interface MinorSwing {
    idx: number;
    time: number;
    price: number;
    isHigh: boolean;
  }
  const swings: MinorSwing[] = [];
  const startIdx = Math.max(swingLen, n - 110);

  for (let i = startIdx; i < n - swingLen; i++) {
    let isH = true;
    let isL = true;
    for (let k = i - swingLen; k <= i + swingLen; k++) {
      if (k === i) continue;
      if (candles[k].high > candles[i].high) isH = false;
      if (candles[k].low < candles[i].low) isL = false;
    }
    if (isH) swings.push({ idx: i, time: candles[i].time, price: candles[i].high, isHigh: true });
    if (isL) swings.push({ idx: i, time: candles[i].time, price: candles[i].low, isHigh: false });
  }

  // Pair an extreme origin swing with the first internal pullback swing (IDM)
  for (let s = 2; s < swings.length; s++) {
    const origin = swings[s - 2];
    const imp = swings[s - 1];
    const idm = swings[s];

    // Bullish LIT setup: Origin Low -> Impulse High -> Minor Pullback Low (IDM) above origin -> Sweep below IDM toward Origin Extreme POI
    if (!origin.isHigh && imp.isHigh && !idm.isHigh && idm.price > origin.price) {
      const poiCandle = candles[origin.idx];
      let swept = false;
      let sweepTime: number | undefined;
      for (let j = idm.idx + 1; j < n; j++) {
        if (candles[j].low < idm.price) {
          swept = true;
          sweepTime = candles[j].time;
          break;
        }
      }
      results.push({
        idmTime: idm.time,
        idmPrice: idm.price,
        sweepTime,
        side: 'bull',
        poiTop: Math.max(poiCandle.open, poiCandle.close),
        poiBottom: poiCandle.low,
        poiStartTime: poiCandle.time,
        poiEndTime: lastTime,
        swept,
      });
    }

    // Bearish LIT setup: Origin High -> Impulse Low -> Minor Pullback High (IDM) below origin -> Sweep above IDM toward Origin Extreme POI
    if (origin.isHigh && !imp.isHigh && idm.isHigh && idm.price < origin.price) {
      const poiCandle = candles[origin.idx];
      let swept = false;
      let sweepTime: number | undefined;
      for (let j = idm.idx + 1; j < n; j++) {
        if (candles[j].high > idm.price) {
          swept = true;
          sweepTime = candles[j].time;
          break;
        }
      }
      results.push({
        idmTime: idm.time,
        idmPrice: idm.price,
        sweepTime,
        side: 'bear',
        poiTop: poiCandle.high,
        poiBottom: Math.min(poiCandle.open, poiCandle.close),
        poiStartTime: poiCandle.time,
        poiEndTime: lastTime,
        swept,
      });
    }
  }

  return results.slice(-5);
}

// ============================================================================
// 6. Wick Strategy — Institutional Rejection Wicks, 50% CE & Wick Fill Signals
// ============================================================================
export interface WickZone {
  time: number;
  endTime: number;
  top: number;
  bottom: number;
  ce: number; // 50% Wick Equilibrium (Consequent Encroachment)
  side: 'bull' | 'bear';
  wickRatio: number; // 0..1 fraction of total bar range
  atrMultiple: number;
  sweptPrior: boolean;
  ceTouched: boolean;
  mitigated: boolean;
}

export interface WickStrategyOptions {
  minWickRatio?: number;
  minWickAtr?: number;
  lookback?: number;
  showMitigated?: boolean;
}

export interface WickStrategyResult {
  zones: WickZone[];
  signals: WickZone[];
}

export function calcWickStrategy(
  candles: Candle[],
  opts: WickStrategyOptions = {}
): WickStrategyResult {
  const n = candles.length;
  if (n < 16) return { zones: [], signals: [] };

  const minWickRatio = Math.min(0.85, Math.max(0.25, opts.minWickRatio ?? 0.45));
  const minWickAtr = Math.min(4, Math.max(0.3, opts.minWickAtr ?? 0.85));
  const lookback = Math.max(25, opts.lookback ?? 100);
  const showMitigated = opts.showMitigated ?? false;

  // Non-repainting 14-bar ATR
  const atr: number[] = new Array(n).fill(0);
  let trSum = 0;
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const prevClose = i > 0 ? candles[i - 1].close : c.open;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
    if (i < 14) {
      trSum += tr;
      atr[i] = trSum / (i + 1);
    } else {
      atr[i] = (atr[i - 1] * 13 + tr) / 14;
    }
  }

  const startIdx = Math.max(14, n - lookback);
  const lastTime = candles[n - 1].time;
  const allWicks: WickZone[] = [];

  for (let i = startIdx; i < n; i++) {
    const c = candles[i];
    const range = c.high - c.low;
    const localAtr = atr[i - 1] || atr[i];
    if (range <= 0 || localAtr <= 0) continue;

    const bodyTop = Math.max(c.open, c.close);
    const bodyBot = Math.min(c.open, c.close);
    const lowerWick = bodyBot - c.low;
    const upperWick = c.high - bodyTop;

    // Prior 5-bar swing extreme for liquidity sweep confluence
    let prevLow = Infinity;
    let prevHigh = -Infinity;
    for (let k = Math.max(0, i - 6); k < i; k++) {
      if (candles[k].low < prevLow) prevLow = candles[k].low;
      if (candles[k].high > prevHigh) prevHigh = candles[k].high;
    }

    const isBullWick =
      lowerWick / range >= minWickRatio &&
      lowerWick >= localAtr * minWickAtr &&
      lowerWick > upperWick * 1.15;

    const isBearWick =
      upperWick / range >= minWickRatio &&
      upperWick >= localAtr * minWickAtr &&
      upperWick > lowerWick * 1.15;

    if (isBullWick) {
      const top = bodyBot;
      const bottom = c.low;
      const ce = (top + bottom) / 2;
      const fillThreshold = bottom + lowerWick * 0.15;
      let ceTouched = false;
      let mitigated = false;
      let endTime = lastTime;

      for (let j = i + 1; j < n; j++) {
        const fwd = candles[j];
        if (fwd.low <= ce) ceTouched = true;
        if (fwd.close < bottom || fwd.low <= fillThreshold) {
          mitigated = true;
          endTime = fwd.time;
          break;
        }
      }

      allWicks.push({
        time: c.time,
        endTime,
        top,
        bottom,
        ce,
        side: 'bull',
        wickRatio: lowerWick / range,
        atrMultiple: lowerWick / localAtr,
        sweptPrior: c.low < prevLow && c.close >= prevLow,
        ceTouched,
        mitigated,
      });
    } else if (isBearWick) {
      const top = c.high;
      const bottom = bodyTop;
      const ce = (top + bottom) / 2;
      const fillThreshold = top - upperWick * 0.15;
      let ceTouched = false;
      let mitigated = false;
      let endTime = lastTime;

      for (let j = i + 1; j < n; j++) {
        const fwd = candles[j];
        if (fwd.high >= ce) ceTouched = true;
        if (fwd.close > top || fwd.high >= fillThreshold) {
          mitigated = true;
          endTime = fwd.time;
          break;
        }
      }

      allWicks.push({
        time: c.time,
        endTime,
        top,
        bottom,
        ce,
        side: 'bear',
        wickRatio: upperWick / range,
        atrMultiple: upperWick / localAtr,
        sweptPrior: c.high > prevHigh && c.close <= prevHigh,
        ceTouched,
        mitigated,
      });
    }
  }

  const zones = (showMitigated ? allWicks : allWicks.filter((w) => !w.mitigated)).slice(-12);
  // Keep recent high-conviction signals (swept prior swing or >= 55% wick) even if mitigated later
  const signals = allWicks
    .filter((w) => w.sweptPrior || w.wickRatio >= Math.max(0.55, minWickRatio + 0.08))
    .slice(-14);

  return { zones, signals };
}

// ============================================================================
// 7. MTF Liquidity — All-Timeframe BSL / SSL (5m · 15m · 1H · 4H · 1D · 1W · 1M)
// ============================================================================
export const MTF_LIQUIDITY_TIMEFRAMES: Timeframe[] = ['5m', '15m', '1H', '4H', '1D', '1W', '1M'];

export interface MtfLiquidityLevel {
  id: string;
  timeframe: Timeframe;
  side: 'bsl' | 'ssl';
  kind: 'prev_period' | 'swing';
  label: string;
  price: number;
  originTime: number;
  swept: boolean;
  sweepKind?: 'wick' | 'break';
  sweptTime?: number;
  tier: number; // Higher number = higher timeframe priority
}

export interface MtfLiquidityOptions {
  enabledTimeframes?: Timeframe[];
  showSwept?: boolean;
  swingLength?: number;
}

const TF_TIER: Record<Timeframe, number> = {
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

function periodHighLowLabels(tf: Timeframe): { high: string; low: string } {
  if (tf === '1M') return { high: 'PMH (1M)', low: 'PML (1M)' };
  if (tf === '1W') return { high: 'PWH (1W)', low: 'PWL (1W)' };
  if (tf === '1D') return { high: 'PDH (1D)', low: 'PDL (1D)' };
  return { high: `P${tf} H`, low: `P${tf} L` };
}

export function calcMTFLiquidity(
  chartCandles: Candle[],
  currentTf: Timeframe,
  symbol: SymbolId,
  htfCandlesMap: Partial<Record<Timeframe, Candle[]>> = {},
  opts: MtfLiquidityOptions = {}
): MtfLiquidityLevel[] {
  const n = chartCandles.length;
  if (n < 3) return [];

  const enabledTfs =
    opts.enabledTimeframes && opts.enabledTimeframes.length > 0
      ? opts.enabledTimeframes
      : (['15m', '1H', '4H', '1D', '1W', '1M'] as Timeframe[]);
  const showSwept = opts.showSwept ?? false;
  const swingLen = Math.max(2, Math.min(6, Math.round(opts.swingLength ?? 3)));

  const lastBar = chartCandles[n - 1];
  const lastChartTime = lastBar.time;
  const lastPrice = lastBar.close;

  // Approximate chart ATR for deduplication tolerance
  let avgRange = 0;
  const rStart = Math.max(0, n - 40);
  for (let i = rStart; i < n; i++) avgRange += chartCandles[i].high - chartCandles[i].low;
  avgRange /= Math.max(1, n - rStart);
  const dedupTol = Math.max(avgRange * 0.14, Math.abs(lastPrice) * 0.00018);

  const rawLevels: MtfLiquidityLevel[] = [];

  // Process from highest timeframe down so HTF labels win deduplication
  const orderedTfs = [...enabledTfs].sort((a, b) => TF_TIER[b] - TF_TIER[a]);

  for (const tf of orderedTfs) {
    let tfCandles: Candle[] = [];
    const provided = htfCandlesMap[tf];

    if (provided && provided.length >= 2) {
      // Strictly clamp to replay/current timestamp (zero look-ahead)
      tfCandles = provided.filter((c) => c.time <= lastChartTime);
    } else if (tf === currentTf) {
      tfCandles = chartCandles;
    } else if (TIMEFRAME_SECONDS[tf] > TIMEFRAME_SECONDS[currentTf]) {
      tfCandles = aggregateCandlesByTimeframe(chartCandles, tf, symbol);
    }

    if (tfCandles.length < 2) continue;

    const tfSec = TIMEFRAME_SECONDS[tf];
    const checkSweep = (
      side: 'bsl' | 'ssl',
      price: number,
      originTime: number,
      afterTimeExclusive: number
    ): { swept: boolean; sweepKind?: 'wick' | 'break'; sweptTime?: number } => {
      // Check against the finer of chartCandles & tfCandles strictly after the origin bar completed
      const scanSource =
        TIMEFRAME_SECONDS[currentTf] <= tfSec ? chartCandles : tfCandles;
      for (let i = 0; i < scanSource.length; i++) {
        const c = scanSource[i];
        if (c.time < afterTimeExclusive) continue;
        if (side === 'bsl' && c.high > price) {
          return {
            swept: true,
            sweepKind: c.close > price ? 'break' : 'wick',
            sweptTime: c.time,
          };
        }
        if (side === 'ssl' && c.low < price) {
          return {
            swept: true,
            sweepKind: c.close < price ? 'break' : 'wick',
            sweptTime: c.time,
          };
        }
      }
      // Also check tfCandles themselves if chartCandles window starts later than originTime
      if (scanSource === chartCandles && chartCandles[0].time > afterTimeExclusive) {
        for (let i = 0; i < tfCandles.length; i++) {
          const c = tfCandles[i];
          if (c.time <= originTime) continue;
          if (side === 'bsl' && c.high > price) {
            return {
              swept: true,
              sweepKind: c.close > price ? 'break' : 'wick',
              sweptTime: c.time,
            };
          }
          if (side === 'ssl' && c.low < price) {
            return {
              swept: true,
              sweepKind: c.close < price ? 'break' : 'wick',
              sweptTime: c.time,
            };
          }
        }
      }
      return { swept: false };
    };

    // 1. Previous Completed Period High / Low (PDH/PDL, PWH/PWL, PMH/PML, P4H H/L, P1H H/L, P15m H/L)
    const prevCompleted = tfCandles[tfCandles.length - 2];
    const curPeriodStart = tfCandles[tfCandles.length - 1].time;
    const { high: highLbl, low: lowLbl } = periodHighLowLabels(tf);

    const bslSweep = checkSweep('bsl', prevCompleted.high, prevCompleted.time, curPeriodStart);
    if (!bslSweep.swept || showSwept) {
      rawLevels.push({
        id: `${tf}:prev:bsl:${prevCompleted.time}`,
        timeframe: tf,
        side: 'bsl',
        kind: 'prev_period',
        label: highLbl,
        price: prevCompleted.high,
        originTime: prevCompleted.time,
        swept: bslSweep.swept,
        sweepKind: bslSweep.sweepKind,
        sweptTime: bslSweep.sweptTime,
        tier: TF_TIER[tf],
      });
    }

    const sslSweep = checkSweep('ssl', prevCompleted.low, prevCompleted.time, curPeriodStart);
    if (!sslSweep.swept || showSwept) {
      rawLevels.push({
        id: `${tf}:prev:ssl:${prevCompleted.time}`,
        timeframe: tf,
        side: 'ssl',
        kind: 'prev_period',
        label: lowLbl,
        price: prevCompleted.low,
        originTime: prevCompleted.time,
        swept: sslSweep.swept,
        sweepKind: sslSweep.sweepKind,
        sweptTime: sslSweep.sweptTime,
        tier: TF_TIER[tf],
      });
    }

    // 2. Most Recent Confirmed Unswept Swing BSL & SSL on this timeframe
    if (tfCandles.length >= swingLen * 2 + 2) {
      const scanFrom = Math.max(swingLen, tfCandles.length - 45);
      let bestSwingBsl: MtfLiquidityLevel | null = null;
      let bestSwingSsl: MtfLiquidityLevel | null = null;

      for (let i = tfCandles.length - 1 - swingLen; i >= scanFrom; i--) {
        const c = tfCandles[i];
        let isSwingH = true;
        let isSwingL = true;
        for (let k = i - swingLen; k <= i + swingLen; k++) {
          if (k === i) continue;
          if (tfCandles[k].high > c.high) isSwingH = false;
          if (tfCandles[k].low < c.low) isSwingL = false;
        }

        if (isSwingH && !bestSwingBsl && Math.abs(c.high - prevCompleted.high) > dedupTol) {
          const sw = checkSweep('bsl', c.high, c.time, c.time + tfSec);
          if (!sw.swept) {
            bestSwingBsl = {
              id: `${tf}:swing:bsl:${c.time}`,
              timeframe: tf,
              side: 'bsl',
              kind: 'swing',
              label: `${tf} BSL`,
              price: c.high,
              originTime: c.time,
              swept: false,
              tier: TF_TIER[tf],
            };
          }
        }

        if (isSwingL && !bestSwingSsl && Math.abs(c.low - prevCompleted.low) > dedupTol) {
          const sw = checkSweep('ssl', c.low, c.time, c.time + tfSec);
          if (!sw.swept) {
            bestSwingSsl = {
              id: `${tf}:swing:ssl:${c.time}`,
              timeframe: tf,
              side: 'ssl',
              kind: 'swing',
              label: `${tf} SSL`,
              price: c.low,
              originTime: c.time,
              swept: false,
              tier: TF_TIER[tf],
            };
          }
        }

        if (bestSwingBsl && bestSwingSsl) break;
      }

      if (bestSwingBsl) rawLevels.push(bestSwingBsl);
      if (bestSwingSsl) rawLevels.push(bestSwingSsl);
    }
  }

  // Deduplicate coinciding price levels (higher timeframe takes precedence and appends confluence TF)
  const deduped: MtfLiquidityLevel[] = [];
  for (const lv of rawLevels) {
    const existing = deduped.find(
      (d) => d.side === lv.side && Math.abs(d.price - lv.price) <= dedupTol
    );
    if (!existing) {
      deduped.push(lv);
    } else if (existing.timeframe !== lv.timeframe && !existing.label.includes(lv.timeframe)) {
      existing.label = `${existing.label}+${lv.timeframe}`;
    }
  }

  return deduped;
}

// ============================================================================
// 8. Liquidity Absorption — Stop-Hunt Sweep Absorption & Passive Limit Walls
// ============================================================================
export interface LiquidityAbsorptionEvent {
  time: number;
  endTime: number;
  side: 'bull' | 'bear'; // 'bull' = sell-side liquidity absorbed (bullish reversal); 'bear' = buy-side absorbed
  kind: 'sweep' | 'climax';
  sweptLevelPrice: number;
  sweptOriginTime: number;
  zoneTop: number;
  zoneBottom: number;
  volRatio: number; // Volume vs 20-bar MA (or range expansion ratio if volume flat)
  wickRatio: number;
  strength: 1 | 2 | 3;
  mitigated: boolean;
}

export interface LiquidityAbsorptionOptions {
  swingLength?: number;
  volMult?: number;
  minWickRatio?: number;
  lookback?: number;
  showMitigated?: boolean;
}

export function calcLiquidityAbsorption(
  candles: Candle[],
  opts: LiquidityAbsorptionOptions = {}
): LiquidityAbsorptionEvent[] {
  const n = candles.length;
  if (n < 24) return [];

  const swingLen = Math.max(2, Math.min(8, Math.round(opts.swingLength ?? 4)));
  const volMult = Math.max(1.0, Math.min(4.0, opts.volMult ?? 1.35));
  const minWickRatio = Math.max(0.2, Math.min(0.8, opts.minWickRatio ?? 0.35));
  const lookback = Math.max(40, opts.lookback ?? 120);
  const showMitigated = opts.showMitigated ?? false;

  // Rolling 20-bar volume SMA & 14-bar ATR (strictly causal)
  const avgVol: number[] = new Array(n).fill(0);
  const atr: number[] = new Array(n).fill(0);
  let vSum = 0;
  let trSum = 0;
  let nonZeroVolCount = 0;

  for (let i = 0; i < n; i++) {
    const c = candles[i];
    if (c.volume > 0) nonZeroVolCount++;
    vSum += c.volume;
    if (i >= 20) vSum -= candles[i - 20].volume;
    avgVol[i] = vSum / Math.min(20, i + 1);

    const prevC = i > 0 ? candles[i - 1].close : c.open;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prevC), Math.abs(c.low - prevC));
    if (i < 14) {
      trSum += tr;
      atr[i] = trSum / (i + 1);
    } else {
      atr[i] = (atr[i - 1] * 13 + tr) / 14;
    }
  }
  const hasRealVolume = nonZeroVolCount > n * 0.5;

  const startIdx = Math.max(swingLen * 2 + 1, n - lookback);
  const lastTime = candles[n - 1].time;

  interface ActiveSwing {
    idx: number;
    time: number;
    price: number;
    consumed: boolean;
  }

  const activeHighs: ActiveSwing[] = [];
  const activeLows: ActiveSwing[] = [];
  const events: LiquidityAbsorptionEvent[] = [];

  // Seed confirmed swings from a bit before startIdx so early bars have resting liquidity pools
  const seedStart = Math.max(swingLen, startIdx - 40);
  const tryRegisterPivot = (pivotIdx: number) => {
    if (pivotIdx < swingLen || pivotIdx + swingLen >= n) return;
    const p = candles[pivotIdx];
    let isH = true;
    let isL = true;
    for (let k = pivotIdx - swingLen; k <= pivotIdx + swingLen; k++) {
      if (k === pivotIdx) continue;
      if (candles[k].high > p.high) isH = false;
      if (candles[k].low < p.low) isL = false;
    }
    if (isH) activeHighs.push({ idx: pivotIdx, time: p.time, price: p.high, consumed: false });
    if (isL) activeLows.push({ idx: pivotIdx, time: p.time, price: p.low, consumed: false });
  };

  for (let pIdx = seedStart; pIdx < startIdx - swingLen; pIdx++) {
    tryRegisterPivot(pIdx);
  }

  for (let i = startIdx; i < n; i++) {
    // Register the pivot that just became confirmed on bar i (zero look-ahead!)
    tryRegisterPivot(i - swingLen);

    const c = candles[i];
    const range = c.high - c.low;
    const localAtr = atr[i - 1] || atr[i];
    if (range <= 0 || localAtr <= 0) continue;

    const bodyTop = Math.max(c.open, c.close);
    const bodyBot = Math.min(c.open, c.close);
    const body = bodyTop - bodyBot;
    const lowerWick = bodyBot - c.low;
    const upperWick = c.high - bodyTop;

    const prevAvgVol = i > 0 ? avgVol[i - 1] : avgVol[i];
    const volRatio =
      hasRealVolume && prevAvgVol > 0 ? c.volume / prevAvgVol : range / Math.max(1e-9, localAtr);

    let detectedOnBar = false;

    // 1A. Bullish Sweep Absorption (sweeps resting SSL swing low, closes back above it)
    if (lowerWick / range >= minWickRatio) {
      for (let s = activeLows.length - 1; s >= Math.max(0, activeLows.length - 12); s--) {
        const sw = activeLows[s];
        if (sw.consumed) continue;
        if (c.close < sw.price) {
          // Clean break through SSL (not absorption)
          sw.consumed = true;
          continue;
        }
        if (c.low < sw.price && c.close >= sw.price) {
          const strongEffort =
            volRatio >= volMult ||
            (lowerWick / range >= Math.max(0.5, minWickRatio + 0.12) && range >= localAtr * 0.9);
          sw.consumed = true;
          if (strongEffort) {
            let mitigated = false;
            let endTime = lastTime;
            for (let j = i + 1; j < n; j++) {
              if (candles[j].close < c.low) {
                mitigated = true;
                endTime = candles[j].time;
                break;
              }
            }
            const score =
              (volRatio >= volMult * 1.4 ? 1 : 0) +
              (lowerWick / range >= 0.55 ? 1 : 0) +
              (c.close > c.open ? 1 : 0);
            const strength: 1 | 2 | 3 = score >= 3 ? 3 : score >= 2 ? 2 : 1;
            events.push({
              time: c.time,
              endTime,
              side: 'bull',
              kind: 'sweep',
              sweptLevelPrice: sw.price,
              sweptOriginTime: sw.time,
              zoneTop: Math.max(sw.price, bodyBot),
              zoneBottom: c.low,
              volRatio,
              wickRatio: lowerWick / range,
              strength,
              mitigated,
            });
            detectedOnBar = true;
            break;
          }
        }
      }
    }

    // 1B. Bearish Sweep Absorption (sweeps resting BSL swing high, closes back below it)
    if (!detectedOnBar && upperWick / range >= minWickRatio) {
      for (let s = activeHighs.length - 1; s >= Math.max(0, activeHighs.length - 12); s--) {
        const sw = activeHighs[s];
        if (sw.consumed) continue;
        if (c.close > sw.price) {
          sw.consumed = true;
          continue;
        }
        if (c.high > sw.price && c.close <= sw.price) {
          const strongEffort =
            volRatio >= volMult ||
            (upperWick / range >= Math.max(0.5, minWickRatio + 0.12) && range >= localAtr * 0.9);
          sw.consumed = true;
          if (strongEffort) {
            let mitigated = false;
            let endTime = lastTime;
            for (let j = i + 1; j < n; j++) {
              if (candles[j].close > c.high) {
                mitigated = true;
                endTime = candles[j].time;
                break;
              }
            }
            const score =
              (volRatio >= volMult * 1.4 ? 1 : 0) +
              (upperWick / range >= 0.55 ? 1 : 0) +
              (c.close < c.open ? 1 : 0);
            const strength: 1 | 2 | 3 = score >= 3 ? 3 : score >= 2 ? 2 : 1;
            events.push({
              time: c.time,
              endTime,
              side: 'bear',
              kind: 'sweep',
              sweptLevelPrice: sw.price,
              sweptOriginTime: sw.time,
              zoneTop: c.high,
              zoneBottom: Math.min(sw.price, bodyTop),
              volRatio,
              wickRatio: upperWick / range,
              strength,
              mitigated,
            });
            detectedOnBar = true;
            break;
          }
        }
      }
    }

    // 2. Passive Limit-Wall Climax Absorption (high effort, compressed body at 10-bar extreme)
    if (!detectedOnBar && volRatio >= volMult * 1.35 && body / range <= 0.38 && range >= localAtr * 0.85) {
      let min10 = Infinity;
      let max10 = -Infinity;
      for (let k = Math.max(0, i - 10); k < i; k++) {
        if (candles[k].low < min10) min10 = candles[k].low;
        if (candles[k].high > max10) max10 = candles[k].high;
      }

      if (c.low <= min10 && lowerWick / range >= Math.max(0.45, minWickRatio)) {
        let mitigated = false;
        let endTime = lastTime;
        for (let j = i + 1; j < n; j++) {
          if (candles[j].close < c.low) {
            mitigated = true;
            endTime = candles[j].time;
            break;
          }
        }
        events.push({
          time: c.time,
          endTime,
          side: 'bull',
          kind: 'climax',
          sweptLevelPrice: min10,
          sweptOriginTime: candles[Math.max(0, i - 5)].time,
          zoneTop: bodyBot,
          zoneBottom: c.low,
          volRatio,
          wickRatio: lowerWick / range,
          strength: volRatio >= volMult * 1.8 ? 3 : 2,
          mitigated,
        });
      } else if (c.high >= max10 && upperWick / range >= Math.max(0.45, minWickRatio)) {
        let mitigated = false;
        let endTime = lastTime;
        for (let j = i + 1; j < n; j++) {
          if (candles[j].close > c.high) {
            mitigated = true;
            endTime = candles[j].time;
            break;
          }
        }
        events.push({
          time: c.time,
          endTime,
          side: 'bear',
          kind: 'climax',
          sweptLevelPrice: max10,
          sweptOriginTime: candles[Math.max(0, i - 5)].time,
          zoneTop: c.high,
          zoneBottom: bodyTop,
          volRatio,
          wickRatio: upperWick / range,
          strength: volRatio >= volMult * 1.8 ? 3 : 2,
          mitigated,
        });
      }
    }
  }

  return (showMitigated ? events : events.filter((e) => !e.mitigated)).slice(-12);
}

// ============================================================================
// 9. W Strategy / Wick Strategy (Cult Traders)
//    Sequence: Liquidity Sweep (or Devil Candle) -> Valid BOS -> FVG Wick ([F]/[BTS]/[EW]) -> OB inside
//    Execution: Retrace into FVG Wick / OB, SL past Wick/OB, TP 1:3RR - 1:5RR
// ============================================================================
export type WStrategyWickKind = 'F' | 'BTS' | 'EW';

export interface DevilCandleLiquidity {
  time: number;
  endTime: number;
  price: number; // No-wick open level (acts as resting liquidity)
  side: 'bull' | 'bear'; // 'bull' = flat bottom (open≈low, SSL below); 'bear' = flat top (open≈high, BSL above)
  swept: boolean;
  sweptTime?: number;
}

export interface WStrategySetup {
  id: string;
  timeframe: Timeframe;
  kind: WStrategyWickKind; // 'F' = Simple FVG Wick, 'BTS' = Same-Zone Buy-to-Sell/STB Wick, 'EW' = Engulfing Wick
  label: string; // e.g. 'F+15m', 'BTS+1H', 'EW+4H'
  side: 'bull' | 'bear';
  sweepTime: number;
  sweepPrice: number;
  sweepWasDevil: boolean;
  bosTime: number;
  bosPrice: number;
  zoneTime: number;
  zoneEndTime: number;
  zoneTop: number; // Outer FVG wick zone top
  zoneBottom: number; // Outer FVG wick zone bottom
  obTop: number; // Refined Order Block inside FVG wick
  obBottom: number;
  entryPrice: number;
  stopLoss: number;
  tp1Price?: number; // Partial TP1 (50% + move SL to BE)
  takeProfit: number;
  rr: number;
  partialRR?: number;
  partialHit?: boolean;
  realizedR?: number;
  entryTime?: number;
  entryBarIdx?: number;
  exitTime?: number;
  outcome?: 'win' | 'partial_win' | 'loss' | 'open';
  triggered: boolean;
  mitigated: boolean;
}

export interface WStrategyOptions {
  timeframe?: Timeframe;
  swingLength?: number;
  tpRR?: number;
  sweepLookback?: number;
  maxWaitBars?: number;
  showDevilCandles?: boolean;
  showMitigated?: boolean;
  requireSweep?: boolean;
  requireBos?: boolean;
  entryMode?: 'edge' | 'mid' | 'ob';
  /** When false (default), Devil Candles act purely as visual liquidity magnets; Swing Sweeps trigger entries (PF 1.87 vs 0.66). */
  allowDevilSweep?: boolean;
  /** Pro win-rate filter: only trigger entries during London+NY Killzone (07:00–17:00 UTC). */
  killzoneOnly?: boolean;
  /** Pro win-rate filter: require entry aligned with EMA 50 trend (combo with Killzone + Partial BE = 63.6% WR, PF 2.56!). */
  requireEma50Trend?: boolean;
  /** Optional filter: Longs only in Discount (<50% of 50-bar range), Shorts only in Premium (>50%). */
  requirePremiumDiscount?: boolean;
  /** Optional filter: trade only [BTS] and [EW] wicks (skip simple [F]). */
  highProbWicksOnly?: boolean;
  /** Pro exit rule: take 50% partial at partialRR (1.5R) & move SL to Breakeven (BE), runner to tpRR (4R). */
  usePartialBe?: boolean;
  partialRR?: number;
}

export interface WStrategyResult {
  setups: WStrategySetup[];
  devilCandles: DevilCandleLiquidity[];
}

export function calcWStrategyCultTraders(
  candles: Candle[],
  opts: WStrategyOptions = {}
): WStrategyResult {
  const n = candles.length;
  if (n < 24) return { setups: [], devilCandles: [] };

  const tf = opts.timeframe ?? '15m';
  const swingLen = Math.max(2, Math.min(6, Math.round(opts.swingLength ?? 3)));
  const tpRR = Math.max(1, Math.min(5, opts.tpRR ?? 3));
  const sweepLookback = Math.max(4, Math.min(40, Math.round(opts.sweepLookback ?? 16)));
  const maxWaitBars = Math.max(6, Math.min(80, Math.round(opts.maxWaitBars ?? 36)));
  const showMitigated = opts.showMitigated ?? false;
  const requireSweep = opts.requireSweep ?? true;
  const requireBos = opts.requireBos ?? true;
  const entryMode = opts.entryMode ?? 'mid';
  const allowDevilSweep = opts.allowDevilSweep ?? false;
  const killzoneOnly = opts.killzoneOnly ?? false;
  const requireEma50Trend = opts.requireEma50Trend ?? false;
  const requirePremiumDiscount = opts.requirePremiumDiscount ?? false;
  const highProbWicksOnly = opts.highProbWicksOnly ?? false;
  const usePartialBe = opts.usePartialBe ?? false;
  const partialRR = Math.max(0.5, Math.min(tpRR, opts.partialRR ?? 1.5));

  // Strictly causal EMA 50 for trend confluence filter
  const ema50: Array<number | null> = new Array(n).fill(null);
  if (n >= 50) {
    const k = 2 / 51;
    let sum = 0;
    for (let i = 0; i < 50; i++) sum += candles[i].close;
    let e = sum / 50;
    ema50[49] = e;
    for (let i = 50; i < n; i++) {
      e = candles[i].close * k + e * (1 - k);
      ema50[i] = e;
    }
  }

  // Strictly causal 14-bar ATR
  const atr: number[] = new Array(n).fill(0);
  let trSum = 0;
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const pc = i > 0 ? candles[i - 1].close : c.open;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
    if (i < 14) {
      trSum += tr;
      atr[i] = trSum / (i + 1);
    } else {
      atr[i] = (atr[i - 1] * 13 + tr) / 14;
    }
  }

  const isInDiscount = (barIdx: number, price: number, side: 'bull' | 'bear') => {
    const start = Math.max(0, barIdx - 50);
    let hi = -Infinity;
    let lo = Infinity;
    for (let k = start; k <= barIdx; k++) {
      if (candles[k].high > hi) hi = candles[k].high;
      if (candles[k].low < lo) lo = candles[k].low;
    }
    const eq = (hi + lo) / 2;
    return side === 'bull' ? price <= eq : price >= eq;
  };

  const trackExec = (
    startIdx: number,
    side: 'bull' | 'bear',
    entryPrice: number,
    stopLoss: number,
    tp1Price: number,
    takeProfit: number
  ) => {
    const isBull = side === 'bull';
    let triggered = false;
    let partialHit = false;
    let entryTime: number | undefined;
    let entryBarIdx: number | undefined;
    let exitTime: number | undefined;
    let outcome: 'win' | 'partial_win' | 'loss' | 'open' | undefined;
    let realizedR: number | undefined;
    let mitigated = false;
    let zoneEndTime = lastTime;

    const waitEnd = Math.min(n - 1, startIdx + maxWaitBars);
    for (let j = startIdx + 1; j < n; j++) {
      const bar = candles[j];
      if (!triggered) {
        if (j > waitEnd) {
          mitigated = true;
          zoneEndTime = candles[waitEnd].time;
          break;
        }
        // Invalidated if price hits final TP without filling limit
        if (isBull ? bar.high >= takeProfit : bar.low <= takeProfit) {
          mitigated = true;
          zoneEndTime = bar.time;
          break;
        }
        if (isBull ? bar.low <= entryPrice : bar.high >= entryPrice) {
          if (killzoneOnly) {
            const hr = new Date(bar.time * 1000).getUTCHours();
            if (hr < 7 || hr > 17) continue; // Only fill during London + NY Killzone (07-17 UTC)
          }
          triggered = true;
          entryTime = bar.time;
          entryBarIdx = j;
          outcome = 'open';
          if (isBull ? bar.low <= stopLoss : bar.high >= stopLoss) {
            outcome = 'loss';
            realizedR = -1;
            exitTime = bar.time;
            mitigated = true;
            zoneEndTime = bar.time;
            break;
          }
        }
      } else {
        if (usePartialBe && !partialHit) {
          if (isBull ? bar.low <= stopLoss : bar.high >= stopLoss) {
            outcome = 'loss';
            realizedR = -1;
            exitTime = bar.time;
            mitigated = true;
            zoneEndTime = bar.time;
            break;
          }
          if (isBull ? bar.high >= tp1Price : bar.low <= tp1Price) {
            partialHit = true;
          }
          if (isBull ? bar.high >= takeProfit : bar.low <= takeProfit) {
            outcome = 'win';
            realizedR = 0.5 * partialRR + 0.5 * tpRR;
            exitTime = bar.time;
            mitigated = true;
            zoneEndTime = bar.time;
            break;
          }
        } else if (usePartialBe && partialHit) {
          if (isBull ? bar.low <= entryPrice : bar.high >= entryPrice) {
            outcome = 'partial_win';
            realizedR = 0.5 * partialRR;
            exitTime = bar.time;
            mitigated = true;
            zoneEndTime = bar.time;
            break;
          }
          if (isBull ? bar.high >= takeProfit : bar.low <= takeProfit) {
            outcome = 'win';
            realizedR = 0.5 * partialRR + 0.5 * tpRR;
            exitTime = bar.time;
            mitigated = true;
            zoneEndTime = bar.time;
            break;
          }
        } else {
          if (isBull ? bar.low <= stopLoss : bar.high >= stopLoss) {
            outcome = 'loss';
            realizedR = -1;
            exitTime = bar.time;
            mitigated = true;
            zoneEndTime = bar.time;
            break;
          }
          if (isBull ? bar.high >= takeProfit : bar.low <= takeProfit) {
            outcome = 'win';
            realizedR = tpRR;
            exitTime = bar.time;
            mitigated = true;
            zoneEndTime = bar.time;
            break;
          }
        }
      }
    }
    return { triggered, partialHit, entryTime, entryBarIdx, exitTime, outcome, realizedR, mitigated, zoneEndTime };
  };

  const lastTime = candles[n - 1].time;

  interface SwingRef {
    idx: number;
    time: number;
    price: number;
    swept: boolean;
    broken: boolean;
  }

  const swingHighs: SwingRef[] = [];
  const swingLows: SwingRef[] = [];
  const devilCandles: DevilCandleLiquidity[] = [];
  const allSetups: WStrategySetup[] = [];

  let lastBullSweep: { idx: number; time: number; price: number; isDevil: boolean } | null = null;
  let lastBearSweep: { idx: number; time: number; price: number; isDevil: boolean } | null = null;
  let lastBullBos: { idx: number; time: number; price: number } | null = null;
  let lastBearBos: { idx: number; time: number; price: number } | null = null;
  const usedBosTimes = new Set<number>();

  const registerPivot = (pIdx: number) => {
    if (pIdx < swingLen || pIdx + swingLen >= n) return;
    const p = candles[pIdx];
    let isH = true;
    let isL = true;
    for (let k = pIdx - swingLen; k <= pIdx + swingLen; k++) {
      if (k === pIdx) continue;
      if (candles[k].high > p.high) isH = false;
      if (candles[k].low < p.low) isL = false;
    }
    if (isH) swingHighs.push({ idx: pIdx, time: p.time, price: p.high, swept: false, broken: false });
    if (isL) swingLows.push({ idx: pIdx, time: p.time, price: p.low, swept: false, broken: false });
  };

  for (let i = swingLen * 2; i < n; i++) {
    // Confirm pivot strictly at bar i (zero look-ahead)
    registerPivot(i - swingLen);

    const c = candles[i];
    const range = c.high - c.low;
    const localAtr = i > 0 ? atr[i - 1] : atr[i];
    if (range <= 0 || localAtr <= 0) continue;

    const bodyTop = Math.max(c.open, c.close);
    const bodyBot = Math.min(c.open, c.close);
    const body = bodyTop - bodyBot;
    const lowerWick = bodyBot - c.low;
    const upperWick = c.high - bodyTop;

    // 1. Track Devil Candles (candle with virtually no wick = liquidity magnet)
    if (range >= localAtr * 0.45 && body / range >= 0.65) {
      if (c.close > c.open && lowerWick / range <= 0.06) {
        devilCandles.push({
          time: c.time,
          endTime: lastTime,
          price: c.low,
          side: 'bull',
          swept: false,
        });
      } else if (c.close < c.open && upperWick / range <= 0.06) {
        devilCandles.push({
          time: c.time,
          endTime: lastTime,
          price: c.high,
          side: 'bear',
          swept: false,
        });
      }
    }

    // 2. Check Liquidity Sweeps (recent swing H/L or Devil Candle)
    for (let s = swingLows.length - 1; s >= Math.max(0, swingLows.length - 10); s--) {
      const sw = swingLows[s];
      if (sw.swept) continue;
      if (c.low < sw.price) {
        sw.swept = true;
        if (c.close >= sw.price) {
          lastBullSweep = { idx: i, time: c.time, price: sw.price, isDevil: false };
        }
      }
    }
    for (let s = swingHighs.length - 1; s >= Math.max(0, swingHighs.length - 10); s--) {
      const sw = swingHighs[s];
      if (sw.swept) continue;
      if (c.high > sw.price) {
        sw.swept = true;
        if (c.close <= sw.price) {
          lastBearSweep = { idx: i, time: c.time, price: sw.price, isDevil: false };
        }
      }
    }

    // Check Devil Candle liquidity sweeps
    for (let d = devilCandles.length - 1; d >= Math.max(0, devilCandles.length - 20); d--) {
      const dc = devilCandles[d];
      if (dc.swept || dc.time === c.time) continue;
      if (dc.side === 'bull' && c.low < dc.price) {
        dc.swept = true;
        dc.sweptTime = c.time;
        dc.endTime = c.time;
        if (allowDevilSweep && c.close >= dc.price) {
          lastBullSweep = { idx: i, time: c.time, price: dc.price, isDevil: true };
        }
      } else if (dc.side === 'bear' && c.high > dc.price) {
        dc.swept = true;
        dc.sweptTime = c.time;
        dc.endTime = c.time;
        if (allowDevilSweep && c.close <= dc.price) {
          lastBearSweep = { idx: i, time: c.time, price: dc.price, isDevil: true };
        }
      }
    }

    // 3. Check Valid Break of Structure (BOS — candle close past recent swing H/L)
    for (let s = swingHighs.length - 1; s >= Math.max(0, swingHighs.length - 6); s--) {
      const sw = swingHighs[s];
      if (!sw.broken && c.close > sw.price) {
        sw.broken = true;
        lastBullBos = { idx: i, time: c.time, price: sw.price };
        break;
      }
    }
    for (let s = swingLows.length - 1; s >= Math.max(0, swingLows.length - 6); s--) {
      const sw = swingLows[s];
      if (!sw.broken && c.close < sw.price) {
        sw.broken = true;
        lastBearBos = { idx: i, time: c.time, price: sw.price };
        break;
      }
    }

    // 4. Detect 3 Wick Types ([F] Simple FVG Wick, [BTS] Same-Zone Opposing Wicks, [EW] Engulfing Wick)
    if (i < 3) continue;
    const c0 = candles[i - 2];
    const c1 = candles[i - 1];
    const c2 = candles[i];
    const prevRange = c1.high - c1.low;
    const c1BodyTop = Math.max(c1.open, c1.close);
    const c1BodyBot = Math.min(c1.open, c1.close);
    const c1Body = c1BodyTop - c1BodyBot;
    const c0BodyTop = Math.max(c0.open, c0.close);
    const c0BodyBot = Math.min(c0.open, c0.close);

    // Bullish displacement leg
    const bullGap = c2.low - c0.high;
    const hasBullFvg = bullGap > localAtr * 0.16;
    const isBullBts =
      c0.close < c0.open &&
      c1.close > c1.open &&
      Math.max(c0.low, c1.low) <= Math.min(c0BodyBot, c1BodyBot) + localAtr * 0.25 &&
      c1.close > c0BodyTop;
    const isBullEw =
      c1.close > c1.open &&
      c1Body > Math.abs(c0.close - c0.open) &&
      c1BodyTop > c0BodyTop &&
      c1BodyBot <= c0BodyBot + localAtr * 0.1 &&
      prevRange > 0 &&
      (c1BodyBot - c1.low) / prevRange >= 0.2;

    const bullSweepOk =
      !requireSweep || (lastBullSweep != null && i - lastBullSweep.idx <= sweepLookback);
    const bullBosOk =
      !requireBos ||
      (lastBullBos != null &&
        i - lastBullBos.idx <= 8 &&
        (!requireSweep || !lastBullSweep || lastBullBos.idx >= lastBullSweep.idx));

    if (bullSweepOk && bullBosOk && (hasBullFvg || isBullBts || isBullEw)) {
      const bosKey = lastBullBos?.time ?? c2.time;
      if (!usedBosTimes.has(bosKey)) {
        const kind: WStrategyWickKind = isBullBts ? 'BTS' : isBullEw ? 'EW' : 'F';
        if (highProbWicksOnly && kind === 'F') continue;
        // Locate refined Order Block (OB) inside/bordering the FVG wick
        let obCandle = c0;
        for (let k = i - 1; k >= Math.max(0, i - 4); k--) {
          if (candles[k].close < candles[k].open) {
            obCandle = candles[k];
            break;
          }
        }
        const zoneTop = hasBullFvg ? Math.max(c2.low, c0.high) : Math.max(c1BodyBot, obCandle.high);
        const zoneBottom = Math.min(obCandle.low, c1.low, c0.low);
        const obTop = Math.min(zoneTop, Math.max(obCandle.open, obCandle.close));
        const obBottom = Math.max(zoneBottom, obCandle.low);
        const riskEst = Math.max(localAtr * 0.25, zoneTop - zoneBottom);

        if (riskEst > 0 && riskEst <= localAtr * 3.8 && zoneTop > zoneBottom) {
          const entryPrice =
            entryMode === 'ob'
              ? (obTop + obBottom) / 2
              : entryMode === 'edge'
              ? zoneTop
              : (zoneTop + zoneBottom) / 2;
          const stopLoss = zoneBottom - localAtr * 0.12;
          const risk = entryPrice - stopLoss;
          const emaOk = !requireEma50Trend || (ema50[i] != null && entryPrice > ema50[i]!);
          const pdOk = !requirePremiumDiscount || isInDiscount(i, entryPrice, 'bull');
          if (risk > localAtr * 0.12 && emaOk && pdOk) {
            const tp1Price = entryPrice + risk * partialRR;
            const takeProfit = entryPrice + risk * tpRR;
            const exec = trackExec(i, 'bull', entryPrice, stopLoss, tp1Price, takeProfit);

            usedBosTimes.add(bosKey);
            allSetups.push({
              id: `w_${c2.time}_bull`,
              timeframe: tf,
              kind,
              label: `${kind}+${tf}`,
              side: 'bull',
              sweepTime: lastBullSweep?.time ?? c0.time,
              sweepPrice: lastBullSweep?.price ?? c0.low,
              sweepWasDevil: Boolean(lastBullSweep?.isDevil),
              bosTime: lastBullBos?.time ?? c2.time,
              bosPrice: lastBullBos?.price ?? c2.high,
              zoneTime: c1.time,
              zoneEndTime: exec.zoneEndTime,
              zoneTop,
              zoneBottom,
              obTop: obTop > obBottom ? obTop : zoneTop,
              obBottom: obTop > obBottom ? obBottom : zoneBottom,
              entryPrice,
              stopLoss,
              tp1Price: usePartialBe ? tp1Price : undefined,
              takeProfit,
              rr: tpRR,
              partialRR: usePartialBe ? partialRR : undefined,
              partialHit: exec.partialHit,
              realizedR: exec.realizedR,
              entryTime: exec.entryTime,
              entryBarIdx: exec.entryBarIdx,
              exitTime: exec.exitTime,
              outcome: exec.outcome,
              triggered: exec.triggered,
              mitigated: exec.mitigated,
            });
          }
        }
      }
    }

    // Bearish displacement leg
    const bearGap = c0.low - c2.high;
    const hasBearFvg = bearGap > localAtr * 0.16;
    const isBearBts =
      c0.close > c0.open &&
      c1.close < c1.open &&
      Math.min(c0.high, c1.high) >= Math.max(c0BodyTop, c1BodyTop) - localAtr * 0.25 &&
      c1.close < c0BodyBot;
    const isBearEw =
      c1.close < c1.open &&
      c1Body > Math.abs(c0.close - c0.open) &&
      c1BodyBot < c0BodyBot &&
      c1BodyTop >= c0BodyTop - localAtr * 0.1 &&
      prevRange > 0 &&
      (c1.high - c1BodyTop) / prevRange >= 0.2;

    const bearSweepOk =
      !requireSweep || (lastBearSweep != null && i - lastBearSweep.idx <= sweepLookback);
    const bearBosOk =
      !requireBos ||
      (lastBearBos != null &&
        i - lastBearBos.idx <= 8 &&
        (!requireSweep || !lastBearSweep || lastBearBos.idx >= lastBearSweep.idx));

    if (bearSweepOk && bearBosOk && (hasBearFvg || isBearBts || isBearEw)) {
      const bosKey = lastBearBos?.time ?? c2.time;
      if (!usedBosTimes.has(bosKey)) {
        const kind: WStrategyWickKind = isBearBts ? 'BTS' : isBearEw ? 'EW' : 'F';
        if (highProbWicksOnly && kind === 'F') continue;
        let obCandle = c0;
        for (let k = i - 1; k >= Math.max(0, i - 4); k--) {
          if (candles[k].close > candles[k].open) {
            obCandle = candles[k];
            break;
          }
        }
        const zoneTop = Math.max(obCandle.high, c1.high, c0.high);
        const zoneBottom = hasBearFvg ? Math.min(c2.high, c0.low) : Math.min(c1BodyTop, obCandle.low);
        const obTop = Math.min(zoneTop, obCandle.high);
        const obBottom = Math.max(zoneBottom, Math.min(obCandle.open, obCandle.close));
        const riskEst = Math.max(localAtr * 0.25, zoneTop - zoneBottom);

        if (riskEst > 0 && riskEst <= localAtr * 3.8 && zoneTop > zoneBottom) {
          const entryPrice =
            entryMode === 'ob'
              ? (obTop + obBottom) / 2
              : entryMode === 'edge'
              ? zoneBottom
              : (zoneTop + zoneBottom) / 2;
          const stopLoss = zoneTop + localAtr * 0.12;
          const risk = stopLoss - entryPrice;
          const emaOk = !requireEma50Trend || (ema50[i] != null && entryPrice < ema50[i]!);
          const pdOk = !requirePremiumDiscount || isInDiscount(i, entryPrice, 'bear');
          if (risk > localAtr * 0.12 && emaOk && pdOk) {
            const tp1Price = entryPrice - risk * partialRR;
            const takeProfit = entryPrice - risk * tpRR;
            const exec = trackExec(i, 'bear', entryPrice, stopLoss, tp1Price, takeProfit);

            usedBosTimes.add(bosKey);
            allSetups.push({
              id: `w_${c2.time}_bear`,
              timeframe: tf,
              kind,
              label: `${kind}+${tf}`,
              side: 'bear',
              sweepTime: lastBearSweep?.time ?? c0.time,
              sweepPrice: lastBearSweep?.price ?? c0.high,
              sweepWasDevil: Boolean(lastBearSweep?.isDevil),
              bosTime: lastBearBos?.time ?? c2.time,
              bosPrice: lastBearBos?.price ?? c2.low,
              zoneTime: c1.time,
              zoneEndTime: exec.zoneEndTime,
              zoneTop,
              zoneBottom,
              obTop: obTop > obBottom ? obTop : zoneTop,
              obBottom: obTop > obBottom ? obBottom : zoneBottom,
              entryPrice,
              stopLoss,
              tp1Price: usePartialBe ? tp1Price : undefined,
              takeProfit,
              rr: tpRR,
              partialRR: usePartialBe ? partialRR : undefined,
              partialHit: exec.partialHit,
              realizedR: exec.realizedR,
              entryTime: exec.entryTime,
              entryBarIdx: exec.entryBarIdx,
              exitTime: exec.exitTime,
              outcome: exec.outcome,
              triggered: exec.triggered,
              mitigated: exec.mitigated,
            });
          }
        }
      }
    }
  }

  return {
    setups: showMitigated ? allSetups : allSetups.filter((s) => !s.mitigated),
    devilCandles: devilCandles.filter((d) => !d.swept).slice(-10),
  };
}
