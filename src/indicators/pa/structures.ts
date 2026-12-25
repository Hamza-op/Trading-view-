import { Candle } from '../../data/types';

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
  const safeSwing = Math.max(1, Math.round(swingLen));
  const n = candles.length;
  if (n < safeSwing * 2 + 3) return [];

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

  for (let i = safeSwing; i < n - safeSwing; i++) {
    const prev = candles[i - 1];
    const curr = candles[i];
    const next = candles[i + 1];
    const bodyTop = Math.max(curr.open, curr.close);
    const bodyBot = Math.min(curr.open, curr.close);

    // Local structural A-shape (Resistance): bull->bear body turn at local high
    let isLocalHigh = true;
    let isLocalLow = true;
    for (let k = i - safeSwing; k <= i + safeSwing; k++) {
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
          let brokeLower = false;
          for (let k = p.idx + 1; k < n; k++) {
            if (candles[k].close < midLow.wickExtreme) {
              brokeLower = true;
              break;
            }
          }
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
          let brokeHigher = false;
          for (let k = p.idx + 1; k < n; k++) {
            if (candles[k].close > midHigh.wickExtreme) {
              brokeHigher = true;
              break;
            }
          }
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
    if (avgRange > 0 && bullGap > avgRange * 0.28) {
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
    if (avgRange > 0 && bearGap > avgRange * 0.28) {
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
  const rangeStartIdx = Math.max(0, n - 60);
  let hi = -Infinity;
  let lo = Infinity;
  for (let i = rangeStartIdx; i < n; i++) {
    const c = candles[i];
    if (c.high > hi) hi = c.high;
    if (c.low < lo) lo = c.low;
  }

  const dealingRange: SmcDealingRange | null =
    hi > lo
      ? {
          startTime: candles[rangeStartIdx].time,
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
  const winStart = Math.max(0, n - 48);
  let hiIdx = winStart;
  let loIdx = winStart;
  for (let i = winStart + 1; i < n; i++) {
    if (candles[i].high > candles[hiIdx].high) hiIdx = i;
    if (candles[i].low < candles[loIdx].low) loIdx = i;
  }

  let oteZone: IctOteZone | null = null;
  const hiPrice = candles[hiIdx].high;
  const loPrice = candles[loIdx].low;
  const span = hiPrice - loPrice;
  if (span > avgRange * 1.2 && hiIdx !== loIdx) {
    if (loIdx < hiIdx) {
      // Bullish impulse leg (low -> high): OTE retracement sits in Discount below 50%
      oteZone = {
        startTime: candles[hiIdx].time,
        endTime: candles[n - 1].time,
        direction: 'bull',
        level618: hiPrice - span * 0.618,
        level705: hiPrice - span * 0.705,
        level790: hiPrice - span * 0.79,
      };
    } else {
      // Bearish impulse leg (high -> low): OTE retracement sits in Premium above 50%
      oteZone = {
        startTime: candles[loIdx].time,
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
    if (refRange <= 0 || avgR <= 0 || refRange < avgR * minRangeMult) continue;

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
  const safeSwing = Math.max(1, Math.round(swingLen));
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
  const startIdx = Math.max(safeSwing, n - 110);

  for (let i = startIdx; i < n - safeSwing; i++) {
    let isH = true;
    let isL = true;
    for (let k = i - safeSwing; k <= i + safeSwing; k++) {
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

