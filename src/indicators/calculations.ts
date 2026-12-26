import { Candle } from '../data/types';
import { wasmCalcATR, wasmCalcEMA, wasmCalcSMA } from '../engine/rustDataEngine';

export interface TimeValue {
  time: number;
  value: number;
  color?: string;
}

export function calcSMA(values: number[], length: number): Array<number | null> {
  if (length > 0 && values.length >= Math.max(128, length)) {
    const wasmOut = wasmCalcSMA(values, length);
    if (wasmOut) return wasmOut;
  }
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
  if (length > 0 && values.length >= Math.max(128, length)) {
    const wasmOut = wasmCalcEMA(values, length);
    if (wasmOut) return wasmOut;
  }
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

export function calcATR(candles: Candle[], length = 14): Array<number | null> {
  if (Number.isFinite(length) && length >= 1 && candles.length >= Math.max(128, Math.floor(length) + 1)) {
    const wasmOut = wasmCalcATR(candles, Math.floor(length));
    if (wasmOut) return wasmOut;
  }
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
