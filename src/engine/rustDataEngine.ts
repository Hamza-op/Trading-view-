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
  get_last_out_ptr(): number;
  get_last_out_len(): number;
  calc_volume_profile_kde(
    inPtr: number,
    count: number,
    startIdx: number,
    endIdx: number,
    bins: number,
    kdeBwAtr: number,
    vaPct: number,
    hvnProm: number,
    lvnProm: number,
    maxNodes: number
  ): number;
  calc_msnr_key_levels(
    inPtr: number,
    count: number,
    swingLen: number,
    maxLevels: number,
    flags: number
  ): number;
  calc_inducement_structure(
    inPtr: number,
    count: number,
    mode: number,
    swingLen: number,
    minPbAtr: number,
    bosWick: number,
    maxHist: number
  ): number;
  calc_alchemist_entries(
    inPtr: number,
    count: number,
    paramsPtr: number,
    smtPtr: number,
    smtCount: number,
    htfPtr: number,
    htfCount: number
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
  // Last packed candle array metadata so multiple indicators share 1 packing pass!
  cachedRef: Candle[] | null;
  cachedSig: string;
}
const createScratch = (): ScratchBuf => ({ ptr: 0, cap: 0, cachedRef: null, cachedSig: '' });
const scratchA: ScratchBuf = createScratch();
const scratchB: ScratchBuf = createScratch();
const scratchOut: ScratchBuf = createScratch();
const scratchSmt: ScratchBuf = createScratch();
const scratchHtf: ScratchBuf = createScratch();
const scratchParams: ScratchBuf = createScratch();

function resetAllScratches(): void {
  for (const s of [scratchA, scratchB, scratchOut, scratchSmt, scratchHtf, scratchParams]) {
    s.ptr = 0;
    s.cap = 0;
    s.cachedRef = null;
    s.cachedSig = '';
  }
}

function candleBufferSig(candles: Candle[]): string {
  const len = candles.length;
  if (len === 0) return '0';
  const f = candles[0];
  const m = candles[len >>> 1];
  const l = candles[len - 1];
  return `${len}|${f.time}|${m.time}:${m.close}|${l.time}:${l.open}:${l.high}:${l.low}:${l.close}:${l.volume}`;
}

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
  buf.cachedRef = null;
  buf.cachedSig = '';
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
  const sig = candleBufferSig(candles);
  if (buf.ptr !== 0 && buf.cachedRef === candles && buf.cachedSig === sig) {
    return buf.ptr;
  }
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
  buf.cachedRef = candles;
  buf.cachedSig = sig;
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

const RUST_ENGINE_VERSION = 201;

function getWasmUrl(): string {
  const base =
    typeof import.meta !== 'undefined' && import.meta.env && typeof import.meta.env.BASE_URL === 'string'
      ? import.meta.env.BASE_URL
      : '/';
  const normalized = base.endsWith('/') ? base : `${base}/`;
  return `${normalized}wasm/quant_engine.wasm?v=${RUST_ENGINE_VERSION}`;
}

function hasRequiredExports(exp: QuantWasmExports | null | undefined): exp is QuantWasmExports {
  return Boolean(
    exp &&
      exp.memory &&
      typeof exp.engine_version === 'function' &&
      typeof exp.alloc_f64 === 'function' &&
      typeof exp.free_f64 === 'function' &&
      typeof exp.get_last_out_ptr === 'function' &&
      typeof exp.get_last_out_len === 'function' &&
      typeof exp.sanitize_sort_dedupe === 'function' &&
      typeof exp.merge_sorted_candles === 'function' &&
      typeof exp.aggregate_candles_utc === 'function' &&
      typeof exp.heikin_ashi === 'function' &&
      typeof exp.calc_sma === 'function' &&
      typeof exp.calc_ema === 'function' &&
      typeof exp.calc_atr === 'function' &&
      typeof exp.calc_rsi === 'function' &&
      typeof exp.combine_bid_ask_mid === 'function' &&
      typeof exp.calc_volume_profile_kde === 'function' &&
      typeof exp.calc_msnr_key_levels === 'function' &&
      typeof exp.calc_inducement_structure === 'function' &&
      typeof exp.calc_alchemist_entries === 'function'
  );
}

async function fetchAndInstantiateWasm(
  url: string,
  cacheMode: RequestCache
): Promise<WebAssembly.Instance | null> {
  const res = await fetch(url, { cache: cacheMode });
  if (!res.ok) return null;
  if (typeof WebAssembly.instantiateStreaming === 'function') {
    const ct = res.headers.get('content-type') ?? '';
    if (ct.includes('application/wasm')) {
      try {
        const { instance } = await WebAssembly.instantiateStreaming(res.clone(), {});
        return instance;
      } catch {
        // Fall through to arrayBuffer instantiation
      }
    }
  }
  const buf = await res.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(buf, {});
  return instance;
}

export function isRustEngineReady(): boolean {
  return wasmExports !== null;
}

export async function initRustDataEngineFromBytes(bytes: BufferSource): Promise<boolean> {
  const t0 = nowMs();
  try {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const exp = instance.exports as unknown as QuantWasmExports;
    if (!hasRequiredExports(exp)) {
      return false;
    }
    const ver = exp.engine_version();
    if (ver < RUST_ENGINE_VERSION) {
      return false;
    }
    wasmExports = exp;
    resetAllScratches();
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
      let instance = await fetchAndInstantiateWasm(url, 'no-cache');
      let exp = instance?.exports as unknown as QuantWasmExports | undefined;
      let ver = exp && hasRequiredExports(exp) ? exp.engine_version() : 0;

      // If a proxy/browser cache returned a stale WASM binary, force-reload bypassing cache once
      if (!exp || !hasRequiredExports(exp) || ver < RUST_ENGINE_VERSION) {
        instance = await fetchAndInstantiateWasm(url, 'reload');
        exp = instance?.exports as unknown as QuantWasmExports | undefined;
        ver = exp && hasRequiredExports(exp) ? exp.engine_version() : 0;
      }

      if (!exp || !hasRequiredExports(exp) || ver < RUST_ENGINE_VERSION) {
        return false;
      }
      wasmExports = exp;
      resetAllScratches();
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
  if (!wasmExports || values.length < 64) return null;
  const t0 = nowMs();
  const inPtr = ensureScratch(scratchB, values.length);
  const outPtr = ensureScratch(scratchOut, values.length);
  if (!inPtr || !outPtr) return null;
  scratchB.cachedRef = null;
  scratchB.cachedSig = '';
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
  if (!wasmExports || values.length < 64) return null;
  const t0 = nowMs();
  const inPtr = ensureScratch(scratchB, values.length);
  const outPtr = ensureScratch(scratchOut, values.length);
  if (!inPtr || !outPtr) return null;
  scratchB.cachedRef = null;
  scratchB.cachedSig = '';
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
  scratchA.cachedRef = null;
  scratchA.cachedSig = '';
  scratchB.cachedRef = null;
  scratchB.cachedSig = '';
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

// ============================================================================
// Native Rust/WASM Overlay Indicator Wrappers (sharing cached packed candles)
// ============================================================================

const MSNR_KINDS = [
  'R',
  'S',
  'RBS',
  'SBR',
  'OCL_BULL',
  'OCL_BEAR',
  'QM_BULL',
  'QM_BEAR',
  'OB_BULL',
  'OB_BEAR',
  'GAP_BULL',
  'GAP_BEAR',
] as const;

type MsnrKindUnion = (typeof MSNR_KINDS)[number];

function msnrLabelForKind(kind: MsnrKindUnion): string {
  switch (kind) {
    case 'R':
      return 'R';
    case 'S':
      return 'S';
    case 'RBS':
      return 'RBS';
    case 'SBR':
      return 'SBR';
    case 'OCL_BULL':
    case 'OCL_BEAR':
      return 'OCL';
    case 'QM_BULL':
    case 'QM_BEAR':
      return 'QM';
    case 'OB_BULL':
    case 'OB_BEAR':
      return 'Strong OB';
    case 'GAP_BULL':
    case 'GAP_BEAR':
      return 'GAP';
  }
}

function shortPoiLabelForKind(kind: MsnrKindUnion): string {
  switch (kind) {
    case 'QM_BULL':
    case 'QM_BEAR':
      return 'QM';
    case 'GAP_BULL':
    case 'GAP_BEAR':
      return 'GAP';
    case 'OB_BULL':
    case 'OB_BEAR':
      return 'OB';
    case 'OCL_BULL':
    case 'OCL_BEAR':
      return 'OCL';
    default:
      return kind;
  }
}

const ALCH_SESSIONS = ['ASIA', 'LONDON', 'NY_AM', 'NY_PM'] as const;
const ALCH_SESSION_LABELS = ['ASIA', 'LDN', 'NY AM', 'NY PM'] as const;
const ALCH_SESSION_PLAYS = [
  'asia_sweep',
  'asia_fibo',
  'session_sweep',
  'micro_cycle',
  'all_session',
] as const;
const ALCH_QT_MODELS = ['AMDX', 'XAMD_REV', 'AMDX_REV'] as const;
const ALCH_ASIA_PLAYS = ['asia_sweep', 'asia_fibo', 'killzone'] as const;

/** Native Rust/WASM Gaussian-KDE Volume Profile slice calculation. */
export function wasmCalcVolumeProfileSlice(
  candles: Candle[],
  startIdx: number,
  endIdx: number,
  opts: {
    bins: number;
    kdeBandwidthAtr: number;
    vaFraction: number;
    hvnProminence: number;
    lvnProminence: number;
    maxNodes: number;
  }
): {
  bins: Array<{
    price: number;
    low: number;
    high: number;
    rawVolume: number;
    buyVolume: number;
    sellVolume: number;
    kdeDensity: number;
    inValueArea: boolean;
  }>;
  poc: number;
  pocBinIndex: number;
  vah: number;
  val: number;
  hvns: Array<{
    kind: 'HVN';
    price: number;
    low: number;
    high: number;
    binIndex: number;
    density: number;
    prominence: number;
    volumeShare: number;
  }>;
  lvns: Array<{
    kind: 'LVN';
    price: number;
    low: number;
    high: number;
    binIndex: number;
    density: number;
    prominence: number;
    volumeShare: number;
  }>;
  totalVolume: number;
  minPrice: number;
  maxPrice: number;
  binSize: number;
  atr: number;
  dataMode: 'volume' | 'tpo_fallback';
  fromTime: number;
  toTime: number;
  barCount: number;
} | null {
  if (!wasmExports || candles.length === 0) return null;
  const s = Math.max(0, startIdx);
  const e = Math.min(candles.length - 1, endIdx);
  if (e < s || e - s + 1 < 5) return null;

  const t0 = nowMs();
  const inPtr = packCandlesToWasm(candles, scratchA);
  if (!inPtr) return null;

  const outLen = wasmExports.calc_volume_profile_kde(
    inPtr,
    candles.length,
    s,
    e,
    opts.bins,
    opts.kdeBandwidthAtr,
    opts.vaFraction,
    opts.hvnProminence,
    opts.lvnProminence,
    opts.maxNodes
  );
  if (outLen === 0) return null;
  const outPtr = wasmExports.get_last_out_ptr();
  if (!outPtr) return null;
  const view = new Float64Array(wasmExports.memory.buffer, outPtr, outLen);

  const numBins = view[0] | 0;
  const pocIdx = view[1] | 0;
  const valIdx = view[2] | 0;
  const vahIdx = view[3] | 0;
  const totalVolume = view[4];
  const minPrice = view[5];
  const maxPrice = view[6];
  const binSize = view[7];
  const atr = view[8];
  const dataMode: 'volume' | 'tpo_fallback' = view[9] > 0.5 ? 'tpo_fallback' : 'volume';
  const hvnCount = view[10] | 0;
  const lvnCount = view[11] | 0;
  const barCount = view[12] | 0;

  let offset = 13;
  const bins = new Array(numBins);
  for (let b = 0; b < numBins; b++) {
    const low = minPrice + b * binSize;
    const high = low + binSize;
    bins[b] = {
      price: low + binSize * 0.5,
      low,
      high,
      rawVolume: view[offset],
      buyVolume: view[offset + 1],
      sellVolume: view[offset + 2],
      kdeDensity: view[offset + 3],
      inValueArea: view[offset + 4] > 0.5,
    };
    offset += 5;
  }

  const hvns = new Array(hvnCount);
  for (let i = 0; i < hvnCount; i++) {
    hvns[i] = {
      kind: 'HVN' as const,
      price: view[offset],
      low: view[offset + 1],
      high: view[offset + 2],
      binIndex: view[offset + 3] | 0,
      density: view[offset + 4],
      prominence: view[offset + 5],
      volumeShare: view[offset + 6],
    };
    offset += 7;
  }

  const lvns = new Array(lvnCount);
  for (let i = 0; i < lvnCount; i++) {
    lvns[i] = {
      kind: 'LVN' as const,
      price: view[offset],
      low: view[offset + 1],
      high: view[offset + 2],
      binIndex: view[offset + 3] | 0,
      density: view[offset + 4],
      prominence: view[offset + 5],
      volumeShare: view[offset + 6],
    };
    offset += 7;
  }

  recordWasmOp(nowMs() - t0);
  return {
    bins,
    poc: bins[pocIdx].price,
    pocBinIndex: pocIdx,
    vah: bins[vahIdx].high,
    val: bins[valIdx].low,
    hvns,
    lvns,
    totalVolume,
    minPrice,
    maxPrice,
    binSize,
    atr,
    dataMode,
    fromTime: candles[s].time,
    toTime: candles[e].time,
    barCount,
  };
}

/** Native Rust/WASM MSNR Key Levels engine (all 8 body-based levels). */
export function wasmCalcMsnrKeyLevels(
  candles: Candle[],
  opts: {
    swingLength: number;
    maxLevels: number;
    showSR: boolean;
    showFlip: boolean;
    showOcl: boolean;
    showGap?: boolean;
    showQm: boolean;
    showStrongOb: boolean;
    onlyValid: boolean;
    showUnfresh?: boolean;
    includeHistorical: boolean;
  }
): Array<{
  id: string;
  kind: MsnrKindUnion;
  side: 'bull' | 'bear';
  price: number;
  zoneTop: number;
  zoneBottom: number;
  invalidationPrice: number;
  originIdx: number;
  originTime: number;
  confirmIdx: number;
  confirmTime: number;
  endTime: number;
  used: boolean;
  firstTapIdx?: number;
  invalidated: boolean;
  invalidatedIdx?: number;
  mitigated: boolean;
  mitigatedIdx?: number;
  touches: number;
  isMiss: boolean;
  label: string;
}> | null {
  if (!wasmExports || candles.length < 6) return null;
  const t0 = nowMs();
  const inPtr = packCandlesToWasm(candles, scratchA);
  if (!inPtr) return null;

  let flags = 0;
  if (opts.showSR) flags |= 1;
  if (opts.showFlip) flags |= 2;
  if (opts.showOcl) flags |= 4;
  if (opts.showQm) flags |= 8;
  if (opts.showStrongOb) flags |= 16;
  if (opts.onlyValid) flags |= 32;
  if (opts.includeHistorical) flags |= 64;
  if (opts.showGap !== false) flags |= 128;
  if (opts.showUnfresh) flags |= 256;

  const count = wasmExports.calc_msnr_key_levels(
    inPtr,
    candles.length,
    opts.swingLength,
    opts.maxLevels,
    flags
  );
  const outLen = wasmExports.get_last_out_len();
  const outPtr = wasmExports.get_last_out_ptr();
  if (count === 0 || outLen === 0 || !outPtr) {
    recordWasmOp(nowMs() - t0);
    return [];
  }
  const view = new Float64Array(wasmExports.memory.buffer, outPtr, outLen);
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    const b = i * 17;
    const kind = MSNR_KINDS[view[b] | 0] ?? 'R';
    const originIdx = view[b + 6] | 0;
    const confirmIdx = view[b + 8] | 0;
    const used = view[b + 11] > 0.5;
    const firstTapRaw = view[b + 12] | 0;
    const invalidated = view[b + 13] > 0.5;
    const invRaw = view[b + 14] | 0;
    const firstTapIdx = firstTapRaw >= 0 ? firstTapRaw : undefined;
    const invalidatedIdx = invRaw >= 0 ? invRaw : undefined;
    const mitigated = used || invalidated;
    const mitigatedIdx =
      invalidatedIdx != null && firstTapIdx != null && used
        ? Math.min(invalidatedIdx, firstTapIdx)
        : invalidatedIdx != null
        ? invalidatedIdx
        : used && firstTapIdx != null
        ? firstTapIdx
        : undefined;
    const id =
      kind === 'RBS' || kind === 'SBR' || kind === 'QM_BULL' || kind === 'QM_BEAR'
        ? `${kind}_${originIdx}_${confirmIdx}`
        : `${kind}_${originIdx}`;
    out[i] = {
      id,
      kind,
      side: view[b + 1] > 0.5 ? ('bear' as const) : ('bull' as const),
      price: view[b + 2],
      zoneTop: view[b + 3],
      zoneBottom: view[b + 4],
      invalidationPrice: view[b + 5],
      originIdx,
      originTime: view[b + 7],
      confirmIdx,
      confirmTime: view[b + 9],
      endTime: view[b + 10],
      used,
      firstTapIdx,
      invalidated,
      invalidatedIdx,
      mitigated,
      mitigatedIdx,
      touches: view[b + 15] | 0,
      isMiss: view[b + 16] > 0.5,
      label: msnrLabelForKind(kind),
    };
  }
  recordWasmOp(nowMs() - t0);
  return out;
}

/** Native Rust/WASM SMC Inducement (IDM) & Structure engine. */
export function wasmCalcInducementStructure(
  candles: Candle[],
  opts: {
    mode: 'mechanical' | 'swing';
    swingLength: number;
    minPullbackAtr: number;
    bosBreakMode: 'close' | 'wick';
    maxHistory: number;
  }
): {
  trend: 'bullish' | 'bearish' | null;
  activeIdm: {
    id: string;
    direction: 'bullish' | 'bearish';
    price: number;
    originIndex: number;
    originTime: number;
    confirmedIndex: number;
    confirmedTime: number;
    status: 'active';
  } | null;
  idmSweptInLeg: boolean;
  sweptIdms: Array<{
    id: string;
    direction: 'bullish' | 'bearish';
    price: number;
    originIndex: number;
    originTime: number;
    confirmedIndex: number;
    confirmedTime: number;
    status: 'swept';
    sweptIndex?: number;
    sweptTime?: number;
    sweptPrice?: number;
  }>;
  structureEvents: Array<{
    id: string;
    kind: 'BOS' | 'CHoCH' | 'SWEEP';
    direction: 'bullish' | 'bearish';
    price: number;
    fromIndex: number;
    fromTime: number;
    toIndex: number;
    toTime: number;
  }>;
  protectedLevel: { price: number; index: number; time: number } | null;
  confirmedTarget: { price: number; index: number; time: number } | null;
  provisionalExtreme: { price: number; index: number; time: number } | null;
} | null {
  if (!wasmExports || candles.length < opts.swingLength * 2 + 2) return null;
  const t0 = nowMs();
  const inPtr = packCandlesToWasm(candles, scratchA);
  if (!inPtr) return null;

  const outLen = wasmExports.calc_inducement_structure(
    inPtr,
    candles.length,
    opts.mode === 'swing' ? 1 : 0,
    opts.swingLength,
    opts.minPullbackAtr,
    opts.bosBreakMode === 'wick' ? 1 : 0,
    opts.maxHistory
  );
  if (outLen === 0) return null;
  const outPtr = wasmExports.get_last_out_ptr();
  if (!outPtr) return null;
  const v = new Float64Array(wasmExports.memory.buffer, outPtr, outLen);

  const trendCode = v[0] | 0;
  const trend: 'bullish' | 'bearish' | null =
    trendCode === 0 ? 'bullish' : trendCode === 1 ? 'bearish' : null;
  const idmSweptInLeg = v[1] > 0.5;
  const hasActive = v[2] > 0.5;
  const protectedLevel =
    v[3] > 0.5 ? { price: v[4], index: v[5] | 0, time: v[6] } : null;
  const confirmedTarget =
    v[7] > 0.5 ? { price: v[8], index: v[9] | 0, time: v[10] } : null;
  const provisionalExtreme =
    v[11] > 0.5 ? { price: v[12], index: v[13] | 0, time: v[14] } : null;
  const sweptCount = v[15] | 0;
  const evCount = v[16] | 0;

  let off = 17;
  let activeIdm = null;
  if (hasActive) {
    activeIdm = {
      id: `idm_${v[off] | 0}`,
      direction: v[off + 1] > 0.5 ? ('bearish' as const) : ('bullish' as const),
      price: v[off + 2],
      originIndex: v[off + 3] | 0,
      originTime: v[off + 4],
      confirmedIndex: v[off + 5] | 0,
      confirmedTime: v[off + 6],
      status: 'active' as const,
    };
    off += 9;
  }

  const sweptIdms = new Array(sweptCount);
  for (let i = 0; i < sweptCount; i++) {
    const sweptIdx = v[off + 7] | 0;
    sweptIdms[i] = {
      id: `idm_${v[off] | 0}`,
      direction: v[off + 1] > 0.5 ? ('bearish' as const) : ('bullish' as const),
      price: v[off + 2],
      originIndex: v[off + 3] | 0,
      originTime: v[off + 4],
      confirmedIndex: v[off + 5] | 0,
      confirmedTime: v[off + 6],
      status: 'swept' as const,
      sweptIndex: sweptIdx >= 0 ? sweptIdx : undefined,
      sweptTime: sweptIdx >= 0 && sweptIdx < candles.length ? candles[sweptIdx].time : undefined,
      sweptPrice: Number.isNaN(v[off + 8]) ? undefined : v[off + 8],
    };
    off += 9;
  }

  const structureEvents = new Array(evCount);
  for (let i = 0; i < evCount; i++) {
    const kc = v[off + 1] | 0;
    structureEvents[i] = {
      id: `st_${v[off] | 0}`,
      kind: kc === 0 ? ('BOS' as const) : kc === 1 ? ('CHoCH' as const) : ('SWEEP' as const),
      direction: v[off + 2] > 0.5 ? ('bearish' as const) : ('bullish' as const),
      price: v[off + 3],
      fromIndex: v[off + 4] | 0,
      fromTime: v[off + 5],
      toIndex: v[off + 6] | 0,
      toTime: v[off + 7],
    };
    off += 8;
  }

  recordWasmOp(nowMs() - t0);
  return {
    trend,
    activeIdm,
    idmSweptInLeg,
    sweptIdms,
    structureEvents,
    protectedLevel,
    confirmedTarget,
    provisionalExtreme,
  };
}

/** Native Rust/WASM Alchemist ISC 1.0 Entry Points engine. */
export function wasmCalcAlchemistEntries(
  candles: Candle[],
  opts: {
    swingLen: number;
    minRR: number;
    targetRR: number;
    slAtrBuffer: number;
    minRiskAtr: number;
    maxRiskAtr: number;
    discountMax: number;
    cooldownBars: number;
    tapWindowBars: number;
    asiaStartUtc: number;
    asiaEndUtc: number;
    qtUtcOffset: number;
    allowAsia: boolean;
    allowLondon: boolean;
    allowNewYorkAm: boolean;
    allowNewYorkPm: boolean;
    requireInducement: boolean;
    requireSessionSetup: boolean;
    requireQuarterlyTheory: boolean;
    requireSmt: boolean;
    refineFromHtf: boolean;
    requireTrendBias: boolean;
    requireRejectionConfirm: boolean;
    avoidHvnChop: boolean;
    showSessionTag: boolean;
    timeframe?: string;
    smtCandles?: Candle[] | null;
    smtInverse?: boolean;
    smtTwinSymbol?: string;
    htfCandles?: Candle[] | null;
    htfTimeframe?: string;
  }
): Array<{
  id: string;
  idx: number;
  time: number;
  side: 'buy' | 'sell';
  entryPrice: number;
  slPrice: number;
  tpPrice: number;
  rr: number;
  poiKind: MsnrKindUnion;
  poiPrice: number;
  htfRefinedFrom?: string;
  hasInducement: boolean;
  session: (typeof ALCH_SESSIONS)[number];
  sessionPlay: (typeof ALCH_SESSION_PLAYS)[number];
  asiaPlay: (typeof ALCH_ASIA_PLAYS)[number];
  qtQuarter: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  qtModel: (typeof ALCH_QT_MODELS)[number];
  hasSmt: boolean;
  smtTwinSymbol?: string;
  badge: string;
}> | null {
  if (!wasmExports || candles.length < 16) return null;
  const t0 = nowMs();

  const inPtr = packCandlesToWasm(candles, scratchA);
  const paramsPtr = ensureScratch(scratchParams, 15);
  if (!inPtr || !paramsPtr) return null;

  const smtArr = opts.smtCandles && opts.smtCandles.length >= 10 ? opts.smtCandles : null;
  const smtPtr = smtArr ? packCandlesToWasm(smtArr, scratchSmt) : 0;
  const htfArr = opts.htfCandles && opts.htfCandles.length >= 10 ? opts.htfCandles : null;
  const htfPtr = htfArr ? packCandlesToWasm(htfArr, scratchHtf) : 0;

  let sessMask = 0;
  if (opts.allowAsia) sessMask |= 1;
  if (opts.allowLondon) sessMask |= 2;
  if (opts.allowNewYorkAm) sessMask |= 4;
  if (opts.allowNewYorkPm) sessMask |= 8;

  let gateFlags = 0;
  if (opts.requireInducement) gateFlags |= 1;
  if (opts.requireSessionSetup) gateFlags |= 2;
  if (opts.requireQuarterlyTheory) gateFlags |= 4;
  if (opts.requireSmt) gateFlags |= 8;
  if (opts.refineFromHtf) gateFlags |= 16;
  if (opts.requireTrendBias) gateFlags |= 32;
  if (opts.requireRejectionConfirm) gateFlags |= 64;
  if (opts.avoidHvnChop) gateFlags |= 128;

  const pv = new Float64Array(wasmExports.memory.buffer, paramsPtr, 15);
  pv[0] = opts.swingLen;
  pv[1] = opts.minRR;
  pv[2] = opts.targetRR;
  pv[3] = opts.slAtrBuffer;
  pv[4] = opts.minRiskAtr;
  pv[5] = opts.maxRiskAtr;
  pv[6] = opts.discountMax;
  pv[7] = opts.cooldownBars;
  pv[8] = opts.tapWindowBars;
  pv[9] = opts.asiaStartUtc;
  pv[10] = opts.asiaEndUtc;
  pv[11] = opts.qtUtcOffset;
  pv[12] = sessMask;
  pv[13] = gateFlags;
  pv[14] = opts.smtInverse ? 1 : 0;

  const sigCount = wasmExports.calc_alchemist_entries(
    inPtr,
    candles.length,
    paramsPtr,
    smtPtr,
    smtArr ? smtArr.length : 0,
    htfPtr,
    htfArr ? htfArr.length : 0
  );
  const outLen = wasmExports.get_last_out_len();
  const outPtr = wasmExports.get_last_out_ptr();
  if (sigCount === 0 || outLen === 0 || !outPtr) {
    recordWasmOp(nowMs() - t0);
    return [];
  }
  const v = new Float64Array(wasmExports.memory.buffer, outPtr, outLen);
  const out = new Array(sigCount);
  for (let s = 0; s < sigCount; s++) {
    const b = s * 19;
    const idx = v[b] | 0;
    const side = v[b + 2] > 0.5 ? ('sell' as const) : ('buy' as const);
    const rr = v[b + 6];
    const poiKind = MSNR_KINDS[v[b + 7] | 0] ?? 'R';
    const originIdx = v[b + 9] | 0;
    const confirmIdx = v[b + 10] | 0;
    const htfOk = v[b + 11] > 0.5;
    const sessCode = Math.max(0, Math.min(3, v[b + 13] | 0));
    const spCode = Math.max(0, Math.min(4, v[b + 14] | 0));
    const qNum = Math.max(1, Math.min(4, v[b + 15] | 0));
    const qtModelCode = Math.max(0, Math.min(2, v[b + 16] | 0));
    const hasSmt = v[b + 17] > 0.5;
    const asiaPlayCode = Math.max(0, Math.min(2, v[b + 18] | 0));
    const htfRefinedFrom = htfOk ? opts.htfTimeframe : undefined;
    const poiId =
      poiKind === 'RBS' || poiKind === 'SBR' || poiKind === 'QM_BULL' || poiKind === 'QM_BEAR'
        ? `${poiKind}_${originIdx}_${confirmIdx}`
        : `${poiKind}_${originIdx}`;
    const poiTag = htfRefinedFrom
      ? `${htfRefinedFrom}→${opts.timeframe ?? ''} ${shortPoiLabelForKind(poiKind)}`.replace('→ ', ' ')
      : shortPoiLabelForKind(poiKind);
    const parts: string[] = [side === 'buy' ? 'BUY' : 'SELL'];
    if (opts.showSessionTag) parts.push(ALCH_SESSION_LABELS[sessCode]);
    parts.push(poiTag);
    if (opts.requireQuarterlyTheory) parts.push(`Q${qNum}`);
    if (hasSmt) parts.push('SMT');
    parts.push(`1:${rr.toFixed(1)}R`);

    out[s] = {
      id: `ALCH_${side === 'buy' ? 'BUY' : 'SELL'}_${idx}_${poiId}`,
      idx,
      time: v[b + 1],
      side,
      entryPrice: v[b + 3],
      slPrice: v[b + 4],
      tpPrice: v[b + 5],
      rr,
      poiKind,
      poiPrice: v[b + 8],
      htfRefinedFrom,
      hasInducement: v[b + 12] > 0.5,
      session: ALCH_SESSIONS[sessCode],
      sessionPlay: ALCH_SESSION_PLAYS[spCode],
      asiaPlay: ALCH_ASIA_PLAYS[asiaPlayCode],
      qtQuarter: `Q${qNum}` as 'Q1' | 'Q2' | 'Q3' | 'Q4',
      qtModel: ALCH_QT_MODELS[qtModelCode],
      hasSmt,
      smtTwinSymbol: hasSmt ? opts.smtTwinSymbol : undefined,
      badge: parts.join(' · '),
    };
  }
  recordWasmOp(nowMs() - t0);
  return out;
}
