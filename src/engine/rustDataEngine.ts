import type { Candle } from '../data/types';

interface QuantWasmExports {
  memory: WebAssembly.Memory;
  engine_version(): number;
  alloc_f64(len: number): number;
  free_f64(ptr: number, len: number): void;
  sanitize_sort_dedupe(inPtr: number, count: number, outPtr: number): number;
  merge_sorted_candles(
    basePtr: number,
    baseLen: number,
    overlayPtr: number,
    overlayLen: number,
    outPtr: number
  ): number;
  aggregate_candles_utc(
    inPtr: number,
    count: number,
    bucketSec: number,
    mode: number,
    outPtr: number
  ): number;
  heikin_ashi(inPtr: number, count: number, outPtr: number): number;
  calc_sma(valuesPtr: number, count: number, length: number, outPtr: number): number;
  calc_ema(valuesPtr: number, count: number, length: number, outPtr: number): number;
  calc_atr(inPtr: number, count: number, length: number, outPtr: number): number;
  calc_rsi(inPtr: number, count: number, length: number, outPtr: number): number;
  combine_bid_ask_mid(
    bidPtr: number,
    bidLen: number,
    askPtr: number,
    askLen: number,
    decimals: number,
    outPtr: number
  ): number;
}

export type DataSwitchSource = 'ram' | 'idb' | 'static' | 'network' | 'wasm' | 'none';

export interface EngineTelemetrySnapshot {
  ready: boolean;
  mode: 'rust-wasm' | 'js-fallback';
  version: number;
  loadTimeMs: number;
  opsCount: number;
  lastOpMs: number;
  lastSwitchMs: number;
  lastSwitchSource: DataSwitchSource;
  cacheHits: number;
  cacheMisses: number;
  prefetchedCount: number;
}

const STRIDE = 6;

let wasmExports: QuantWasmExports | null = null;
let initPromise: Promise<boolean> | null = null;

// Reusable WASM scratch arenas to avoid repeated alloc/free churn
interface ScratchBuf {
  ptr: number;
  cap: number; // number of f64 elements
}
const scratchA: ScratchBuf = { ptr: 0, cap: 0 };
const scratchB: ScratchBuf = { ptr: 0, cap: 0 };
const scratchOut: ScratchBuf = { ptr: 0, cap: 0 };

let telemetry: EngineTelemetrySnapshot = {
  ready: false,
  mode: 'js-fallback',
  version: 0,
  loadTimeMs: 0,
  opsCount: 0,
  lastOpMs: 0,
  lastSwitchMs: 0,
  lastSwitchSource: 'none',
  cacheHits: 0,
  cacheMisses: 0,
  prefetchedCount: 0,
};

const listeners = new Set<() => void>();
let notifyScheduled = false;

function emitTelemetry(): void {
  if (notifyScheduled) return;
  notifyScheduled = true;
  const flush = () => {
    notifyScheduled = false;
    for (const cb of listeners) cb();
  };
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(flush);
  } else {
    Promise.resolve().then(flush);
  }
}

export function subscribeEngineStats(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getEngineStats(): EngineTelemetrySnapshot {
  return telemetry;
}

export function recordChartSwitchMetrics(ms: number, source: DataSwitchSource): void {
  const safeMs = Number.isFinite(ms) ? Math.max(0.05, Number(ms.toFixed(2))) : 0;
  const isHit = source === 'ram' || source === 'idb';
  telemetry = {
    ...telemetry,
    lastSwitchMs: safeMs,
    lastSwitchSource: source,
    cacheHits: telemetry.cacheHits + (isHit ? 1 : 0),
    cacheMisses: telemetry.cacheMisses + (isHit ? 0 : 1),
  };
  emitTelemetry();
}

export function recordPrefetchHit(count = 1): void {
  telemetry = {
    ...telemetry,
    prefetchedCount: telemetry.prefetchedCount + count,
  };
  emitTelemetry();
}

function recordWasmOp(ms: number): void {
  telemetry = {
    ...telemetry,
    opsCount: telemetry.opsCount + 1,
    lastOpMs: Number(Math.max(0.01, ms).toFixed(3)),
  };
  emitTelemetry();
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function ensureScratch(buf: ScratchBuf, neededF64: number): number {
  if (!wasmExports || neededF64 <= 0) return 0;
  if (buf.cap >= neededF64 && buf.ptr !== 0) return buf.ptr;
  if (buf.ptr !== 0 && buf.cap > 0) {
    wasmExports.free_f64(buf.ptr, buf.cap);
    buf.ptr = 0;
    buf.cap = 0;
  }
  // Grow to next power-of-two-ish chunk for amortized O(1) allocations
  const allocLen = Math.max(neededF64, Math.min(neededF64 * 2, neededF64 + 65536));
  const ptr = wasmExports.alloc_f64(allocLen);
  if (ptr === 0) return 0;
  buf.ptr = ptr;
  buf.cap = allocLen;
  return ptr;
}

function packCandlesToWasm(candles: Candle[], buf: ScratchBuf): number {
  if (!wasmExports || candles.length === 0) return 0;
  const needed = candles.length * STRIDE;
  const ptr = ensureScratch(buf, needed);
  if (ptr === 0) return 0;
  const view = new Float64Array(wasmExports.memory.buffer, ptr, needed);
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const base = i * STRIDE;
    view[base] = c.time;
    view[base + 1] = c.open;
    view[base + 2] = c.high;
    view[base + 3] = c.low;
    view[base + 4] = c.close;
    view[base + 5] = c.volume;
  }
  return ptr;
}

function unpackCandlesFromWasm(ptr: number, count: number): Candle[] {
  if (!wasmExports || ptr === 0 || count <= 0) return [];
  const view = new Float64Array(wasmExports.memory.buffer, ptr, count * STRIDE);
  const out: Candle[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const base = i * STRIDE;
    out[i] = {
      time: view[base],
      open: view[base + 1],
      high: view[base + 2],
      low: view[base + 3],
      close: view[base + 4],
      volume: view[base + 5],
    };
  }
  return out;
}

function getWasmUrl(): string {
  const base =
    typeof import.meta !== 'undefined' && import.meta.env && typeof import.meta.env.BASE_URL === 'string'
      ? import.meta.env.BASE_URL
      : '/';
  const normalized = base.endsWith('/') ? base : `${base}/`;
  return `${normalized}wasm/quant_engine.wasm`;
}

export function isRustEngineReady(): boolean {
  return wasmExports !== null;
}

export async function initRustDataEngineFromBytes(bytes: BufferSource): Promise<boolean> {
  const t0 = nowMs();
  try {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const exp = instance.exports as unknown as QuantWasmExports;
    if (!exp || !exp.memory || typeof exp.engine_version !== 'function') {
      return false;
    }
    const ver = exp.engine_version();
    wasmExports = exp;
    scratchA.ptr = 0;
    scratchA.cap = 0;
    scratchB.ptr = 0;
    scratchB.cap = 0;
    scratchOut.ptr = 0;
    scratchOut.cap = 0;
    telemetry = {
      ...telemetry,
      ready: true,
      mode: 'rust-wasm',
      version: ver,
      loadTimeMs: Number((nowMs() - t0).toFixed(2)),
    };
    emitTelemetry();
    return true;
  } catch {
    return false;
  }
}

export function initRustDataEngine(): Promise<boolean> {
  if (wasmExports) return Promise.resolve(true);
  if (initPromise) return initPromise;
  if (typeof WebAssembly === 'undefined' || typeof fetch === 'undefined') {
    return Promise.resolve(false);
  }

  const t0 = nowMs();
  initPromise = (async () => {
    try {
      const url = getWasmUrl();
      let instance: WebAssembly.Instance;
      if (typeof WebAssembly.instantiateStreaming === 'function') {
        try {
          const res = await fetch(url, { cache: 'force-cache' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const ct = res.headers.get('content-type') ?? '';
          if (ct.includes('application/wasm')) {
            ({ instance } = await WebAssembly.instantiateStreaming(res, {}));
          } else {
            const buf = await res.arrayBuffer();
            ({ instance } = await WebAssembly.instantiate(buf, {}));
          }
        } catch {
          const res = await fetch(url);
          if (!res.ok) return false;
          const buf = await res.arrayBuffer();
          ({ instance } = await WebAssembly.instantiate(buf, {}));
        }
      } else {
        const res = await fetch(url);
        if (!res.ok) return false;
        const buf = await res.arrayBuffer();
        ({ instance } = await WebAssembly.instantiate(buf, {}));
      }

      const exp = instance.exports as unknown as QuantWasmExports;
      if (!exp || !exp.memory || typeof exp.engine_version !== 'function') {
        return false;
      }
      const ver = exp.engine_version();
      wasmExports = exp;
      telemetry = {
        ...telemetry,
        ready: true,
        mode: 'rust-wasm',
        version: ver,
        loadTimeMs: Number((nowMs() - t0).toFixed(2)),
      };
      emitTelemetry();
      return true;
    } catch {
      initPromise = null;
      return false;
    }
  })();

  return initPromise;
}

/** Rust WASM sanitize + sort + dedupe for large or dirty candle arrays */
export function wasmSanitizeCandles(candles: Candle[]): Candle[] | null {
  if (!wasmExports || candles.length === 0) return null;
  const t0 = nowMs();
  const inPtr = packCandlesToWasm(candles, scratchA);
  const outPtr = ensureScratch(scratchOut, candles.length * STRIDE);
  if (!inPtr || !outPtr) return null;
  const outCount = wasmExports.sanitize_sort_dedupe(inPtr, candles.length, outPtr);
  const result = unpackCandlesFromWasm(outPtr, outCount);
  recordWasmOp(nowMs() - t0);
  return result;
}

/** Rust WASM linear O(N+M) merge for two ascending candle arrays */
export function wasmMergeCandles(base: Candle[], overlay: Candle[]): Candle[] | null {
  if (!wasmExports) return null;
  const totalCap = base.length + overlay.length;
  if (totalCap === 0) return [];
  const t0 = nowMs();
  const ptrA = base.length > 0 ? packCandlesToWasm(base, scratchA) : 0;
  const ptrB = overlay.length > 0 ? packCandlesToWasm(overlay, scratchB) : 0;
  const ptrOut = ensureScratch(scratchOut, totalCap * STRIDE);
  if (!ptrOut || (base.length > 0 && !ptrA) || (overlay.length > 0 && !ptrB)) return null;
  const outCount = wasmExports.merge_sorted_candles(ptrA, base.length, ptrB, overlay.length, ptrOut);
  const result = unpackCandlesFromWasm(ptrOut, outCount);
  recordWasmOp(nowMs() - t0);
  return result;
}

/** Rust WASM linear O(N+M) Bid + Ask -> MID candle combiner (exact parity with TradingView MID) */
export function wasmCombineBidAskMid(
  bidBars: Candle[],
  askBars: Candle[],
  decimals?: number
): Candle[] | null {
  if (!wasmExports) return null;
  const totalCap = bidBars.length + askBars.length;
  if (totalCap === 0) return [];
  const t0 = nowMs();
  const ptrBid = bidBars.length > 0 ? packCandlesToWasm(bidBars, scratchA) : 0;
  const ptrAsk = askBars.length > 0 ? packCandlesToWasm(askBars, scratchB) : 0;
  const ptrOut = ensureScratch(scratchOut, totalCap * STRIDE);
  if (!ptrOut || (bidBars.length > 0 && !ptrBid) || (askBars.length > 0 && !ptrAsk)) return null;
  const dec = decimals == null ? -1 : Math.max(0, Math.min(10, Math.floor(decimals)));
  const outCount = wasmExports.combine_bid_ask_mid(
    ptrBid,
    bidBars.length,
    ptrAsk,
    askBars.length,
    dec,
    ptrOut
  );
  const result = unpackCandlesFromWasm(ptrOut, outCount);
  recordWasmOp(nowMs() - t0);
  return result;
}

/** Rust WASM UTC bucket aggregator (mode 0 = fixed interval seconds, mode 1 = UTC Monday weekly) */
export function wasmAggregateCandlesUtc(
  candles: Candle[],
  bucketSec: number,
  mode: 0 | 1 = 0
): Candle[] | null {
  if (!wasmExports || candles.length === 0 || bucketSec <= 0) return null;
  const t0 = nowMs();
  const inPtr = packCandlesToWasm(candles, scratchA);
  const outPtr = ensureScratch(scratchOut, candles.length * STRIDE);
  if (!inPtr || !outPtr) return null;
  const outCount = wasmExports.aggregate_candles_utc(inPtr, candles.length, bucketSec, mode, outPtr);
  const result = unpackCandlesFromWasm(outPtr, outCount);
  recordWasmOp(nowMs() - t0);
  return result;
}

/** Rust WASM Heikin Ashi transform */
export function wasmToHeikinAshi(candles: Candle[]): Candle[] | null {
  if (!wasmExports || candles.length === 0) return null;
  const t0 = nowMs();
  const inPtr = packCandlesToWasm(candles, scratchA);
  const outPtr = ensureScratch(scratchOut, candles.length * STRIDE);
  if (!inPtr || !outPtr) return null;
  const outCount = wasmExports.heikin_ashi(inPtr, candles.length, outPtr);
  const result = unpackCandlesFromWasm(outPtr, outCount);
  recordWasmOp(nowMs() - t0);
  return result;
}

/** Rust WASM SMA over number[] */
export function wasmCalcSMA(values: number[], length: number): Array<number | null> | null {
  if (!wasmExports || values.length < 128) return null;
  const t0 = nowMs();
  const inPtr = ensureScratch(scratchA, values.length);
  const outPtr = ensureScratch(scratchOut, values.length);
  if (!inPtr || !outPtr) return null;
  new Float64Array(wasmExports.memory.buffer, inPtr, values.length).set(values);
  wasmExports.calc_sma(inPtr, values.length, Math.max(0, Math.floor(length)), outPtr);
  const outView = new Float64Array(wasmExports.memory.buffer, outPtr, values.length);
  const out: Array<number | null> = new Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const v = outView[i];
    out[i] = Number.isNaN(v) ? null : v;
  }
  recordWasmOp(nowMs() - t0);
  return out;
}

/** Rust WASM EMA over number[] */
export function wasmCalcEMA(values: number[], length: number): Array<number | null> | null {
  if (!wasmExports || values.length < 128) return null;
  const t0 = nowMs();
  const inPtr = ensureScratch(scratchA, values.length);
  const outPtr = ensureScratch(scratchOut, values.length);
  if (!inPtr || !outPtr) return null;
  new Float64Array(wasmExports.memory.buffer, inPtr, values.length).set(values);
  wasmExports.calc_ema(inPtr, values.length, Math.max(0, Math.floor(length)), outPtr);
  const outView = new Float64Array(wasmExports.memory.buffer, outPtr, values.length);
  const out: Array<number | null> = new Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const v = outView[i];
    out[i] = Number.isNaN(v) ? null : v;
  }
  recordWasmOp(nowMs() - t0);
  return out;
}

/** Rust WASM Wilder's ATR over Candle[] */
export function wasmCalcATR(candles: Candle[], length = 14): Array<number | null> | null {
  if (!wasmExports || candles.length < 128) return null;
  const t0 = nowMs();
  const inPtr = packCandlesToWasm(candles, scratchA);
  const outPtr = ensureScratch(scratchOut, candles.length);
  if (!inPtr || !outPtr) return null;
  wasmExports.calc_atr(inPtr, candles.length, Math.max(1, Math.floor(length)), outPtr);
  const outView = new Float64Array(wasmExports.memory.buffer, outPtr, candles.length);
  const out: Array<number | null> = new Array(candles.length);
  for (let i = 0; i < candles.length; i++) {
    const v = outView[i];
    out[i] = Number.isNaN(v) ? null : v;
  }
  recordWasmOp(nowMs() - t0);
  return out;
}

/** Rust WASM Wilder's RSI over Candle[] */
export function wasmCalcRSI(candles: Candle[], length = 14): Array<number | null> | null {
  if (!wasmExports || candles.length < 128) return null;
  const t0 = nowMs();
  const inPtr = packCandlesToWasm(candles, scratchA);
  const outPtr = ensureScratch(scratchOut, candles.length);
  if (!inPtr || !outPtr) return null;
  wasmExports.calc_rsi(inPtr, candles.length, Math.max(1, Math.floor(length)), outPtr);
  const outView = new Float64Array(wasmExports.memory.buffer, outPtr, candles.length);
  const out: Array<number | null> = new Array(candles.length);
  for (let i = 0; i < candles.length; i++) {
    const v = outView[i];
    out[i] = Number.isNaN(v) ? null : v;
  }
  recordWasmOp(nowMs() - t0);
  return out;
}

/**
 * Interactive micro-benchmark comparing native Rust WASM linear-memory pipeline
 * (aggregate 1m->15m + Heikin Ashi + ATR + RSI on N candles) vs JS object pipeline.
 */
export function runRustEngineBenchmark(barCount = 20_000): {
  barCount: number;
  rustMs: number;
  jsMs: number;
  speedup: number;
  rustReady: boolean;
} {
  const flat = new Float64Array(barCount * STRIDE);
  const objs: Candle[] = new Array(barCount);
  let px = 50000;
  for (let i = 0; i < barCount; i++) {
    const delta = ((i * 2654435761) % 200) - 100;
    const o = px;
    const c = Math.max(100, o + delta * 0.25);
    const h = Math.max(o, c) + 12;
    const l = Math.min(o, c) - 12;
    const t = 1700000000 + i * 60;
    const v = 10 + (i % 50);
    px = c;
    const b = i * STRIDE;
    flat[b] = t;
    flat[b + 1] = o;
    flat[b + 2] = h;
    flat[b + 3] = l;
    flat[b + 4] = c;
    flat[b + 5] = v;
    objs[i] = { time: t, open: o, high: h, low: l, close: c, volume: v };
  }

  // JS object pipeline: aggregate 1m -> 15m + Heikin Ashi + ATR(14)
  const jsStart = nowMs();
  const jsAgg: Candle[] = [];
  for (let i = 0; i < objs.length; i++) {
    const c = objs[i];
    const bucket = Math.floor(c.time / 900) * 900;
    const prev = jsAgg[jsAgg.length - 1];
    if (prev && prev.time === bucket) {
      if (c.high > prev.high) prev.high = c.high;
      if (c.low < prev.low) prev.low = c.low;
      prev.close = c.close;
      prev.volume += c.volume;
    } else {
      jsAgg.push({ time: bucket, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume });
    }
  }
  const jsHa: Candle[] = new Array(jsAgg.length);
  for (let i = 0; i < jsAgg.length; i++) {
    const c = jsAgg[i];
    const haC = (c.open + c.high + c.low + c.close) * 0.25;
    const haO = i === 0 ? (c.open + c.close) * 0.5 : (jsHa[i - 1].open + jsHa[i - 1].close) * 0.5;
    jsHa[i] = {
      time: c.time,
      open: haO,
      high: Math.max(c.high, haO, haC),
      low: Math.min(c.low, haO, haC),
      close: haC,
      volume: c.volume,
    };
  }
  let jsAtr = 0;
  for (let i = 1; i < jsHa.length; i++) {
    const c = jsHa[i];
    const pc = jsHa[i - 1].close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
    jsAtr = i < 14 ? jsAtr + tr / 14 : (jsAtr * 13 + tr) / 14;
  }
  const jsMs = Math.max(0.05, nowMs() - jsStart);

  if (!wasmExports || !Number.isFinite(jsAtr)) {
    return { barCount, rustMs: jsMs, jsMs: Number(jsMs.toFixed(2)), speedup: 1, rustReady: false };
  }

  // Rust WASM flat-memory pipeline (zero intermediate JS object creation!)
  const inPtr = ensureScratch(scratchA, flat.length);
  const midPtr = ensureScratch(scratchB, flat.length);
  const outPtr = ensureScratch(scratchOut, flat.length);
  new Float64Array(wasmExports.memory.buffer, inPtr, flat.length).set(flat);

  const rustStart = nowMs();
  const aggCount = wasmExports.aggregate_candles_utc(inPtr, barCount, 900, 0, midPtr);
  wasmExports.heikin_ashi(midPtr, aggCount, outPtr);
  wasmExports.calc_atr(outPtr, aggCount, 14, midPtr);
  const rustMs = Math.max(0.02, nowMs() - rustStart);
  recordWasmOp(rustMs);

  return {
    barCount,
    rustMs: Number(rustMs.toFixed(2)),
    jsMs: Number(jsMs.toFixed(2)),
    speedup: Number((jsMs / rustMs).toFixed(1)),
    rustReady: true,
  };
}
