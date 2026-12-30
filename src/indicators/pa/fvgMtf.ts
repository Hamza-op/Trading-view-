import { Candle, SymbolId, Timeframe } from '../../data/types';
import { calcATR } from '../calculations';
import { syncHtfCandlesWithLtf } from './msnrKeyLevels';

export type FvgFillMode = 'close' | 'wick' | 'ce';

export interface FvgZone {
  id: string;
  side: 'bull' | 'bear';
  isInversion: boolean; // True when flipped into an iFVG via body close through original FVG
  top: number;
  bottom: number;
  ce: number; // Exact 50% Consequent Encroachment midpoint
  originIdx: number;
  originTime: number;
  confirmTime: number;
  timeframe: Timeframe;
  label: string;
}

export interface FvgMtfOptions {
  minGapAtr?: number;
  fillMode?: FvgFillMode;
  showIfvg?: boolean;
  maxZonesPerTf?: number;
}

export interface FvgMtfInput {
  symbol: SymbolId;
  activeTimeframe: Timeframe;
  activeCandles: Candle[];
  htfCandlesByTf: Partial<Record<Timeframe, Candle[]>>;
  higherTimeframes: Timeframe[];
  options: FvgMtfOptions;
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

export function resolveFvgHigherTimeframes(
  params: Record<string, number | string | boolean>,
  activeTf: Timeframe
): Timeframe[] {
  const mode = String(params.mtfMode ?? 'auto');
  if (mode === 'off') return [];
  const activeRank = TF_RANK[activeTf] ?? 0;

  if (mode === 'custom') {
    const candidates: Timeframe[] = ['15m', '30m', '1H', '4H', '1D'];
    return candidates.filter((tf) => (TF_RANK[tf] ?? 0) > activeRank && params[`mtf${tf}`] === true);
  }

  // Clean Auto MTF FVG hierarchy (Nephew_Sam_ + Aura Lecture 7/12 style)
  switch (activeTf) {
    case '1m':
    case '3m':
    case '5m':
      return ['15m', '1H', '4H'];
    case '15m':
    case '30m':
      return ['1H', '4H'];
    case '1H':
      return ['4H'];
    case '4H':
      return ['1D'];
    default:
      return [];
  }
}

/**
 * Strictly causal (zero-lookahead) 3-candle Fair Value Gap (FVG) + Inversion FVG (iFVG) detector
 * modeled on FVG (Nephew_Sam_) and Aura Forex Lectures 7 & 12:
 *   - Bullish FVG: candle[i-2].high < candle[i].low (gap = [c1.high, c3.low])
 *   - Bearish FVG: candle[i-2].low > candle[i].high (gap = [c3.high, c1.low])
 *   - Auto-deletes filled zones per `fillMode` ('close' | 'wick' | 'ce')
 *   - When `showIfvg` is enabled, a body close strictly through an active FVG flips it into an iFVG
 *     until a subsequent body close invalidates the inverted zone.
 */
export function calcSingleTfFvgZones(
  candles: Candle[],
  timeframe: Timeframe,
  options: FvgMtfOptions = {}
): FvgZone[] {
  const n = candles.length;
  if (n < 4) return [];

  const minGapAtr = Math.max(0, Math.min(2.0, Number(options.minGapAtr ?? 0.15)));
  const fillMode: FvgFillMode =
    options.fillMode === 'wick' || options.fillMode === 'ce' ? options.fillMode : 'close';
  const showIfvg = Boolean(options.showIfvg);
  const maxZones = Math.max(1, Math.min(20, Math.round(options.maxZonesPerTf ?? 6)));

  const atrArr = calcATR(candles, Math.min(14, Math.max(2, n - 2)));
  let avgRange = 0;
  const rStart = Math.max(0, n - 60);
  for (let i = rStart; i < n; i++) avgRange += Math.max(0, candles[i].high - candles[i].low);
  avgRange = Math.max(avgRange / Math.max(1, n - rStart), 1e-9);
  const getAtr = (idx: number): number => {
    const v = atrArr[idx];
    return v != null && Number.isFinite(v) && v > 0 ? v : avgRange;
  };

  const scanStart = Math.max(2, n - 240);
  const activeZones: FvgZone[] = [];

  for (let i = scanStart; i < n; i++) {
    const c1 = candles[i - 2];
    const c3 = candles[i];
    const atr = getAtr(i);

    let side: 'bull' | 'bear' | null = null;
    let top = 0;
    let bottom = 0;

    if (c1.high < c3.low) {
      side = 'bull';
      bottom = c1.high;
      top = c3.low;
    } else if (c1.low > c3.high) {
      side = 'bear';
      top = c1.low;
      bottom = c3.high;
    }

    if (!side) continue;
    const gapSize = top - bottom;
    if (gapSize <= 0 || gapSize < atr * minGapAtr) continue;

    const ce = (top + bottom) / 2;

    // Evaluate causal lifecycle forward from bar i+1 to n-1
    let filled = false;
    let closedThroughIdx = -1;

    for (let j = i + 1; j < n; j++) {
      const bar = candles[j];
      const bodyClosedThrough = side === 'bull' ? bar.close < bottom : bar.close > top;
      if (bodyClosedThrough) {
        filled = true;
        closedThroughIdx = j;
        break;
      }
      if (fillMode === 'wick') {
        if (side === 'bull' ? bar.low <= bottom : bar.high >= top) {
          filled = true;
          break;
        }
      } else if (fillMode === 'ce') {
        if (side === 'bull' ? bar.low <= ce : bar.high >= ce) {
          filled = true;
          break;
        }
      }
    }

    if (!filled) {
      activeZones.push({
        id: `${timeframe}:FVG_${side}_${i}`,
        side,
        isInversion: false,
        top,
        bottom,
        ce,
        originIdx: i - 1,
        originTime: candles[i - 1].time,
        confirmTime: c3.time,
        timeframe,
        label: `${timeframe} FVG`,
      });
    } else if (showIfvg && closedThroughIdx >= 0 && closedThroughIdx < n) {
      // Flipped role: Bull FVG broken down -> Bear iFVG; Bear FVG broken up -> Bull iFVG
      const invSide: 'bull' | 'bear' = side === 'bull' ? 'bear' : 'bull';
      let invBroken = false;
      for (let j = closedThroughIdx + 1; j < n; j++) {
        const bar = candles[j];
        if (invSide === 'bull' ? bar.close < bottom : bar.close > top) {
          invBroken = true;
          break;
        }
      }
      if (!invBroken) {
        activeZones.push({
          id: `${timeframe}:IFVG_${invSide}_${i}_${closedThroughIdx}`,
          side: invSide,
          isInversion: true,
          top,
          bottom,
          ce,
          originIdx: closedThroughIdx,
          originTime: candles[closedThroughIdx].time,
          confirmTime: candles[closedThroughIdx].time,
          timeframe,
          label: `${timeframe} iFVG`,
        });
      }
    }
  }

  // Keep the most recent unfilled zones (prioritizing uninverted active FVGs closest to price)
  const lastClose = candles[n - 1].close;
  activeZones.sort((a, b) => {
    const distA = Math.abs(a.ce - lastClose);
    const distB = Math.abs(b.ce - lastClose);
    return distA - distB;
  });

  return activeZones.slice(0, maxZones);
}

/**
 * Projects active + higher-timeframe unfilled FVG & iFVG zones with 0.00-cent cross-chart parity.
 */
export function calcMultiTimeframeFvg(input: FvgMtfInput): FvgZone[] {
  const { symbol, activeTimeframe, activeCandles, htfCandlesByTf, higherTimeframes, options } =
    input;
  if (activeCandles.length < 4) return [];

  const activeRank = TF_RANK[activeTimeframe] ?? 0;
  const uniqueHigherTfs = Array.from(new Set(higherTimeframes))
    .filter((tf) => (TF_RANK[tf] ?? 0) > activeRank)
    .sort((a, b) => (TF_RANK[b] ?? 0) - (TF_RANK[a] ?? 0));

  const out: FvgZone[] = [];

  // 1. Higher timeframes (exact-cent synced with active LTF candles)
  for (const htf of uniqueHigherTfs) {
    const rawHtf = htfCandlesByTf[htf];
    if (!rawHtf || rawHtf.length < 4) continue;
    const synced = syncHtfCandlesWithLtf(rawHtf, activeCandles, htf, symbol);
    if (synced.length < 4) continue;
    const zones = calcSingleTfFvgZones(synced, htf, {
      ...options,
      maxZonesPerTf: Math.min(options.maxZonesPerTf ?? 6, 4),
    });
    for (const z of zones) out.push(z);
  }

  // 2. Active timeframe
  const ownZones = calcSingleTfFvgZones(activeCandles, activeTimeframe, options);
  for (const z of ownZones) out.push(z);

  return out;
}
