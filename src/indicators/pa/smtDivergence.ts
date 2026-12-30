import { Candle, SymbolId } from '../../data/types';
import { SmtContext } from './alchemistEntries';

export interface SmtDivergenceSignal {
  id: string;
  side: 'bull' | 'bear';
  firstTime: number;
  firstPrice: number;
  secondTime: number;
  secondPrice: number;
  twinSymbol: SymbolId;
  activeSwept: boolean; // True if active pair swept while twin stayed protected; false if twin swept while active stayed protected
  label: string;
}

export interface SmtDivergenceOptions {
  swingLength?: number;
  lookbackBars?: number;
  maxSignals?: number;
}

/**
 * Strictly causal (zero-lookahead) Aura Forex Lecture 4 SMT Divergence Detector
 * (e.g., Gold XAUUSD vs Silver XAGUSD, EURUSD vs GBPUSD, NAS100 vs SPX500):
 *   - Bearish SMT: One correlated pair sweeps its prior swing high while the other keeps its
 *     corresponding swing high protected (higher high on one, lower high on the twin).
 *   - Bullish SMT: One correlated pair sweeps its prior swing low while the other keeps its
 *     corresponding swing low protected (lower low on one, higher low on the twin).
 *   - Handles inversely correlated pairs (e.g. EURUSD vs DXY) automatically via `smtContext.inverse`.
 */
export function calcSmtDivergences(
  activeCandles: Candle[],
  smtContext: SmtContext | null | undefined,
  options: SmtDivergenceOptions = {}
): SmtDivergenceSignal[] {
  if (!smtContext || !Array.isArray(smtContext.candles) || smtContext.candles.length < 12) {
    return [];
  }
  const n = activeCandles.length;
  if (n < 12) return [];

  const swLen = Math.max(2, Math.min(6, Math.round(options.swingLength ?? 3)));
  const lookbackBars = Math.max(30, Math.min(260, Math.round(options.lookbackBars ?? 120)));
  const maxSignals = Math.max(1, Math.min(10, Math.round(options.maxSignals ?? 4)));
  const twinBars = smtContext.candles;
  const inverse = Boolean(smtContext.inverse);

  // Build O(1) timestamp lookup for twin bars (strictly zero-lookahead <= active bar time)
  const twinByTime = new Map<number, number>();
  for (let i = 0; i < twinBars.length; i++) {
    twinByTime.set(twinBars[i].time, i);
  }

  // Extract causal swing highs & lows on active chart
  interface Swing {
    idx: number;
    time: number;
    high: number;
    low: number;
    isHigh: boolean;
  }
  const highs: Swing[] = [];
  const lows: Swing[] = [];
  const scanStart = Math.max(swLen, n - lookbackBars);

  for (let i = scanStart; i < n - swLen; i++) {
    const c = activeCandles[i];
    let isH = true;
    let isL = true;
    for (let k = i - swLen; k <= i + swLen; k++) {
      if (k === i) continue;
      if (activeCandles[k].high >= c.high) isH = false;
      if (activeCandles[k].low <= c.low) isL = false;
      if (!isH && !isL) break;
    }
    if (isH) highs.push({ idx: i, time: c.time, high: c.high, low: c.low, isHigh: true });
    if (isL) lows.push({ idx: i, time: c.time, high: c.high, low: c.low, isHigh: false });
  }

  // Helper to read twin extreme within +-1 bar around aligned timestamp (never past current active bar time!)
  const lastActiveTime = activeCandles[n - 1].time;
  const getTwinExtremeAt = (time: number, wantHigh: boolean): number | null => {
    const tIdx = twinByTime.get(time);
    if (tIdx == null) return null;
    const from = Math.max(0, tIdx - 1);
    const to = Math.min(twinBars.length - 1, tIdx + 1);
    let best = wantHigh ? -Infinity : Infinity;
    let found = false;
    for (let k = from; k <= to; k++) {
      if (twinBars[k].time > lastActiveTime) continue; // Strict zero-lookahead guard
      found = true;
      if (wantHigh) best = Math.max(best, twinBars[k].high);
      else best = Math.min(best, twinBars[k].low);
    }
    return found ? best : null;
  };

  const twinShort = smtContext.twinSymbol.includes(':')
    ? smtContext.twinSymbol.split(':')[1]
    : smtContext.twinSymbol;

  const signals: SmtDivergenceSignal[] = [];

  // Bearish SMT: compare consecutive swing highs
  for (let i = 1; i < highs.length; i++) {
    const p1 = highs[i - 1];
    const p2 = highs[i];
    if (p2.idx - p1.idx < 3 || p2.idx - p1.idx > 60) continue;

    const t1 = getTwinExtremeAt(p1.time, !inverse);
    const t2 = getTwinExtremeAt(p2.time, !inverse);
    if (t1 == null || t2 == null) continue;

    const activeMadeHH = p2.high > p1.high;
    const twinSwept = inverse ? t2 < t1 : t2 > t1;

    // Classic Bearish SMT: XOR (exactly one swept while the other stayed protected!)
    if (activeMadeHH !== twinSwept) {
      signals.push({
        id: `SMT_BEAR_${p1.idx}_${p2.idx}`,
        side: 'bear',
        firstTime: p1.time,
        firstPrice: p1.high,
        secondTime: p2.time,
        secondPrice: p2.high,
        twinSymbol: smtContext.twinSymbol,
        activeSwept: activeMadeHH,
        label: `SMT BEAR (${twinShort})`,
      });
    }
  }

  // Bullish SMT: compare consecutive swing lows
  for (let i = 1; i < lows.length; i++) {
    const p1 = lows[i - 1];
    const p2 = lows[i];
    if (p2.idx - p1.idx < 3 || p2.idx - p1.idx > 60) continue;

    const t1 = getTwinExtremeAt(p1.time, inverse);
    const t2 = getTwinExtremeAt(p2.time, inverse);
    if (t1 == null || t2 == null) continue;

    const activeMadeLL = p2.low < p1.low;
    const twinSwept = inverse ? t2 > t1 : t2 < t1;

    // Classic Bullish SMT: XOR (exactly one swept while the other stayed protected!)
    if (activeMadeLL !== twinSwept) {
      signals.push({
        id: `SMT_BULL_${p1.idx}_${p2.idx}`,
        side: 'bull',
        firstTime: p1.time,
        firstPrice: p1.low,
        secondTime: p2.time,
        secondPrice: p2.low,
        twinSymbol: smtContext.twinSymbol,
        activeSwept: activeMadeLL,
        label: `SMT BULL (${twinShort})`,
      });
    }
  }

  signals.sort((a, b) => a.secondTime - b.secondTime);
  return signals.length > maxSignals ? signals.slice(signals.length - maxSignals) : signals;
}
