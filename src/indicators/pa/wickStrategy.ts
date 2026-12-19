import { Candle } from '../../data/types';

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

