//! QuantReplay Rust/WebAssembly Data & Compute Engine
//!
//! Operates directly on packed flat `f64` buffers (stride = 6: [time, open, high, low, close, volume])
//! in WebAssembly linear memory with zero external crates and minimal allocations.

use std::alloc::{alloc, dealloc, Layout};
use std::slice;

mod indicators;
pub use indicators::{
    calc_alchemist_entries, calc_inducement_structure, calc_msnr_key_levels,
    calc_volume_profile_kde, get_last_out_len, get_last_out_ptr,
};

const STRIDE: usize = 6;
const MONDAY_EPOCH_OFFSET: f64 = 345_600.0; // 1970-01-05T00:00:00Z (Monday)

#[no_mangle]
pub extern "C" fn engine_version() -> u32 {
    200
}

#[no_mangle]
pub extern "C" fn alloc_f64(len: usize) -> *mut f64 {
    if len == 0 {
        return std::ptr::null_mut();
    }
    let bytes = match len.checked_mul(std::mem::size_of::<f64>()) {
        Some(b) => b,
        None => return std::ptr::null_mut(),
    };
    let layout = match Layout::from_size_align(bytes, std::mem::align_of::<f64>()) {
        Ok(l) => l,
        Err(_) => return std::ptr::null_mut(),
    };
    unsafe { alloc(layout) as *mut f64 }
}

#[no_mangle]
pub extern "C" fn free_f64(ptr: *mut f64, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    if let Some(bytes) = len.checked_mul(std::mem::size_of::<f64>()) {
        if let Ok(layout) = Layout::from_size_align(bytes, std::mem::align_of::<f64>()) {
            unsafe { dealloc(ptr as *mut u8, layout) };
        }
    }
}

#[inline(always)]
fn is_valid_candle(t: f64, o: f64, h: f64, l: f64, c: f64) -> bool {
    t.is_finite()
        && o.is_finite()
        && h.is_finite()
        && l.is_finite()
        && c.is_finite()
        && o > 0.0
        && h > 0.0
        && l > 0.0
        && c > 0.0
}

#[inline(always)]
fn is_flat_bar(o: f64, h: f64, l: f64, c: f64) -> bool {
    o == h && h == l && l == c
}

/// Sanitizes, sorts (if needed), and deduplicates packed candles `[t,o,h,l,c,v]`.
/// Returns the output candle count written into `out_ptr`.
#[no_mangle]
pub extern "C" fn sanitize_sort_dedupe(
    in_ptr: *const f64,
    count: usize,
    out_ptr: *mut f64,
) -> usize {
    if in_ptr.is_null() || out_ptr.is_null() || count == 0 {
        return 0;
    }
    let inp = unsafe { slice::from_raw_parts(in_ptr, count * STRIDE) };
    let out = unsafe { slice::from_raw_parts_mut(out_ptr, count * STRIDE) };

    // Fast path: collect valid bars and detect if already strictly ascending
    let mut valid_indices: Vec<usize> = Vec::with_capacity(count);
    let mut sorted = true;
    let mut prev_t = f64::NEG_INFINITY;

    for i in 0..count {
        let base = i * STRIDE;
        let t = inp[base].floor();
        let o = inp[base + 1];
        let h = inp[base + 2];
        let l = inp[base + 3];
        let c = inp[base + 4];
        if !is_valid_candle(t, o, h, l, c) {
            continue;
        }
        if t < prev_t {
            sorted = false;
        }
        prev_t = t;
        valid_indices.push(i);
    }

    if valid_indices.is_empty() {
        return 0;
    }

    if !sorted {
        // Stable sort preserves "later duplicate wins" semantics
        valid_indices.sort_by(|&a, &b| {
            let ta = inp[a * STRIDE].floor();
            let tb = inp[b * STRIDE].floor();
            ta.total_cmp(&tb)
        });
    }

    let mut out_count: usize = 0;
    for &idx in &valid_indices {
        let base = idx * STRIDE;
        let t = inp[base].floor();
        let o = inp[base + 1];
        let h_raw = inp[base + 2];
        let l_raw = inp[base + 3];
        let c = inp[base + 4];
        let v_raw = inp[base + 5];
        let h = o.max(h_raw).max(l_raw).max(c);
        let l = o.min(h_raw).min(l_raw).min(c);
        let v = if v_raw.is_finite() && v_raw >= 0.0 { v_raw } else { 0.0 };

        if out_count > 0 && out[(out_count - 1) * STRIDE] == t {
            let ob = (out_count - 1) * STRIDE;
            out[ob] = t;
            out[ob + 1] = o;
            out[ob + 2] = h;
            out[ob + 3] = l;
            out[ob + 4] = c;
            out[ob + 5] = v;
        } else {
            let ob = out_count * STRIDE;
            out[ob] = t;
            out[ob + 1] = o;
            out[ob + 2] = h;
            out[ob + 3] = l;
            out[ob + 4] = c;
            out[ob + 5] = v;
            out_count += 1;
        }
    }

    out_count
}

/// Linear O(N + M) two-pointer merge of two sorted candle streams with flat-bar wick protection
/// and volume preservation. `out_ptr` must have capacity for `(base_len + overlay_len) * 6` f64s.
#[no_mangle]
pub extern "C" fn merge_sorted_candles(
    base_ptr: *const f64,
    base_len: usize,
    overlay_ptr: *const f64,
    overlay_len: usize,
    out_ptr: *mut f64,
) -> usize {
    if out_ptr.is_null() {
        return 0;
    }
    let total_cap = base_len + overlay_len;
    if total_cap == 0 {
        return 0;
    }
    let base = if base_len > 0 && !base_ptr.is_null() {
        unsafe { slice::from_raw_parts(base_ptr, base_len * STRIDE) }
    } else {
        &[]
    };
    let overlay = if overlay_len > 0 && !overlay_ptr.is_null() {
        unsafe { slice::from_raw_parts(overlay_ptr, overlay_len * STRIDE) }
    } else {
        &[]
    };
    let out = unsafe { slice::from_raw_parts_mut(out_ptr, total_cap * STRIDE) };

    let mut i: usize = 0;
    let mut j: usize = 0;
    let mut k: usize = 0;

    let write_bar = |out: &mut [f64], k: &mut usize, t: f64, o: f64, h: f64, l: f64, c: f64, v: f64| {
        let ob = *k * STRIDE;
        out[ob] = t;
        out[ob + 1] = o;
        out[ob + 2] = h;
        out[ob + 3] = l;
        out[ob + 4] = c;
        out[ob + 5] = v;
        *k += 1;
    };

    while i < base_len && j < overlay_len {
        let bi = i * STRIDE;
        let oj = j * STRIDE;
        let bt = base[bi];
        let ot = overlay[oj];

        if bt < ot {
            write_bar(out, &mut k, bt, base[bi + 1], base[bi + 2], base[bi + 3], base[bi + 4], base[bi + 5]);
            i += 1;
        } else if ot < bt {
            write_bar(out, &mut k, ot, overlay[oj + 1], overlay[oj + 2], overlay[oj + 3], overlay[oj + 4], overlay[oj + 5]);
            j += 1;
        } else {
            // Same timestamp: protect existing bar wicks if overlay bar is flat
            let bo = base[bi + 1];
            let bh = base[bi + 2];
            let bl = base[bi + 3];
            let bc = base[bi + 4];
            let bv = base[bi + 5];

            let oo = overlay[oj + 1];
            let oh = overlay[oj + 2];
            let ol = overlay[oj + 3];
            let oc = overlay[oj + 4];
            let ov = overlay[oj + 5];

            if is_flat_bar(oo, oh, ol, oc) && !is_flat_bar(bo, bh, bl, bc) {
                write_bar(
                    out,
                    &mut k,
                    bt,
                    bo,
                    bh.max(oh),
                    bl.min(ol),
                    oc,
                    if ov > 0.0 { ov } else { bv },
                );
            } else {
                write_bar(
                    out,
                    &mut k,
                    ot,
                    oo,
                    oh,
                    ol,
                    oc,
                    if ov <= 0.0 && bv > 0.0 { bv } else { ov },
                );
            }
            i += 1;
            j += 1;
        }
    }

    while i < base_len {
        let bi = i * STRIDE;
        write_bar(out, &mut k, base[bi], base[bi + 1], base[bi + 2], base[bi + 3], base[bi + 4], base[bi + 5]);
        i += 1;
    }

    while j < overlay_len {
        let oj = j * STRIDE;
        write_bar(out, &mut k, overlay[oj], overlay[oj + 1], overlay[oj + 2], overlay[oj + 3], overlay[oj + 4], overlay[oj + 5]);
        j += 1;
    }

    k
}

/// Aggregates ascending candles into UTC fixed-interval or weekly buckets.
/// `mode`: 0 = fixed interval `bucket_sec`, 1 = UTC week (Monday 00:00).
#[no_mangle]
pub extern "C" fn aggregate_candles_utc(
    in_ptr: *const f64,
    count: usize,
    bucket_sec: f64,
    mode: u32,
    out_ptr: *mut f64,
) -> usize {
    if in_ptr.is_null() || out_ptr.is_null() || count == 0 || bucket_sec <= 0.0 {
        return 0;
    }
    let inp = unsafe { slice::from_raw_parts(in_ptr, count * STRIDE) };
    let out = unsafe { slice::from_raw_parts_mut(out_ptr, count * STRIDE) };

    let mut out_count: usize = 0;

    for i in 0..count {
        let base = i * STRIDE;
        let t = inp[base];
        let o = inp[base + 1];
        let h = inp[base + 2];
        let l = inp[base + 3];
        let c = inp[base + 4];
        let v = inp[base + 5];

        let bucket = if mode == 1 {
            ((t - MONDAY_EPOCH_OFFSET) / 604_800.0).floor() * 604_800.0 + MONDAY_EPOCH_OFFSET
        } else {
            (t / bucket_sec).floor() * bucket_sec
        };

        if out_count > 0 && out[(out_count - 1) * STRIDE] == bucket {
            let ob = (out_count - 1) * STRIDE;
            if h > out[ob + 2] {
                out[ob + 2] = h;
            }
            if l < out[ob + 3] {
                out[ob + 3] = l;
            }
            out[ob + 4] = c;
            out[ob + 5] += v;
        } else {
            let ob = out_count * STRIDE;
            out[ob] = bucket;
            out[ob + 1] = o;
            out[ob + 2] = h;
            out[ob + 3] = l;
            out[ob + 4] = c;
            out[ob + 5] = v;
            out_count += 1;
        }
    }

    out_count
}

/// Zero-allocation Rust Heikin Ashi transform over packed `[t,o,h,l,c,v]` buffers.
#[no_mangle]
pub extern "C" fn heikin_ashi(in_ptr: *const f64, count: usize, out_ptr: *mut f64) -> usize {
    if in_ptr.is_null() || out_ptr.is_null() || count == 0 {
        return 0;
    }
    let inp = unsafe { slice::from_raw_parts(in_ptr, count * STRIDE) };
    let out = unsafe { slice::from_raw_parts_mut(out_ptr, count * STRIDE) };

    let mut prev_o = 0.0_f64;
    let mut prev_c = 0.0_f64;

    for i in 0..count {
        let base = i * STRIDE;
        let t = inp[base];
        let o = inp[base + 1];
        let h = inp[base + 2];
        let l = inp[base + 3];
        let c = inp[base + 4];
        let v = inp[base + 5];

        let ha_close = (o + h + l + c) * 0.25;
        let ha_open = if i == 0 {
            (o + c) * 0.5
        } else {
            (prev_o + prev_c) * 0.5
        };
        let ha_high = h.max(ha_open).max(ha_close);
        let ha_low = l.min(ha_open).min(ha_close);

        out[base] = t;
        out[base + 1] = ha_open;
        out[base + 2] = ha_high;
        out[base + 3] = ha_low;
        out[base + 4] = ha_close;
        out[base + 5] = v;

        prev_o = ha_open;
        prev_c = ha_close;
    }

    count
}

/// Simple Moving Average over an `f64` array. Writes `f64::NAN` for warmup slots.
#[no_mangle]
pub extern "C" fn calc_sma(
    values_ptr: *const f64,
    count: usize,
    length: usize,
    out_ptr: *mut f64,
) -> usize {
    if values_ptr.is_null() || out_ptr.is_null() || count == 0 {
        return 0;
    }
    let vals = unsafe { slice::from_raw_parts(values_ptr, count) };
    let out = unsafe { slice::from_raw_parts_mut(out_ptr, count) };

    for v in out.iter_mut() {
        *v = f64::NAN;
    }
    if length == 0 || count < length {
        return count;
    }

    let inv_len = 1.0 / (length as f64);
    let mut sum = 0.0_f64;
    for i in 0..count {
        sum += vals[i];
        if i >= length {
            sum -= vals[i - length];
        }
        if i + 1 >= length {
            out[i] = sum * inv_len;
        }
    }
    count
}

/// Exponential Moving Average over an `f64` array. Writes `f64::NAN` for warmup slots.
#[no_mangle]
pub extern "C" fn calc_ema(
    values_ptr: *const f64,
    count: usize,
    length: usize,
    out_ptr: *mut f64,
) -> usize {
    if values_ptr.is_null() || out_ptr.is_null() || count == 0 {
        return 0;
    }
    let vals = unsafe { slice::from_raw_parts(values_ptr, count) };
    let out = unsafe { slice::from_raw_parts_mut(out_ptr, count) };

    for v in out.iter_mut() {
        *v = f64::NAN;
    }
    if length == 0 || count < length {
        return count;
    }

    let k = 2.0 / ((length + 1) as f64);
    let one_minus_k = 1.0 - k;
    let mut sum = 0.0_f64;
    for i in 0..length {
        sum += vals[i];
    }
    let mut ema = sum / (length as f64);
    out[length - 1] = ema;
    for i in length..count {
        ema = vals[i] * k + ema * one_minus_k;
        out[i] = ema;
    }
    count
}

/// Wilder's ATR over packed `[t,o,h,l,c,v]` candles. Writes `f64::NAN` for warmup slots.
#[no_mangle]
pub extern "C" fn calc_atr(
    in_ptr: *const f64,
    count: usize,
    length: usize,
    out_ptr: *mut f64,
) -> usize {
    if in_ptr.is_null() || out_ptr.is_null() || count == 0 {
        return 0;
    }
    let inp = unsafe { slice::from_raw_parts(in_ptr, count * STRIDE) };
    let out = unsafe { slice::from_raw_parts_mut(out_ptr, count) };

    for v in out.iter_mut() {
        *v = f64::NAN;
    }
    if length == 0 || count < length + 1 {
        return count;
    }

    let len_f = length as f64;
    let len_m1 = (length - 1) as f64;

    let mut tr_sum = inp[2] - inp[3]; // bar 0 high - low
    for i in 1..length {
        let base = i * STRIDE;
        let h = inp[base + 2];
        let l = inp[base + 3];
        let pc = inp[(i - 1) * STRIDE + 4];
        let tr = (h - l).max((h - pc).abs()).max((l - pc).abs());
        tr_sum += tr;
    }
    let mut atr = tr_sum / len_f;
    out[length - 1] = atr;

    for i in length..count {
        let base = i * STRIDE;
        let h = inp[base + 2];
        let l = inp[base + 3];
        let pc = inp[(i - 1) * STRIDE + 4];
        let tr = (h - l).max((h - pc).abs()).max((l - pc).abs());
        atr = (atr * len_m1 + tr) / len_f;
        out[i] = atr;
    }
    count
}

/// Wilder's RSI over packed `[t,o,h,l,c,v]` candles. Writes `f64::NAN` for warmup slots.
#[no_mangle]
pub extern "C" fn calc_rsi(
    in_ptr: *const f64,
    count: usize,
    length: usize,
    out_ptr: *mut f64,
) -> usize {
    if in_ptr.is_null() || out_ptr.is_null() || count == 0 {
        return 0;
    }
    let inp = unsafe { slice::from_raw_parts(in_ptr, count * STRIDE) };
    let out = unsafe { slice::from_raw_parts_mut(out_ptr, count) };

    for v in out.iter_mut() {
        *v = f64::NAN;
    }
    if length == 0 || count <= length {
        return count;
    }

    let len_f = length as f64;
    let len_m1 = (length - 1) as f64;
    let mut avg_gain = 0.0_f64;
    let mut avg_loss = 0.0_f64;

    for i in 1..=length {
        let diff = inp[i * STRIDE + 4] - inp[(i - 1) * STRIDE + 4];
        if diff > 0.0 {
            avg_gain += diff;
        } else {
            avg_loss -= diff;
        }
    }
    avg_gain /= len_f;
    avg_loss /= len_f;
    out[length] = if avg_loss == 0.0 {
        100.0
    } else {
        100.0 - 100.0 / (1.0 + avg_gain / avg_loss)
    };

    for i in (length + 1)..count {
        let diff = inp[i * STRIDE + 4] - inp[(i - 1) * STRIDE + 4];
        let gain = if diff > 0.0 { diff } else { 0.0 };
        let loss = if diff < 0.0 { -diff } else { 0.0 };
        avg_gain = (avg_gain * len_m1 + gain) / len_f;
        avg_loss = (avg_loss * len_m1 + loss) / len_f;
        out[i] = if avg_loss == 0.0 {
            100.0
        } else {
            100.0 - 100.0 / (1.0 + avg_gain / avg_loss)
        };
    }
    count
}

#[inline(always)]
fn js_round_decimals(val: f64, factor: f64) -> f64 {
    if factor <= 0.0 {
        val
    } else {
        (val * factor + 0.5).floor() / factor
    }
}

/// Linear O(N + M) two-pointer combiner for sorted Bid and Ask OHLCV streams into MID candles.
/// Pass `decimals < 0` to skip rounding. Preserves OHLC invariants and handles missing sides.
#[no_mangle]
pub extern "C" fn combine_bid_ask_mid(
    bid_ptr: *const f64,
    bid_len: usize,
    ask_ptr: *const f64,
    ask_len: usize,
    decimals: i32,
    out_ptr: *mut f64,
) -> usize {
    if out_ptr.is_null() {
        return 0;
    }
    let total_cap = bid_len + ask_len;
    if total_cap == 0 {
        return 0;
    }
    let bid = if bid_len > 0 && !bid_ptr.is_null() {
        unsafe { slice::from_raw_parts(bid_ptr, bid_len * STRIDE) }
    } else {
        &[]
    };
    let ask = if ask_len > 0 && !ask_ptr.is_null() {
        unsafe { slice::from_raw_parts(ask_ptr, ask_len * STRIDE) }
    } else {
        &[]
    };
    let out = unsafe { slice::from_raw_parts_mut(out_ptr, total_cap * STRIDE) };

    let factor = if decimals >= 0 && decimals <= 10 {
        10.0_f64.powi(decimals)
    } else {
        0.0
    };

    let mut i: usize = 0;
    let mut j: usize = 0;
    let mut k: usize = 0;

    while i < bid_len && j < ask_len {
        let bi = i * STRIDE;
        let aj = j * STRIDE;
        let bt = bid[bi];
        let at = ask[aj];
        let ob = k * STRIDE;

        if bt < at {
            out[ob] = bt;
            out[ob + 1] = js_round_decimals(bid[bi + 1], factor);
            out[ob + 2] = js_round_decimals(bid[bi + 2], factor);
            out[ob + 3] = js_round_decimals(bid[bi + 3], factor);
            out[ob + 4] = js_round_decimals(bid[bi + 4], factor);
            out[ob + 5] = bid[bi + 5];
            i += 1;
            k += 1;
        } else if at < bt {
            out[ob] = at;
            out[ob + 1] = js_round_decimals(ask[aj + 1], factor);
            out[ob + 2] = js_round_decimals(ask[aj + 2], factor);
            out[ob + 3] = js_round_decimals(ask[aj + 3], factor);
            out[ob + 4] = js_round_decimals(ask[aj + 4], factor);
            out[ob + 5] = ask[aj + 5];
            j += 1;
            k += 1;
        } else {
            let o = js_round_decimals((bid[bi + 1] + ask[aj + 1]) * 0.5, factor);
            let raw_h = js_round_decimals((bid[bi + 2] + ask[aj + 2]) * 0.5, factor);
            let raw_l = js_round_decimals((bid[bi + 3] + ask[aj + 3]) * 0.5, factor);
            let c = js_round_decimals((bid[bi + 4] + ask[aj + 4]) * 0.5, factor);
            let bv = bid[bi + 5];
            let av = ask[aj + 5];
            out[ob] = bt;
            out[ob + 1] = o;
            out[ob + 2] = o.max(c).max(raw_h).max(raw_l);
            out[ob + 3] = o.min(c).min(raw_h).min(raw_l);
            out[ob + 4] = c;
            out[ob + 5] = if bv > 0.0 { bv } else { av };
            i += 1;
            j += 1;
            k += 1;
        }
    }

    while i < bid_len {
        let bi = i * STRIDE;
        let ob = k * STRIDE;
        out[ob] = bid[bi];
        out[ob + 1] = js_round_decimals(bid[bi + 1], factor);
        out[ob + 2] = js_round_decimals(bid[bi + 2], factor);
        out[ob + 3] = js_round_decimals(bid[bi + 3], factor);
        out[ob + 4] = js_round_decimals(bid[bi + 4], factor);
        out[ob + 5] = bid[bi + 5];
        i += 1;
        k += 1;
    }

    while j < ask_len {
        let aj = j * STRIDE;
        let ob = k * STRIDE;
        out[ob] = ask[aj];
        out[ob + 1] = js_round_decimals(ask[aj + 1], factor);
        out[ob + 2] = js_round_decimals(ask[aj + 2], factor);
        out[ob + 3] = js_round_decimals(ask[aj + 3], factor);
        out[ob + 4] = js_round_decimals(ask[aj + 4], factor);
        out[ob + 5] = ask[aj + 5];
        j += 1;
        k += 1;
    }

    k
}

