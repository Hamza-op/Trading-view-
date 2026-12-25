import { Candle, Timeframe } from '../../data/types';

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
  const usedBosTimes = new Set<string>();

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
      const bosKey = `bull:${lastBullBos?.time ?? c2.time}`;
      const kind: WStrategyWickKind = isBullBts ? 'BTS' : isBullEw ? 'EW' : 'F';
      if (!usedBosTimes.has(bosKey) && !(highProbWicksOnly && kind === 'F')) {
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
        const rawObTop = Math.min(zoneTop, Math.max(obCandle.open, obCandle.close));
        const rawObBottom = Math.max(zoneBottom, obCandle.low);
        const resolvedObTop = rawObTop > rawObBottom ? rawObTop : zoneTop;
        const resolvedObBottom = rawObTop > rawObBottom ? rawObBottom : zoneBottom;
        const riskEst = Math.max(localAtr * 0.25, zoneTop - zoneBottom);

        if (riskEst > 0 && riskEst <= localAtr * 3.8 && zoneTop > zoneBottom) {
          const entryPrice =
            entryMode === 'ob'
              ? (resolvedObTop + resolvedObBottom) / 2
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
              obTop: resolvedObTop,
              obBottom: resolvedObBottom,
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
      const bosKey = `bear:${lastBearBos?.time ?? c2.time}`;
      const kind: WStrategyWickKind = isBearBts ? 'BTS' : isBearEw ? 'EW' : 'F';
      if (!usedBosTimes.has(bosKey) && !(highProbWicksOnly && kind === 'F')) {
        let obCandle = c0;
        for (let k = i - 1; k >= Math.max(0, i - 4); k--) {
          if (candles[k].close > candles[k].open) {
            obCandle = candles[k];
            break;
          }
        }
        const zoneTop = Math.max(obCandle.high, c1.high, c0.high);
        const zoneBottom = hasBearFvg ? Math.min(c2.high, c0.low) : Math.min(c1BodyTop, obCandle.low);
        const rawObTop = Math.min(zoneTop, obCandle.high);
        const rawObBottom = Math.max(zoneBottom, Math.min(obCandle.open, obCandle.close));
        const resolvedObTop = rawObTop > rawObBottom ? rawObTop : zoneTop;
        const resolvedObBottom = rawObTop > rawObBottom ? rawObBottom : zoneBottom;
        const riskEst = Math.max(localAtr * 0.25, zoneTop - zoneBottom);

        if (riskEst > 0 && riskEst <= localAtr * 3.8 && zoneTop > zoneBottom) {
          const entryPrice =
            entryMode === 'ob'
              ? (resolvedObTop + resolvedObBottom) / 2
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
              obTop: resolvedObTop,
              obBottom: resolvedObBottom,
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
