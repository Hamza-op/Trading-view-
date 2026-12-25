import { Candle } from '../data/types';

export interface TimeValue {
  time: number;
  value: number;
  color?: string;
}

export function calcSMA(values: number[], length: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (length <= 0 || values.length < length) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= length) sum -= values[i - length];
    if (i >= length - 1) out[i] = sum / length;
  }
  return out;
}

export function calcEMA(values: number[], length: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (length <= 0 || values.length < length) return out;
  const k = 2 / (length + 1);
  let sum = 0;
  for (let i = 0; i < length; i++) sum += values[i];
  let ema = sum / length;
  out[length - 1] = ema;
  for (let i = length; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function calcWMA(values: number[], length: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (length <= 0 || values.length < length) return out;
  const denom = (length * (length + 1)) / 2;
  for (let i = length - 1; i < values.length; i++) {
    let weighted = 0;
    for (let j = 0; j < length; j++) {
      weighted += values[i - length + 1 + j] * (j + 1);
    }
    out[i] = weighted / denom;
  }
  return out;
}

export function calcVWAP(candles: Candle[], resetDaily = true): TimeValue[] {
  const out: TimeValue[] = [];
  let cumPV = 0;
  let cumV = 0;
  let prevDay = -1;

  for (const c of candles) {
    const dayKey = Math.floor(c.time / 86400);
    if (resetDaily && dayKey !== prevDay) {
      cumPV = 0;
      cumV = 0;
      prevDay = dayKey;
    }
    const typical = (c.high + c.low + c.close) / 3;
    const vol = c.volume > 0 ? c.volume : Math.max(1e-7, c.high - c.low);
    cumPV += typical * vol;
    cumV += vol;
    out.push({ time: c.time, value: cumPV / cumV });
  }
  return out;
}

export function calcBollingerBands(candles: Candle[], length = 20, mult = 2) {
  const closes = candles.map((c) => c.close);
  const basisArr = calcSMA(closes, length);
  const basis: TimeValue[] = [];
  const upper: TimeValue[] = [];
  const lower: TimeValue[] = [];

  for (let i = length - 1; i < candles.length; i++) {
    const mean = basisArr[i];
    if (mean == null) continue;
    let variance = 0;
    for (let j = i - length + 1; j <= i; j++) {
      const d = closes[j] - mean;
      variance += d * d;
    }
    const std = Math.sqrt(variance / length);
    const t = candles[i].time;
    basis.push({ time: t, value: mean });
    upper.push({ time: t, value: mean + mult * std });
    lower.push({ time: t, value: mean - mult * std });
  }
  return { basis, upper, lower };
}

/**
 * Donchian Channel.
 * When `shifted` is true (default), computes highest high and lowest low of the
 * previous `period` completed candles [i - period .. i - 1], strictly excluding
 * current candle `i` so breakout signals (`close > upper`) are non-repainting.
 */
export function calcDonchianChannel(
  candles: Candle[],
  period = 20,
  shifted = true
): { upper: Array<number | null>; lower: Array<number | null> } {
  const p = Math.max(1, Math.round(period));
  const upper: Array<number | null> = new Array(candles.length).fill(null);
  const lower: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length === 0) return { upper, lower };

  const startIdx = shifted ? p : p - 1;
  for (let i = startIdx; i < candles.length; i++) {
    const winStart = shifted ? i - p : i - p + 1;
    const winEnd = shifted ? i - 1 : i;
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = winStart; j <= winEnd; j++) {
      if (candles[j].high > hi) hi = candles[j].high;
      if (candles[j].low < lo) lo = candles[j].low;
    }
    if (hi > -Infinity && lo < Infinity) {
      upper[i] = hi;
      lower[i] = lo;
    }
  }

  return { upper, lower };
}

export function calcATR(candles: Candle[], length = 14): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  if (!Number.isFinite(length) || length < 1 || candles.length < length + 1) return out;
  length = Math.floor(length);
  const trs: number[] = new Array(candles.length).fill(0);
  trs[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const pc = candles[i - 1].close;
    trs[i] = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
  }
  let atr = 0;
  for (let i = 0; i < length; i++) atr += trs[i];
  atr /= length;
  out[length - 1] = atr;
  for (let i = length; i < candles.length; i++) {
    atr = (atr * (length - 1) + trs[i]) / length;
    out[i] = atr;
  }
  return out;
}

export function calcSupertrend(
  candles: Candle[],
  period = 10,
  multiplier = 3,
  upColor = '#089981',
  downColor = '#F23645'
): TimeValue[] {
  const atr = calcATR(candles, period);
  const out: TimeValue[] = [];
  let prevFinalUpper = 0;
  let prevFinalLower = 0;
  let prevTrend = 1;

  for (let i = 0; i < candles.length; i++) {
    const a = atr[i];
    if (a == null) continue;
    const c = candles[i];
    const hl2 = (c.high + c.low) / 2;
    const basicUpper = hl2 + multiplier * a;
    const basicLower = hl2 - multiplier * a;

    const prevClose = i > 0 ? candles[i - 1].close : c.close;
    const finalUpper =
      out.length === 0 || basicUpper < prevFinalUpper || prevClose > prevFinalUpper
        ? basicUpper
        : prevFinalUpper;
    const finalLower =
      out.length === 0 || basicLower > prevFinalLower || prevClose < prevFinalLower
        ? basicLower
        : prevFinalLower;

    let trend = prevTrend;
    if (prevTrend === -1 && c.close > finalUpper) {
      trend = 1;
    } else if (prevTrend === 1 && c.close < finalLower) {
      trend = -1;
    }

    out.push({
      time: c.time,
      value: trend === 1 ? finalLower : finalUpper,
      color: trend === 1 ? upColor : downColor,
    });
    prevFinalUpper = finalUpper;
    prevFinalLower = finalLower;
    prevTrend = trend;
  }

  return out;
}

export function calcIchimoku(candles: Candle[], conversion = 9, base = 26, spanBPeriod = 52) {
  const tenkan: TimeValue[] = [];
  const kijun: TimeValue[] = [];
  const spanA: TimeValue[] = [];
  const spanB: TimeValue[] = [];

  const midpoint = (endIdx: number, len: number): number | null => {
    if (endIdx < len - 1) return null;
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = endIdx - len + 1; i <= endIdx; i++) {
      if (candles[i].high > hi) hi = candles[i].high;
      if (candles[i].low < lo) lo = candles[i].low;
    }
    return (hi + lo) / 2;
  };

  for (let i = 0; i < candles.length; i++) {
    const t = candles[i].time;
    const tk = midpoint(i, conversion);
    const kj = midpoint(i, base);
    const sb = midpoint(i, spanBPeriod);
    if (tk != null) tenkan.push({ time: t, value: tk });
    if (kj != null) kijun.push({ time: t, value: kj });
    if (tk != null && kj != null) spanA.push({ time: t, value: (tk + kj) / 2 });
    if (sb != null) spanB.push({ time: t, value: sb });
  }
  return { tenkan, kijun, spanA, spanB };
}

export function calcParabolicSAR(candles: Candle[], step = 0.02, max = 0.2): TimeValue[] {
  if (candles.length < 3) return [];
  const out: TimeValue[] = [];
  let isUp = candles[1].close >= candles[0].close;
  let sar = isUp ? candles[0].low : candles[0].high;
  let ep = isUp ? candles[1].high : candles[1].low;
  let af = step;

  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    sar = sar + af * (ep - sar);
    if (isUp) {
      if (c.low < sar) {
        isUp = false;
        sar = ep;
        ep = c.low;
        af = step;
      } else {
        if (c.high > ep) {
          ep = c.high;
          af = Math.min(max, af + step);
        }
        sar = Math.min(sar, candles[i - 1].low, i > 1 ? candles[i - 2].low : candles[i - 1].low);
      }
    } else {
      if (c.high > sar) {
        isUp = true;
        sar = ep;
        ep = c.high;
        af = step;
      } else {
        if (c.low < ep) {
          ep = c.low;
          af = Math.min(max, af + step);
        }
        sar = Math.max(sar, candles[i - 1].high, i > 1 ? candles[i - 2].high : candles[i - 1].high);
      }
    }
    out.push({ time: c.time, value: sar });
  }
  return out;
}

export function calcPivotPoints(candles: Candle[], mode: 'standard' | 'fibonacci' = 'standard') {
  const p: TimeValue[] = [];
  const r1: TimeValue[] = [];
  const r2: TimeValue[] = [];
  const s1: TimeValue[] = [];
  const s2: TimeValue[] = [];

  if (candles.length === 0) return { p, r1, r2, s1, s2 };

  // Group by UTC day
  let currentDay = Math.floor(candles[0].time / 86400);
  let dayH = candles[0].high;
  let dayL = candles[0].low;
  let dayC = candles[0].close;
  let prevDayStats: { h: number; l: number; c: number } | null = null;

  for (const c of candles) {
    const day = Math.floor(c.time / 86400);
    if (day !== currentDay) {
      prevDayStats = { h: dayH, l: dayL, c: dayC };
      currentDay = day;
      dayH = c.high;
      dayL = c.low;
      dayC = c.close;
    } else {
      if (c.high > dayH) dayH = c.high;
      if (c.low < dayL) dayL = c.low;
      dayC = c.close;
    }

    if (prevDayStats) {
      const pivot = (prevDayStats.h + prevDayStats.l + prevDayStats.c) / 3;
      const range = prevDayStats.h - prevDayStats.l;
      p.push({ time: c.time, value: pivot });
      if (mode === 'fibonacci') {
        r1.push({ time: c.time, value: pivot + 0.382 * range });
        r2.push({ time: c.time, value: pivot + 0.618 * range });
        s1.push({ time: c.time, value: pivot - 0.382 * range });
        s2.push({ time: c.time, value: pivot - 0.618 * range });
      } else {
        r1.push({ time: c.time, value: 2 * pivot - prevDayStats.l });
        r2.push({ time: c.time, value: pivot + range });
        s1.push({ time: c.time, value: 2 * pivot - prevDayStats.h });
        s2.push({ time: c.time, value: pivot - range });
      }
    }
  }
  return { p, r1, r2, s1, s2 };
}

export function calcRSI(candles: Candle[], length = 14, maLength = 14) {
  const rsiValues: Array<number | null> = new Array(candles.length).fill(null);
  if (!Number.isFinite(length) || length < 1 || candles.length <= Math.floor(length)) {
    return { rsi: [] as TimeValue[], ma: [] as TimeValue[] };
  }
  length = Math.floor(length);

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= length; i++) {
    const change = candles[i].close - candles[i - 1].close;
    if (change > 0) avgGain += change;
    else avgLoss -= change;
  }
  avgGain /= length;
  avgLoss /= length;
  rsiValues[length] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = length + 1; i < candles.length; i++) {
    const change = candles[i].close - candles[i - 1].close;
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? -change : 0;
    avgGain = (avgGain * (length - 1) + gain) / length;
    avgLoss = (avgLoss * (length - 1) + loss) / length;
    rsiValues[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }

  const rsi: TimeValue[] = [];
  const numericRsi: number[] = [];
  const rsiTimes: number[] = [];
  for (let i = 0; i < candles.length; i++) {
    if (rsiValues[i] != null) {
      rsi.push({ time: candles[i].time, value: rsiValues[i]! });
      numericRsi.push(rsiValues[i]!);
      rsiTimes.push(candles[i].time);
    }
  }

  const maArr = calcSMA(numericRsi, maLength);
  const ma: TimeValue[] = [];
  for (let i = 0; i < maArr.length; i++) {
    if (maArr[i] != null) {
      ma.push({ time: rsiTimes[i], value: maArr[i]! });
    }
  }

  return { rsi, ma };
}

export function calcMACD(
  candles: Candle[],
  fastLen = 12,
  slowLen = 26,
  signalLen = 9,
  histUp = '#089981',
  histDown = '#F23645'
) {
  const closes = candles.map((c) => c.close);
  const fastEma = calcEMA(closes, fastLen);
  const slowEma = calcEMA(closes, slowLen);

  const macdRaw: number[] = [];
  const macdTimes: number[] = [];
  for (let i = 0; i < candles.length; i++) {
    if (fastEma[i] != null && slowEma[i] != null) {
      macdRaw.push(fastEma[i]! - slowEma[i]!);
      macdTimes.push(candles[i].time);
    }
  }

  const sigArr = calcEMA(macdRaw, signalLen);
  const macd: TimeValue[] = [];
  const signal: TimeValue[] = [];
  const histogram: TimeValue[] = [];

  for (let i = 0; i < macdRaw.length; i++) {
    const t = macdTimes[i];
    macd.push({ time: t, value: macdRaw[i] });
    if (sigArr[i] != null) {
      signal.push({ time: t, value: sigArr[i]! });
      const h = macdRaw[i] - sigArr[i]!;
      histogram.push({ time: t, value: h, color: h >= 0 ? histUp : histDown });
    }
  }

  return { macd, signal, histogram };
}

export function calcStochastic(candles: Candle[], kPeriod = 14, dPeriod = 3, smooth = 3) {
  if (!Number.isFinite(kPeriod) || kPeriod < 1) return { kLine: [] as TimeValue[], dLine: [] as TimeValue[] };
  kPeriod = Math.floor(kPeriod);
  const rawK: number[] = [];
  const times: number[] = [];
  for (let i = kPeriod - 1; i < candles.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (candles[j].high > hi) hi = candles[j].high;
      if (candles[j].low < lo) lo = candles[j].low;
    }
    const denom = hi - lo;
    rawK.push(denom === 0 ? 50 : ((candles[i].close - lo) / denom) * 100);
    times.push(candles[i].time);
  }
  const smoothK = calcSMA(rawK, smooth);
  const validK: number[] = [];
  const validTimes: number[] = [];
  const kLine: TimeValue[] = [];
  for (let i = 0; i < smoothK.length; i++) {
    if (smoothK[i] != null) {
      validK.push(smoothK[i]!);
      validTimes.push(times[i]);
      kLine.push({ time: times[i], value: smoothK[i]! });
    }
  }
  const dArr = calcSMA(validK, dPeriod);
  const dLine: TimeValue[] = [];
  for (let i = 0; i < dArr.length; i++) {
    if (dArr[i] != null) {
      dLine.push({ time: validTimes[i], value: dArr[i]! });
    }
  }
  return { kLine, dLine };
}

export function calcStochRSI(candles: Candle[], rsiLen = 14, stochLen = 14, kSmooth = 3, dSmooth = 3) {
  if (!Number.isFinite(stochLen) || stochLen < 1) return { kLine: [] as TimeValue[], dLine: [] as TimeValue[] };
  stochLen = Math.floor(stochLen);
  const { rsi } = calcRSI(candles, rsiLen, 1);
  if (rsi.length < stochLen) return { kLine: [] as TimeValue[], dLine: [] as TimeValue[] };
  const raw: number[] = [];
  const times: number[] = [];
  for (let i = stochLen - 1; i < rsi.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - stochLen + 1; j <= i; j++) {
      if (rsi[j].value > hi) hi = rsi[j].value;
      if (rsi[j].value < lo) lo = rsi[j].value;
    }
    const denom = hi - lo;
    raw.push(denom === 0 ? 50 : ((rsi[i].value - lo) / denom) * 100);
    times.push(rsi[i].time);
  }
  const kArr = calcSMA(raw, kSmooth);
  const validK: number[] = [];
  const validTimes: number[] = [];
  const kLine: TimeValue[] = [];
  for (let i = 0; i < kArr.length; i++) {
    if (kArr[i] != null) {
      validK.push(kArr[i]!);
      validTimes.push(times[i]);
      kLine.push({ time: times[i], value: kArr[i]! });
    }
  }
  const dArr = calcSMA(validK, dSmooth);
  const dLine: TimeValue[] = [];
  for (let i = 0; i < dArr.length; i++) {
    if (dArr[i] != null) dLine.push({ time: validTimes[i], value: dArr[i]! });
  }
  return { kLine, dLine };
}

export function calcADX(candles: Candle[], length = 14) {
  const adx: TimeValue[] = [];
  const diPlus: TimeValue[] = [];
  const diMinus: TimeValue[] = [];
  if (!Number.isFinite(length) || length < 1) return { adx, diPlus, diMinus };
  length = Math.floor(length);
  if (candles.length < length * 2 + 1) return { adx, diPlus, diMinus };

  let smTr = 0;
  let smPlusDm = 0;
  let smMinusDm = 0;
  const dxList: Array<{ time: number; dx: number; pdi: number; mdi: number }> = [];

  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    const tr = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    const upMove = c.high - p.high;
    const downMove = p.low - c.low;
    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;

    if (i <= length) {
      smTr += tr;
      smPlusDm += plusDm;
      smMinusDm += minusDm;
      if (i === length) {
        const pdi = smTr === 0 ? 0 : (100 * smPlusDm) / smTr;
        const mdi = smTr === 0 ? 0 : (100 * smMinusDm) / smTr;
        const dx = pdi + mdi === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / (pdi + mdi);
        dxList.push({ time: c.time, dx, pdi, mdi });
      }
    } else {
      smTr = smTr - smTr / length + tr;
      smPlusDm = smPlusDm - smPlusDm / length + plusDm;
      smMinusDm = smMinusDm - smMinusDm / length + minusDm;
      const pdi = smTr === 0 ? 0 : (100 * smPlusDm) / smTr;
      const mdi = smTr === 0 ? 0 : (100 * smMinusDm) / smTr;
      const dx = pdi + mdi === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / (pdi + mdi);
      dxList.push({ time: c.time, dx, pdi, mdi });
    }
  }

  let adxVal = 0;
  for (let i = 0; i < dxList.length; i++) {
    const item = dxList[i];
    diPlus.push({ time: item.time, value: item.pdi });
    diMinus.push({ time: item.time, value: item.mdi });
    if (i < length) {
      adxVal += item.dx;
      if (i === length - 1) {
        adxVal /= length;
        adx.push({ time: item.time, value: adxVal });
      }
    } else {
      adxVal = (adxVal * (length - 1) + item.dx) / length;
      adx.push({ time: item.time, value: adxVal });
    }
  }

  return { adx, diPlus, diMinus };
}

export interface SwingPoint {
  time: number;
  price: number;
  type: 'HH' | 'HL' | 'LH' | 'LL' | 'H' | 'L';
  isHigh: boolean;
}

export interface StructureBreak {
  fromTime: number;
  toTime: number;
  price: number;
  direction: 'bull' | 'bear';
  kind: 'BOS' | 'CHoCH';
}

/**
 * Market Structure Engine: Detects confirmed Swing Highs/Lows, BOS (Break of Structure),
 * and CHoCH (Change of Character) without future leakage beyond swing confirmation.
 */
export function calcMarketStructure(
  candles: Candle[],
  swingLength = 5
): { swings: SwingPoint[]; breaks: StructureBreak[] } {
  const swings: SwingPoint[] = [];
  const breaks: StructureBreak[] = [];
  if (!Number.isFinite(swingLength) || swingLength < 1) return { swings, breaks };
  swingLength = Math.floor(swingLength);
  if (candles.length < swingLength * 2 + 2) return { swings, breaks };

  let lastHigh: { time: number; price: number } | null = null;
  let lastLow: { time: number; price: number } | null = null;
  let trend: 'bull' | 'bear' | null = null;
  let brokenHighTime = -1;
  let brokenLowTime = -1;

  for (let i = swingLength; i < candles.length - swingLength; i++) {
    const c = candles[i];
    let isSwingHigh = true;
    let isSwingLow = true;

    for (let j = i - swingLength; j <= i + swingLength; j++) {
      if (j === i) continue;
      if (j < i ? candles[j].high > c.high : candles[j].high >= c.high) isSwingHigh = false;
      if (j < i ? candles[j].low < c.low : candles[j].low <= c.low) isSwingLow = false;
    }

    if (isSwingHigh) {
      const label = lastHigh ? (c.high > lastHigh.price ? 'HH' : 'LH') : 'H';
      swings.push({ time: c.time, price: c.high, type: label, isHigh: true });
      lastHigh = { time: c.time, price: c.high };
    }

    if (isSwingLow) {
      const label = lastLow ? (c.low > lastLow.price ? 'HL' : 'LL') : 'L';
      swings.push({ time: c.time, price: c.low, type: label, isHigh: false });
      lastLow = { time: c.time, price: c.low };
    }

    // Check structure breaks on bar i + swingLength (confirmed candle close)
    const checkBar = candles[i + swingLength];
    if (lastHigh && brokenHighTime !== lastHigh.time && checkBar.close > lastHigh.price) {
      const kind: 'BOS' | 'CHoCH' = trend === 'bear' ? 'CHoCH' : 'BOS';
      breaks.push({
        fromTime: lastHigh.time,
        toTime: checkBar.time,
        price: lastHigh.price,
        direction: 'bull',
        kind,
      });
      trend = 'bull';
      brokenHighTime = lastHigh.time;
    }
    if (lastLow && brokenLowTime !== lastLow.time && checkBar.close < lastLow.price) {
      const kind: 'BOS' | 'CHoCH' = trend === 'bull' ? 'CHoCH' : 'BOS';
      breaks.push({
        fromTime: lastLow.time,
        toTime: checkBar.time,
        price: lastLow.price,
        direction: 'bear',
        kind,
      });
      trend = 'bear';
      brokenLowTime = lastLow.time;
    }
  }

  return { swings, breaks };
}
