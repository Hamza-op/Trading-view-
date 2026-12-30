import { Candle, SymbolId, Timeframe } from '../../data/types';
import { calcATR } from '../calculations';
import { syncHtfCandlesWithLtf } from './msnrKeyLevels';

export interface EqualLiquidityLine {
  id: string;
  side: 'bear' | 'bull'; // bear = EQH (sell-side/above), bull = EQL (buy-side/below)
  price: number;
  startTime: number;
  secondTime: number;
  sameColor: boolean; // Lecture 9: same color + same structure = high-probability must-kill
  label: string;
}

export interface StopHuntLiquidityEvent {
  id: string;
  side: 'bull' | 'bear'; // bull = swept low + bullish MSS -> protected low; bear = swept high + bearish MSS -> protected high
  sweepTime: number;
  sweepPrice: number;
  mssTime: number;
  wickOnlySweep: boolean; // Lecture 9: wick-only sweep is stronger than body close sweep
  label: string;
}

export interface IdmVoidLiquidity {
  id: string;
  side: 'bull' | 'bear'; // Origin low of bull displacement or origin high of bear displacement
  price: number;
  startTime: number;
  label: string;
}

export interface HtfCrtLevel {
  id: string;
  timeframe: Timeframe; // Strictly 4H, 1D, 1W (Lecture 9: never below 4H)
  bias: 'bull' | 'bear';
  crtHigh: number;
  crtLow: number;
  targetPrice: number; // CRT High for bull CRT, CRT Low for bear CRT
  originTime: number;
  fvgConfirmed: boolean; // Lecture 12: CRT rejecting off FVG is 100% confirmed
  label: string;
}

export interface AuraLiquidityCrtResult {
  equalPools: EqualLiquidityLine[];
  stopHunts: StopHuntLiquidityEvent[];
  idmVoids: IdmVoidLiquidity[];
  crtLevels: HtfCrtLevel[];
}

export interface AuraLiquidityCrtOptions {
  showEqhEql?: boolean;
  showStopHunt?: boolean;
  showIdmVoid?: boolean;
  showHtfCrt?: boolean;
  swingLength?: number;
}

const TF_RANK: Record<Timeframe, number> = {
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

function candleBodyRatio(c: Candle): number {
  const rng = Math.max(1e-9, c.high - c.low);
  return Math.abs(c.close - c.open) / rng;
}

/**
 * Strictly causal Aura Forex Liquidity & HTF CRT Engine (Lectures 9 & 12):
 *   1. EQH / EQL — Same-structure equal highs/lows (same-color flagged ★)
 *   2. SH Liq (X) — Liquidity sweep + body-to-body MSS (wick-only sweep flagged ★; >= 15m only)
 *   3. IDM Liquidity — Displacement origin with zero internal pullback swings
 *   4. HSL / HTF CRT — 4H / 1D / 1W CRT highs & lows + Lecture 12 FVG confirmation/invalidation
 */
export function calcAuraLiquidityAndCrt(input: {
  symbol: SymbolId;
  activeTimeframe: Timeframe;
  activeCandles: Candle[];
  htfCandlesByTf: Partial<Record<Timeframe, Candle[]>>;
  options: AuraLiquidityCrtOptions;
}): AuraLiquidityCrtResult {
  const { symbol, activeTimeframe, activeCandles, htfCandlesByTf, options } = input;
  const n = activeCandles.length;
  if (n < 12) {
    return { equalPools: [], stopHunts: [], idmVoids: [], crtLevels: [] };
  }

  const showEqhEql = options.showEqhEql !== false;
  const showStopHunt = options.showStopHunt !== false;
  const showIdmVoid = options.showIdmVoid !== false;
  const showHtfCrt = options.showHtfCrt !== false;
  const swLen = Math.max(2, Math.min(6, Math.round(options.swingLength ?? 3)));

  const atrArr = calcATR(activeCandles, Math.min(14, Math.max(2, n - 2)));
  const lastAtr = atrArr[n - 1];
  const lastClose = activeCandles[n - 1].close;
  const refAtr =
    lastAtr != null && Number.isFinite(lastAtr) && lastAtr > 0
      ? lastAtr
      : Math.max(Math.abs(lastClose) * 0.001, 1e-6);

  // Confirm causal swings up to n - 1 - swLen
  interface SwingPt {
    idx: number;
    confirmIdx: number;
    time: number;
    price: number;
    closePrice: number;
    isHigh: boolean;
  }
  const swings: SwingPt[] = [];
  const scanStart = Math.max(swLen, n - 220);
  for (let i = scanStart; i < n - swLen; i++) {
    const ci = activeCandles[i];
    let isH = true;
    let isL = true;
    for (let k = i - swLen; k <= i + swLen; k++) {
      if (k === i) continue;
      if (activeCandles[k].high >= ci.high) isH = false;
      if (activeCandles[k].low <= ci.low) isL = false;
      if (!isH && !isL) break;
    }
    if (isH) {
      swings.push({
        idx: i,
        confirmIdx: i + swLen,
        time: ci.time,
        price: ci.high,
        closePrice: ci.close,
        isHigh: true,
      });
    }
    if (isL) {
      swings.push({
        idx: i,
        confirmIdx: i + swLen,
        time: ci.time,
        price: ci.low,
        closePrice: ci.close,
        isHigh: false,
      });
    }
  }

  // 1. EQH / EQL (Lecture 9: same candlestick structure + preferably same color, unswept)
  const equalPools: EqualLiquidityLine[] = [];
  if (showEqhEql) {
    const eqTol = Math.max(refAtr * 0.14, Math.abs(lastClose) * 0.00025);
    const highs = swings.filter((s) => s.isHigh);
    const lows = swings.filter((s) => !s.isHigh);

    const checkSide = (list: SwingPt[], side: 'bear' | 'bull') => {
      for (let b = list.length - 1; b >= 1; b--) {
        const p2 = list[b];
        for (let a = b - 1; a >= Math.max(0, b - 5); a--) {
          const p1 = list[a];
          if (p2.idx - p1.idx < 3 || p2.idx - p1.idx > 75) continue;
          if (Math.abs(p2.price - p1.price) > eqTol) continue;

          // Lecture 9: Require matching candlestick body/wick structure
          const c1 = activeCandles[p1.idx];
          const c2 = activeCandles[p2.idx];
          if (Math.abs(candleBodyRatio(c1) - candleBodyRatio(c2)) > 0.35) continue;

          const levelPrice = side === 'bear' ? Math.max(p1.price, p2.price) : Math.min(p1.price, p2.price);
          // Must remain unswept since p2
          let swept = false;
          for (let j = p2.idx + 1; j < n; j++) {
            if (side === 'bear' ? activeCandles[j].high > levelPrice : activeCandles[j].low < levelPrice) {
              swept = true;
              break;
            }
          }
          if (swept) continue;

          const sameColor = (c1.close >= c1.open) === (c2.close >= c2.open);
          equalPools.push({
            id: `${side === 'bear' ? 'EQH' : 'EQL'}_${p1.idx}_${p2.idx}`,
            side,
            price: levelPrice,
            startTime: p1.time,
            secondTime: p2.time,
            sameColor,
            label: `${side === 'bear' ? 'EQH' : 'EQL'}${sameColor ? '★' : ''}`,
          });
          break;
        }
        if (equalPools.filter((e) => e.side === side).length >= 2) break;
      }
    };

    checkSide(highs, 'bear');
    checkSide(lows, 'bull');
  }

  // 2. SH Liq (X) — Stop Hunt Liquidity (Lecture 9: >= 15m only, sweep + body-to-body MSS)
  const stopHunts: StopHuntLiquidityEvent[] = [];
  if (showStopHunt && (TF_RANK[activeTimeframe] ?? 0) >= TF_RANK['15m']) {
    const highs = swings.filter((s) => s.isHigh);
    const lows = swings.filter((s) => !s.isHigh);

    // Bearish SH Liq: sweeps prior swing high -> body-to-body MSS below intervening swing low close
    for (let s = highs.length - 1; s >= 0 && stopHunts.length < 4; s--) {
      const sh = highs[s];
      let sweepIdx = -1;
      for (let j = sh.confirmIdx + 1; j < n; j++) {
        if (activeCandles[j].high > sh.price) {
          sweepIdx = j;
          break;
        }
      }
      if (sweepIdx < 0 || n - 1 - sweepIdx > 80) continue;

      const sweepBar = activeCandles[sweepIdx];
      const wickOnly = sweepBar.close <= sh.price;

      // Nearest prior swing low body close before sweep
      const refLow = [...lows].reverse().find((l) => l.idx < sweepIdx && l.idx > sh.idx - 25);
      if (!refLow) continue;

      let mssIdx = -1;
      for (let j = sweepIdx + 1; j < Math.min(n, sweepIdx + 18); j++) {
        if (activeCandles[j].close < refLow.closePrice) {
          mssIdx = j;
          break;
        }
      }
      if (mssIdx < 0) continue;

      stopHunts.push({
        id: `SH_BEAR_${sweepIdx}`,
        side: 'bear',
        sweepTime: sweepBar.time,
        sweepPrice: sweepBar.high,
        mssTime: activeCandles[mssIdx].time,
        wickOnlySweep: wickOnly,
        label: wickOnly ? 'SH X★' : 'SH X',
      });
    }

    // Bullish SH Liq: sweeps prior swing low -> body-to-body MSS above intervening swing high close
    for (let s = lows.length - 1; s >= 0 && stopHunts.filter((x) => x.side === 'bull').length < 3; s--) {
      const sl = lows[s];
      let sweepIdx = -1;
      for (let j = sl.confirmIdx + 1; j < n; j++) {
        if (activeCandles[j].low < sl.price) {
          sweepIdx = j;
          break;
        }
      }
      if (sweepIdx < 0 || n - 1 - sweepIdx > 80) continue;

      const sweepBar = activeCandles[sweepIdx];
      const wickOnly = sweepBar.close >= sl.price;

      const refHigh = [...highs].reverse().find((h) => h.idx < sweepIdx && h.idx > sl.idx - 25);
      if (!refHigh) continue;

      let mssIdx = -1;
      for (let j = sweepIdx + 1; j < Math.min(n, sweepIdx + 18); j++) {
        if (activeCandles[j].close > refHigh.closePrice) {
          mssIdx = j;
          break;
        }
      }
      if (mssIdx < 0) continue;

      stopHunts.push({
        id: `SH_BULL_${sweepIdx}`,
        side: 'bull',
        sweepTime: sweepBar.time,
        sweepPrice: sweepBar.low,
        mssTime: activeCandles[mssIdx].time,
        wickOnlySweep: wickOnly,
        label: wickOnly ? 'SH X★' : 'SH X',
      });
    }
  }

  // 3. IDM Liquidity / Liquidity Void (Lecture 9: clean displacement run >= 3 bars with zero internal pullback)
  const idmVoids: IdmVoidLiquidity[] = [];
  if (showIdmVoid) {
    const startIdx = Math.max(2, n - 100);
    for (let i = n - 4; i >= startIdx && idmVoids.length < 2; i--) {
      // Check 4-bar clean bullish displacement (monotonically rising lows, strong move >= 2.2 ATR, no internal pullback)
      const bullRun =
        activeCandles[i + 1].close > activeCandles[i + 1].open &&
        activeCandles[i + 2].close > activeCandles[i + 2].open &&
        activeCandles[i + 3].close > activeCandles[i + 3].open &&
        activeCandles[i + 2].low >= activeCandles[i + 1].low &&
        activeCandles[i + 3].low >= activeCandles[i + 2].low &&
        activeCandles[i + 3].close - activeCandles[i].low >= refAtr * 2.2;

      if (bullRun && !idmVoids.some((v) => v.side === 'bull')) {
        const originLow = Math.min(activeCandles[i].low, activeCandles[i + 1].low);
        let swept = false;
        for (let j = i + 4; j < n; j++) {
          if (activeCandles[j].low <= originLow) {
            swept = true;
            break;
          }
        }
        if (!swept) {
          idmVoids.push({
            id: `IDM_VOID_BULL_${i}`,
            side: 'bull',
            price: originLow,
            startTime: activeCandles[i].time,
            label: 'IDM LIQ',
          });
        }
      }

      const bearRun =
        activeCandles[i + 1].close < activeCandles[i + 1].open &&
        activeCandles[i + 2].close < activeCandles[i + 2].open &&
        activeCandles[i + 3].close < activeCandles[i + 3].open &&
        activeCandles[i + 2].high <= activeCandles[i + 1].high &&
        activeCandles[i + 3].high <= activeCandles[i + 2].high &&
        activeCandles[i].high - activeCandles[i + 3].close >= refAtr * 2.2;

      if (bearRun && !idmVoids.some((v) => v.side === 'bear')) {
        const originHigh = Math.max(activeCandles[i].high, activeCandles[i + 1].high);
        let swept = false;
        for (let j = i + 4; j < n; j++) {
          if (activeCandles[j].high >= originHigh) {
            swept = true;
            break;
          }
        }
        if (!swept) {
          idmVoids.push({
            id: `IDM_VOID_BEAR_${i}`,
            side: 'bear',
            price: originHigh,
            startTime: activeCandles[i].time,
            label: 'IDM LIQ',
          });
        }
      }
    }
  }

  // 4. HSL / HTF CRT (Lectures 9 & 12: strictly 4H, 1D, 1W — never below 4H! + FVG confirmation)
  const crtLevels: HtfCrtLevel[] = [];
  if (showHtfCrt) {
    const crtTfs: Timeframe[] = ['1W', '1D', '4H'];
    for (const tf of crtTfs) {
      const raw =
        tf === activeTimeframe
          ? activeCandles
          : htfCandlesByTf[tf]
            ? syncHtfCandlesWithLtf(htfCandlesByTf[tf]!, activeCandles, tf, symbol)
            : null;
      if (!raw || raw.length < 5) continue;

      // Inspect last 4 completed HTF candles (exclude currently forming last bar for causal CRT close)
      const lastCompleted = raw.length - 2;
      const scanFrom = Math.max(2, lastCompleted - 4);
      for (let i = lastCompleted; i >= scanFrom; i--) {
        const prev = raw[i - 1];
        const curr = raw[i];

        const isBullCrt = curr.low < prev.low && curr.close > prev.low && curr.close < prev.high;
        const isBearCrt = curr.high > prev.high && curr.close < prev.high && curr.close > prev.low;
        if (!isBullCrt && !isBearCrt) continue;

        const bias: 'bull' | 'bear' = isBullCrt ? 'bull' : 'bear';
        const targetPrice = bias === 'bull' ? prev.high : prev.low;

        // Skip if target already taken or CRT invalidated by close past extreme
        let done = false;
        for (let j = i + 1; j < raw.length; j++) {
          if (bias === 'bull') {
            if (raw[j].high >= targetPrice || raw[j].close < curr.low) {
              done = true;
              break;
            }
          } else {
            if (raw[j].low <= targetPrice || raw[j].close > curr.high) {
              done = true;
              break;
            }
          }
        }
        if (done) continue;

        // Lecture 12 FVG Confirmation: did this CRT candle tap into a same-bias FVG from recent bars?
        let fvgConfirmed = false;
        for (let k = Math.max(2, i - 10); k < i; k++) {
          if (bias === 'bull' && raw[k - 2].high < raw[k].low) {
            const fvgBot = raw[k - 2].high;
            const fvgTop = raw[k].low;
            if (curr.low <= fvgTop && curr.close >= fvgBot) {
              fvgConfirmed = true;
              break;
            }
          } else if (bias === 'bear' && raw[k - 2].low > raw[k].high) {
            const fvgTop = raw[k - 2].low;
            const fvgBot = raw[k].high;
            if (curr.high >= fvgBot && curr.close <= fvgTop) {
              fvgConfirmed = true;
              break;
            }
          }
        }

        crtLevels.push({
          id: `CRT_${tf}_${bias}_${i}`,
          timeframe: tf,
          bias,
          crtHigh: Math.max(prev.high, curr.high),
          crtLow: Math.min(prev.low, curr.low),
          targetPrice,
          originTime: curr.time,
          fvgConfirmed,
          label: `${tf} ${bias === 'bull' ? 'BULL' : 'BEAR'} CRT${fvgConfirmed ? '+FVG' : ''}`,
        });
        break; // At most 1 active CRT per HTF
      }
    }
  }

  return { equalPools, stopHunts, idmVoids, crtLevels };
}
