import { Candle, SymbolId, Timeframe } from '../../data/types';
import { TIMEFRAME_SECONDS } from '../../data/instruments';
import { aggregateCandlesByTimeframe } from '../../data/replayHelpers';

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
      // Strictly clamp to replay/current timestamp (zero look-ahead) without O(n) copy when already <= lastChartTime
      if (provided[provided.length - 1].time <= lastChartTime) {
        tfCandles = provided;
      } else {
        let lo = 0;
        let hi = provided.length - 1;
        let end = -1;
        while (lo <= hi) {
          const mid = (lo + hi) >>> 1;
          if (provided[mid].time <= lastChartTime) {
            end = mid;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }
        tfCandles = end >= 0 ? provided.slice(0, end + 1) : [];
      }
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

        const nextPeriodStart = tfCandles[i + 1]?.time ?? c.time + tfSec;
        if (isSwingH && !bestSwingBsl && Math.abs(c.high - prevCompleted.high) > dedupTol) {
          const sw = checkSweep('bsl', c.high, c.time, nextPeriodStart);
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
          const sw = checkSweep('ssl', c.low, c.time, nextPeriodStart);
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

