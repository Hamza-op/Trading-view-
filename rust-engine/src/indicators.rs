//! Native Rust/WebAssembly implementations of QuantReplay's heavy overlay indicators:
//!   1. Gaussian-KDE Volume Profile (`calc_volume_profile_kde`)
//!   2. MSNR Key Levels (`calc_msnr_key_levels`)
//!   3. SMC Inducement & Structure (`calc_inducement_structure`)
//!   4. Alchemist Entry Points ISC 1.0 (`calc_alchemist_entries`)
//!
//! All kernels operate directly on flat packed `f64` candle buffers (stride = 6:
//! `[time, open, high, low, close, volume]`) with zero external crates and write
//! results into caller-owned flat `f64` buffers (or internal static output buffers
//! exposed via getter pointers) to eliminate per-call JS object allocation churn.

use std::slice;

const STRIDE: usize = 6;
const VP_BIN_STRIDE: usize = 5; // [raw, buy, sell, kde, in_va]
const VP_NODE_STRIDE: usize = 7; // [price, low, high, bin_idx, density, prominence, vol_share]
pub const VP_META_LEN: usize = 13;

// MSNR level record stride: 17 f64 values per level
// [0] kind_code (0=R,1=S,2=RBS,3=SBR,4=OCL_BULL,5=OCL_BEAR,6=QM_BULL,7=QM_BEAR,8=OB_BULL,9=OB_BEAR,10=GAP_BULL,11=GAP_BEAR)
// [1] side (0=bull, 1=bear)
// [2] price
// [3] zone_top
// [4] zone_bottom
// [5] invalidation_price
// [6] origin_idx
// [7] origin_time
// [8] confirm_idx
// [9] confirm_time
// [10] end_time
// [11] used (0/1)
// [12] first_tap_idx (-1 if none)
// [13] invalidated (0/1)
// [14] invalidated_idx (-1 if none)
// [15] touches
// [16] is_miss (0/1)
const MSNR_REC_STRIDE: usize = 17;

// IDM swept/active record stride: 9 f64 values
// [0] seq_id
// [1] direction (0=bullish, 1=bearish)
// [2] price
// [3] origin_idx
// [4] origin_time
// [5] confirmed_idx
// [6] confirmed_time
// [7] swept_idx (-1 if active)
// [8] swept_price (NaN if active)
const IDM_REC_STRIDE: usize = 9;

// Structure event record stride: 8 f64 values
// [0] seq_id
// [1] kind (0=BOS, 1=CHoCH, 2=SWEEP)
// [2] direction (0=bullish, 1=bearish)
// [3] price
// [4] from_idx
// [5] from_time
// [6] to_idx
// [7] to_time
const ST_REC_STRIDE: usize = 8;

// Alchemist signal record stride: 19 f64 values
// [0] idx
// [1] time
// [2] side (0=buy, 1=sell)
// [3] entry_price
// [4] sl_price
// [5] tp_price
// [6] rr
// [7] poi_kind (0..9 matching MSNR kind_code)
// [8] poi_price
// [9] poi_origin_idx
// [10] poi_confirm_idx
// [11] has_htf_refined (0/1)
// [12] has_inducement (0/1)
// [13] session_code (0=ASIA,1=LONDON,2=NY_AM,3=NY_PM)
// [14] session_play_code (0=asia_sweep,1=asia_fibo,2=session_sweep,3=micro_cycle,4=all_session)
// [15] qt_quarter_num (1..4)
// [16] qt_model_code (0=AMDX,1=XAMD_REV,2=AMDX_REV)
// [17] has_smt (0/1)
// [18] asia_play_code (0=asia_sweep,1=asia_fibo,2=killzone)

// Reusable single-threaded WASM output buffer (WASM linear memory is single-threaded)
static mut SHARED_OUT: Vec<f64> = Vec::new();
static mut LAST_OUT_LEN: usize = 0;

#[inline(always)]
fn shared_out_mut() -> &'static mut Vec<f64> {
    unsafe { &mut *std::ptr::addr_of_mut!(SHARED_OUT) }
}

#[no_mangle]
pub extern "C" fn get_last_out_ptr() -> *const f64 {
    let buf = shared_out_mut();
    buf.as_ptr()
}

#[no_mangle]
pub extern "C" fn get_last_out_len() -> usize {
    unsafe { LAST_OUT_LEN }
}

#[inline(always)]
fn set_last_out_len(len: usize) {
    unsafe {
        LAST_OUT_LEN = len;
    }
}

#[inline(always)]
fn clamp_f64(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

#[inline(always)]
fn c_time(inp: &[f64], i: usize) -> f64 {
    inp[i * STRIDE]
}
#[inline(always)]
fn c_open(inp: &[f64], i: usize) -> f64 {
    inp[i * STRIDE + 1]
}
#[inline(always)]
fn c_high(inp: &[f64], i: usize) -> f64 {
    inp[i * STRIDE + 2]
}
#[inline(always)]
fn c_low(inp: &[f64], i: usize) -> f64 {
    inp[i * STRIDE + 3]
}
#[inline(always)]
fn c_close(inp: &[f64], i: usize) -> f64 {
    inp[i * STRIDE + 4]
}
#[inline(always)]
fn c_vol(inp: &[f64], i: usize) -> f64 {
    inp[i * STRIDE + 5]
}

#[inline(always)]
fn js_round(v: f64) -> f64 {
    (v + 0.5).floor()
}

/// Computes Wilder's ATR into a Vec<f64> (NaN for warmup slots) matching `calculations.ts` exactly.
fn compute_atr_vec(inp: &[f64], count: usize, length: usize) -> Vec<f64> {
    let mut out = vec![f64::NAN; count];
    if length == 0 || count < length + 1 {
        return out;
    }
    let len_f = length as f64;
    let len_m1 = (length - 1) as f64;

    let mut tr_sum = c_high(inp, 0) - c_low(inp, 0);
    for i in 1..length {
        let h = c_high(inp, i);
        let l = c_low(inp, i);
        let pc = c_close(inp, i - 1);
        let tr = (h - l).max((h - pc).abs()).max((l - pc).abs());
        tr_sum += tr;
    }
    let mut atr = tr_sum / len_f;
    out[length - 1] = atr;

    for i in length..count {
        let h = c_high(inp, i);
        let l = c_low(inp, i);
        let pc = c_close(inp, i - 1);
        let tr = (h - l).max((h - pc).abs()).max((l - pc).abs());
        atr = (atr * len_m1 + tr) / len_f;
        out[i] = atr;
    }
    out
}

/// Computes EMA over closes matching `calculations.ts` exactly.
fn compute_ema_close_vec(inp: &[f64], count: usize, length: usize) -> Vec<f64> {
    let mut out = vec![f64::NAN; count];
    if length == 0 || count < length {
        return out;
    }
    let k = 2.0 / ((length + 1) as f64);
    let one_m_k = 1.0 - k;
    let mut sum = 0.0;
    for i in 0..length {
        sum += c_close(inp, i);
    }
    let mut ema = sum / (length as f64);
    out[length - 1] = ema;
    for i in length..count {
        ema = c_close(inp, i) * k + ema * one_m_k;
        out[i] = ema;
    }
    out
}

// ============================================================================
// 1. Gaussian-KDE Volume Profile & HVN/LVN Detector
// ============================================================================

struct VpNodeRec {
    price: f64,
    low: f64,
    high: f64,
    bin_idx: usize,
    density: f64,
    prominence: f64,
    vol_share: f64,
}

struct VpResultInternal {
    num_bins: usize,
    poc_idx: usize,
    val_idx: usize,
    vah_idx: usize,
    total_volume: f64,
    min_price: f64,
    max_price: f64,
    bin_size: f64,
    atr: f64,
    data_mode: f64, // 0 = volume, 1 = tpo_fallback
    raw_vols: Vec<f64>,
    buy_vols: Vec<f64>,
    sell_vols: Vec<f64>,
    kde: Vec<f64>,
    hvns: Vec<VpNodeRec>,
    lvns: Vec<VpNodeRec>,
}

fn compute_volume_profile_internal(
    inp: &[f64],
    count: usize,
    start_idx: usize,
    end_idx: usize,
    bins_opt: usize,
    kde_bw_atr: f64,
    va_pct: f64,
    hvn_prom: f64,
    lvn_prom: f64,
    max_nodes_opt: usize,
) -> Option<VpResultInternal> {
    if count == 0 {
        return None;
    }
    let s = start_idx.min(count - 1);
    let e = end_idx.min(count - 1);
    if e < s || (e - s + 1) < 5 {
        return None;
    }

    let num_bins = bins_opt.clamp(24, 128);
    let bw_atr = clamp_f64(kde_bw_atr, 0.08, 1.2);
    let va_frac = clamp_f64(if va_pct > 1.0 { va_pct / 100.0 } else { va_pct }, 0.5, 0.95);
    let hvn_p = clamp_f64(hvn_prom, 0.05, 0.6);
    let lvn_p = clamp_f64(lvn_prom, 0.04, 0.6);
    let max_nodes = max_nodes_opt.clamp(1, 8);

    let mut min_price = f64::INFINITY;
    let mut max_price = f64::NEG_INFINITY;
    let mut sum_vol = 0.0_f64;

    for i in s..=e {
        let l = c_low(inp, i);
        let h = c_high(inp, i);
        let v = c_vol(inp, i);
        if l < min_price {
            min_price = l;
        }
        if h > max_price {
            max_price = h;
        }
        if v.is_finite() && v > 0.0 {
            sum_vol += v;
        }
    }

    let price_range = max_price - min_price;
    if !price_range.is_finite() || price_range <= 0.0 {
        return None;
    }

    let is_tpo = sum_vol <= 0.0;
    let bin_size = price_range / (num_bins as f64);
    let inv_bin_size = 1.0 / bin_size;

    let mut raw_vols = vec![0.0_f64; num_bins];
    let mut buy_vols = vec![0.0_f64; num_bins];
    let mut sell_vols = vec![0.0_f64; num_bins];
    let n_max = (num_bins - 1) as isize;

    for i in s..=e {
        let o = c_open(inp, i);
        let h = c_high(inp, i);
        let l = c_low(inp, i);
        let c = c_close(inp, i);
        let v_raw = c_vol(inp, i);
        let bar_vol = if !is_tpo {
            if v_raw.is_finite() && v_raw > 0.0 { v_raw } else { 0.0 }
        } else {
            1.0
        };
        if bar_vol <= 0.0 {
            continue;
        }

        let bar_range = h - l;
        let buy_frac = if bar_range > 0.0 {
            clamp_f64((c - l) / bar_range, 0.15, 0.85)
        } else if c >= o {
            0.6
        } else {
            0.4
        };
        let sell_frac = 1.0 - buy_frac;

        let lo_bin = (((l - min_price) * inv_bin_size).floor() as isize).clamp(0, n_max) as usize;
        let hi_bin = (((h - min_price) * inv_bin_size).floor() as isize).clamp(0, n_max) as usize;

        let b_low = o.min(c);
        let b_high = o.max(c);
        let b_lo_bin = (((b_low - min_price) * inv_bin_size).floor() as isize)
            .clamp(lo_bin as isize, hi_bin as isize) as usize;
        let b_hi_bin = (((b_high - min_price) * inv_bin_size).floor() as isize)
            .clamp(b_lo_bin as isize, hi_bin as isize) as usize;

        let full_share = (bar_vol * 0.4) / ((hi_bin - lo_bin + 1) as f64);
        let body_share = (bar_vol * 0.6) / ((b_hi_bin - b_lo_bin + 1) as f64);
        let full_buy = full_share * buy_frac;
        let full_sell = full_share * sell_frac;
        let body_buy = body_share * buy_frac;
        let body_sell = body_share * sell_frac;

        for b in lo_bin..=hi_bin {
            raw_vols[b] += full_share;
            buy_vols[b] += full_buy;
            sell_vols[b] += full_sell;
        }
        for b in b_lo_bin..=b_hi_bin {
            raw_vols[b] += body_share;
            buy_vols[b] += body_buy;
            sell_vols[b] += body_sell;
        }
    }

    // CBOT 70% Value Area
    let mid_idx = ((num_bins - 1) as f64) * 0.5;
    let mut total_volume = 0.0_f64;
    let mut poc_idx = 0usize;
    let mut max_vol = -1.0_f64;
    for i in 0..num_bins {
        let v = raw_vols[i].max(0.0);
        total_volume += v;
        if v > max_vol || (v == max_vol && ((i as f64) - mid_idx).abs() < ((poc_idx as f64) - mid_idx).abs()) {
            max_vol = v;
            poc_idx = i;
        }
    }

    let (val_idx, vah_idx) = if total_volume <= 0.0 {
        poc_idx = mid_idx.floor() as usize;
        (0usize, num_bins - 1)
    } else {
        let target = total_volume * clamp_f64(va_frac, 0.1, 0.99);
        let mut val_i = poc_idx;
        let mut vah_i = poc_idx;
        let mut acc = raw_vols[poc_idx].max(0.0);
        while acc < target && (val_i > 0 || vah_i < num_bins - 1) {
            let up1 = if vah_i + 1 < num_bins { raw_vols[vah_i + 1].max(0.0) } else { -1.0 };
            let up2 = if vah_i + 2 < num_bins { raw_vols[vah_i + 2].max(0.0) } else { 0.0 };
            let up_pair = if up1 >= 0.0 { up1 + up2 } else { -1.0 };
            let up_step = if vah_i + 2 < num_bins { 2 } else if vah_i + 1 < num_bins { 1 } else { 0 };

            let dn1 = if val_i >= 1 { raw_vols[val_i - 1].max(0.0) } else { -1.0 };
            let dn2 = if val_i >= 2 { raw_vols[val_i - 2].max(0.0) } else { 0.0 };
            let dn_pair = if dn1 >= 0.0 { dn1 + dn2 } else { -1.0 };
            let dn_step = if val_i >= 2 { 2 } else if val_i >= 1 { 1 } else { 0 };

            if up_step == 0 && dn_step == 0 {
                break;
            }
            if up_pair > dn_pair || (up_pair == dn_pair && up_step > 0 && dn_step == 0) {
                vah_i += up_step;
                acc += up_pair.max(0.0);
            } else if dn_step > 0 {
                val_i -= dn_step;
                acc += dn_pair.max(0.0);
            } else {
                vah_i += up_step;
                acc += up_pair.max(0.0);
            }
        }
        (val_i, vah_i)
    };

    // Slice ATR (period 14, last 28 bars)
    let atr_from = s.max((e + 1).saturating_sub(28));
    let mut atr_sum = 0.0_f64;
    let mut atr_n = 0usize;
    for i in atr_from..=e {
        let h = c_high(inp, i);
        let l = c_low(inp, i);
        let prev_close = if i > s { c_close(inp, i - 1) } else { c_open(inp, i) };
        let tr = (h - l).max((h - prev_close).abs()).max((l - prev_close).abs());
        if tr.is_finite() && tr > 0.0 {
            atr_sum += tr;
            atr_n += 1;
        }
    }
    let atr = if atr_n > 0 { atr_sum / (atr_n as f64) } else { price_range / 12.0 };

    // Boundary-renormalized Gaussian KDE
    let sigma_price = (bin_size * 1.2).max(atr * bw_atr);
    let sigma_bin = clamp_f64(sigma_price / bin_size, 0.9, (num_bins as f64) / 5.0);
    let sigma = sigma_bin.max(0.6);
    let radius = ((sigma * 3.0).ceil() as usize).max(2).min(num_bins - 1);
    let two_sig_sq = 2.0 * sigma * sigma;

    let mut weights = vec![0.0_f64; radius + 1];
    for k in 0..=radius {
        let kf = k as f64;
        weights[k] = (-(kf * kf) / two_sig_sq).exp();
    }

    let mut kde = vec![0.0_f64; num_bins];
    let mut global_max = 0.0_f64;
    for i in 0..num_bins {
        let j_start = i.saturating_sub(radius);
        let j_end = (i + radius).min(num_bins - 1);
        let mut num = 0.0_f64;
        let mut den = 0.0_f64;
        for j in j_start..=j_end {
            let d = if i >= j { i - j } else { j - i };
            let w = weights[d];
            num += raw_vols[j] * w;
            den += w;
        }
        let val = if den > 0.0 { num / den } else { 0.0 };
        kde[i] = val;
        if val > global_max {
            global_max = val;
        }
    }
    if global_max > 0.0 {
        let inv_max = 1.0 / global_max;
        for v in kde.iter_mut() {
            *v *= inv_max;
        }
    }

    // Peak & valley detection
    let mut hvns: Vec<VpNodeRec> = Vec::new();
    let mut lvns: Vec<VpNodeRec> = Vec::new();

    if num_bins >= 5 {
        let mut raw_peaks: Vec<usize> = Vec::new();
        let mut i = 1usize;
        while i < num_bins - 1 {
            if kde[i] > kde[i - 1] {
                let mut j = i;
                while j + 1 < num_bins - 1 && kde[j + 1] == kde[i] {
                    j += 1;
                }
                if kde[j] > kde[j + 1] {
                    raw_peaks.push(js_round(((i + j) as f64) * 0.5) as usize);
                }
                i = j + 1;
            } else {
                i += 1;
            }
        }
        if raw_peaks.is_empty() {
            let mut best = 0usize;
            for k in 1..num_bins {
                if kde[k] > kde[best] {
                    best = k;
                }
            }
            raw_peaks.push(best);
        }

        // Actual global max (0 if all zero)
        let mut g_max = 0.0_f64;
        for &v in &kde {
            if v > g_max {
                g_max = v;
            }
        }

        #[derive(Clone, Copy)]
        struct CandPeak {
            idx: usize,
            density: f64,
            prominence: f64,
            ref_base: f64,
        }

        let mut candidates: Vec<CandPeak> = Vec::with_capacity(raw_peaks.len());
        for &idx in &raw_peaks {
            let h = kde[idx];
            let mut left_min = h;
            let mut l = idx;
            while l > 0 {
                l -= 1;
                if kde[l] < left_min {
                    left_min = kde[l];
                }
                if kde[l] > h {
                    break;
                }
            }
            let mut right_min = h;
            for r in (idx + 1)..num_bins {
                if kde[r] < right_min {
                    right_min = kde[r];
                }
                if kde[r] > h {
                    break;
                }
            }
            let is_global = h >= g_max - 1e-9;
            let ref_base = if is_global { left_min.min(right_min) } else { left_min.max(right_min) };
            let prominence = (h - ref_base).max(0.0);
            candidates.push(CandPeak { idx, density: h, prominence, ref_base });
        }

        let min_sep = (js_round(sigma_bin * 1.4) as usize).max(2);

        let mut ranked: Vec<CandPeak> = candidates
            .iter()
            .copied()
            .filter(|p| p.density >= 0.32 && (p.prominence >= hvn_p || p.density >= g_max - 1e-9))
            .collect();
        ranked.sort_by(|a, b| {
            let sa = a.density * 0.6 + a.prominence * 0.4;
            let sb = b.density * 0.6 + b.prominence * 0.4;
            sb.total_cmp(&sa)
        });

        let mut selected: Vec<CandPeak> = Vec::with_capacity(max_nodes);
        for p in ranked {
            let too_close = selected.iter().any(|s| {
                let d = if s.idx >= p.idx { s.idx - p.idx } else { p.idx - s.idx };
                d < min_sep
            });
            if too_close {
                continue;
            }
            selected.push(p);
            if selected.len() >= max_nodes {
                break;
            }
        }

        let max_half_hvn = ((sigma_bin * 1.1).ceil() as usize).clamp(1, 4);
        for p in selected {
            let threshold = p.ref_base + p.prominence * 0.58;
            let mut lo = p.idx;
            while lo > 0 && p.idx - lo < max_half_hvn && kde[lo - 1] >= threshold {
                lo -= 1;
            }
            let mut hi = p.idx;
            while hi < num_bins - 1 && hi - p.idx < max_half_hvn && kde[hi + 1] >= threshold {
                hi += 1;
            }
            let mut vol_sum = 0.0_f64;
            for b in lo..=hi {
                vol_sum += raw_vols[b];
            }
            hvns.push(VpNodeRec {
                price: min_price + (p.idx as f64) * bin_size + bin_size * 0.5,
                low: min_price + (lo as f64) * bin_size,
                high: min_price + ((hi + 1) as f64) * bin_size,
                bin_idx: p.idx,
                density: p.density,
                prominence: p.prominence,
                vol_share: if total_volume > 0.0 { vol_sum / total_volume } else { 0.0 },
            });
        }

        // Structural LVNs strictly between qualifying peaks
        let mut structural: Vec<CandPeak> = candidates
            .iter()
            .copied()
            .filter(|p| p.density >= 0.28 && (p.prominence >= hvn_p * 0.65 || p.density >= g_max - 1e-9))
            .collect();
        structural.sort_by_key(|p| p.idx);

        let mut clean_peaks: Vec<CandPeak> = Vec::with_capacity(structural.len());
        for p in structural {
            if let Some(prev) = clean_peaks.last_mut() {
                if p.idx - prev.idx < min_sep {
                    if p.density > prev.density {
                        *prev = p;
                    }
                    continue;
                }
            }
            clean_peaks.push(p);
        }

        let max_half_lvn = ((sigma_bin * 0.9).ceil() as usize).clamp(1, 3);
        let mut cand_lvns: Vec<VpNodeRec> = Vec::new();
        if clean_peaks.len() >= 2 {
            for k in 0..(clean_peaks.len() - 1) {
                let p_left = clean_peaks[k];
                let p_right = clean_peaks[k + 1];
                if p_right.idx - p_left.idx < 2 {
                    continue;
                }
                let mut min_idx = p_left.idx + 1;
                let mut min_val = kde[min_idx];
                for b in (p_left.idx + 2)..p_right.idx {
                    if kde[b] < min_val {
                        min_val = kde[b];
                        min_idx = b;
                    }
                }
                let flank_h = p_left.density.min(p_right.density);
                let valley_depth = (flank_h - min_val).max(0.0);
                if valley_depth < lvn_p || min_val > flank_h * 0.72 {
                    continue;
                }
                let lv_thresh = min_val + valley_depth * 0.32;
                let mut lo = min_idx;
                while lo > p_left.idx + 1 && min_idx - lo < max_half_lvn && kde[lo - 1] <= lv_thresh {
                    lo -= 1;
                }
                let mut hi = min_idx;
                while hi < p_right.idx - 1 && hi - min_idx < max_half_lvn && kde[hi + 1] <= lv_thresh {
                    hi += 1;
                }
                let mut vol_sum = 0.0_f64;
                for b in lo..=hi {
                    vol_sum += raw_vols[b];
                }
                cand_lvns.push(VpNodeRec {
                    price: min_price + (min_idx as f64) * bin_size + bin_size * 0.5,
                    low: min_price + (lo as f64) * bin_size,
                    high: min_price + ((hi + 1) as f64) * bin_size,
                    bin_idx: min_idx,
                    density: min_val,
                    prominence: valley_depth,
                    vol_share: if total_volume > 0.0 { vol_sum / total_volume } else { 0.0 },
                });
            }
        }
        cand_lvns.sort_by(|a, b| b.prominence.total_cmp(&a.prominence));
        cand_lvns.truncate(max_nodes);
        lvns = cand_lvns;
    }

    Some(VpResultInternal {
        num_bins,
        poc_idx,
        val_idx,
        vah_idx,
        total_volume,
        min_price,
        max_price,
        bin_size,
        atr,
        data_mode: if is_tpo { 1.0 } else { 0.0 },
        raw_vols,
        buy_vols,
        sell_vols,
        kde,
        hvns,
        lvns,
    })
}

/// Computes full Gaussian-KDE Volume Profile into the shared output buffer.
/// Output layout:
///   - header (VP_META_LEN = 13): [num_bins, poc_idx, val_idx, vah_idx, total_vol, min_price, max_price, bin_size, atr, data_mode, hvn_count, lvn_count, bar_count]
///   - bins (num_bins * 5): [raw, buy, sell, kde, in_va]
///   - hvns (hvn_count * 7): [price, low, high, bin_idx, density, prominence, vol_share]
///   - lvns (lvn_count * 7): [price, low, high, bin_idx, density, prominence, vol_share]
#[no_mangle]
pub extern "C" fn calc_volume_profile_kde(
    in_ptr: *const f64,
    count: usize,
    start_idx: usize,
    end_idx: usize,
    bins: usize,
    kde_bw_atr: f64,
    va_pct: f64,
    hvn_prom: f64,
    lvn_prom: f64,
    max_nodes: usize,
) -> usize {
    if in_ptr.is_null() || count == 0 {
        set_last_out_len(0);
        return 0;
    }
    let inp = unsafe { slice::from_raw_parts(in_ptr, count * STRIDE) };
    let res = match compute_volume_profile_internal(
        inp, count, start_idx, end_idx, bins, kde_bw_atr, va_pct, hvn_prom, lvn_prom, max_nodes,
    ) {
        Some(r) => r,
        None => {
            set_last_out_len(0);
            return 0;
        }
    };

    let s = start_idx.min(count - 1);
    let e = end_idx.min(count - 1);
    let bar_count = e - s + 1;
    let total_len = VP_META_LEN
        + res.num_bins * VP_BIN_STRIDE
        + res.hvns.len() * VP_NODE_STRIDE
        + res.lvns.len() * VP_NODE_STRIDE;

    let out = shared_out_mut();
    out.clear();
    out.reserve(total_len);
    out.extend_from_slice(&[
        res.num_bins as f64,
        res.poc_idx as f64,
        res.val_idx as f64,
        res.vah_idx as f64,
        res.total_volume,
        res.min_price,
        res.max_price,
        res.bin_size,
        res.atr,
        res.data_mode,
        res.hvns.len() as f64,
        res.lvns.len() as f64,
        bar_count as f64,
    ]);
    for b in 0..res.num_bins {
        out.push(res.raw_vols[b]);
        out.push(res.buy_vols[b]);
        out.push(res.sell_vols[b]);
        out.push(res.kde[b]);
        out.push(if b >= res.val_idx && b <= res.vah_idx { 1.0 } else { 0.0 });
    }
    for n in &res.hvns {
        out.extend_from_slice(&[n.price, n.low, n.high, n.bin_idx as f64, n.density, n.prominence, n.vol_share]);
    }
    for n in &res.lvns {
        out.extend_from_slice(&[n.price, n.low, n.high, n.bin_idx as f64, n.density, n.prominence, n.vol_share]);
    }
    set_last_out_len(out.len());
    out.len()
}

// ============================================================================
//// 2. MSNR Key Levels Engine (all 8 body-based levels, strictly causal)
// ============================================================================

#[inline(always)]
fn msnr_priority(kind: u8) -> u8 {
    match kind {
        6 | 7 => 6,   // QM_BULL, QM_BEAR
        10 | 11 => 5, // GAP_BULL, GAP_BEAR
        8 | 9 => 4,   // OB_BULL, OB_BEAR
        2 | 3 => 3,   // RBS, SBR
        4 | 5 => 2,   // OCL_BULL, OCL_BEAR
        _ => 1,       // R, S
    }
}

#[derive(Clone)]
struct MsnrRec {
    kind: u8,
    side: u8, // 0 = bull, 1 = bear
    price: f64,
    zone_top: f64,
    zone_bottom: f64,
    invalidation_price: f64,
    origin_idx: usize,
    origin_time: f64,
    confirm_idx: usize,
    confirm_time: f64,
    end_time: f64,
    used: bool,
    first_tap_idx: i32,
    invalidated: bool,
    invalidated_idx: i32,
    touches: u32,
    is_miss: bool,
}

#[derive(Clone, Copy)]
struct BodyPivot {
    idx: usize,
    turn_end_idx: usize,
    time: f64,
    confirm_idx: usize,
    confirm_time: f64,
    price: f64,
    invalidation_price: f64,
    is_high: bool,
}

#[inline(always)]
fn eval_lifecycle(
    inp: &[f64],
    count: usize,
    start_idx: usize,
    price: f64,
    side: u8,
    invalidation_price: f64,
    close_invalidation: f64,
    wick_invalidates: bool,
    tap_price: f64,
    require_latest_on_side: bool,
    ref_atr: f64,
) -> (bool, i32, bool, i32, f64, u32, bool) {
    let last_time = c_time(inp, count - 1);
    let last_close = c_close(inp, count - 1);
    let mut used = false;
    let mut first_tap_idx: i32 = -1;
    let mut invalidated = false;
    let mut invalidated_idx: i32 = -1;
    let mut touches: u32 = 0;
    let mut had_near_approach = false;
    let mut is_miss = false;

    let near_tol = (ref_atr * 0.22).max(tap_price.abs() * 0.0002);
    let rebound_tol = (ref_atr * 0.35).max(tap_price.abs() * 0.0003);

    let is_bear = side == 1;
    for j in (start_idx + 1)..count {
        let base = j * STRIDE;
        let h = inp[base + 2];
        let l = inp[base + 3];
        let c = inp[base + 4];
        let broken = if is_bear {
            (wick_invalidates && h > invalidation_price) || c > close_invalidation
        } else {
            (wick_invalidates && l < invalidation_price) || c < close_invalidation
        };
        if broken {
            invalidated = true;
            invalidated_idx = j as i32;
            break;
        }
        let tapped = if is_bear { h >= tap_price } else { l <= tap_price };
        if tapped {
            touches += 1;
            if first_tap_idx < 0 {
                first_tap_idx = j as i32;
            }
            used = true;
            is_miss = false;
        } else if !used {
            let dist = if is_bear { tap_price - h } else { l - tap_price };
            if dist > 0.0 && dist <= near_tol {
                had_near_approach = true;
            }
            if had_near_approach {
                let close_dist = if is_bear { tap_price - c } else { c - tap_price };
                if close_dist >= rebound_tol {
                    is_miss = true;
                }
            }
        }
    }

    if require_latest_on_side && !invalidated {
        if is_bear && last_close > price {
            invalidated = true;
            invalidated_idx = (count - 1) as i32;
        } else if !is_bear && last_close < price {
            invalidated = true;
            invalidated_idx = (count - 1) as i32;
        }
    }

    if used || invalidated {
        is_miss = false;
    }

    let mitigated_idx = if invalidated_idx >= 0 && first_tap_idx >= 0 && used {
        invalidated_idx.min(first_tap_idx)
    } else if invalidated_idx >= 0 {
        invalidated_idx
    } else if used && first_tap_idx >= 0 {
        first_tap_idx
    } else {
        -1
    };
    let end_time = if mitigated_idx >= 0 {
        c_time(inp, mitigated_idx as usize)
    } else {
        last_time
    };
    (used, first_tap_idx, invalidated, invalidated_idx, end_time, touches, is_miss)
}

fn compute_msnr_levels_internal(
    inp: &[f64],
    count: usize,
    atr_arr: &[f64],
    swing_len_opt: usize,
    max_levels_opt: usize,
    flags: u32,
) -> Vec<MsnrRec> {
    if count < 6 {
        return Vec::new();
    }
    let swing_len = swing_len_opt.clamp(1, 12);
    let max_levels = max_levels_opt.clamp(1, 100);
    let show_sr = (flags & 1) != 0;
    let show_flip = (flags & 2) != 0;
    let show_ocl = (flags & 4) != 0;
    let show_qm = (flags & 8) != 0;
    let show_ob = (flags & 16) != 0;
    let include_historical = (flags & 64) != 0;
    let only_valid = if include_historical { false } else { (flags & 32) != 0 };
    let show_gap = (flags & 128) != 0;
    let show_unfresh = !include_historical && (flags & 256) != 0;

    let keep_by_validity = |used: bool, invalidated: bool| -> bool {
        if !only_valid {
            return true;
        }
        if invalidated {
            return false;
        }
        if show_unfresh {
            true
        } else {
            !used
        }
    };

    let mut avg_range = 0.0_f64;
    let r_start = count.saturating_sub(60);
    for i in r_start..count {
        avg_range += (c_high(inp, i) - c_low(inp, i)).max(0.0);
    }
    avg_range = (avg_range / ((count - r_start).max(1) as f64)).max(1e-9);

    let get_atr = |idx: usize| -> f64 {
        let v = atr_arr[idx];
        if v.is_finite() && v > 0.0 { v } else { avg_range }
    };

    let mut pivots: Vec<BodyPivot> = Vec::with_capacity(count / 8);

    // 1. Line-chart body/close structural pivots (R [A] & S [V])
    if count >= swing_len * 2 + 2 {
        for i in swing_len..(count - swing_len) {
            let curr_c = c_close(inp, i);
            let mut is_close_peak = true;
            let mut is_close_trough = true;
            for k in (i - swing_len)..=(i + swing_len) {
                if k == i {
                    continue;
                }
                let kc = c_close(inp, k);
                if if k < i { kc > curr_c } else { kc >= curr_c } {
                    is_close_peak = false;
                }
                if if k < i { kc < curr_c } else { kc <= curr_c } {
                    is_close_trough = false;
                }
                if !is_close_peak && !is_close_trough {
                    break;
                }
            }
            if !is_close_peak && !is_close_trough {
                continue;
            }

            let prev_c = c_close(inp, i - 1);
            let curr_o = c_open(inp, i);
            let curr_h = c_high(inp, i);
            let curr_l = c_low(inp, i);
            let next_h = c_high(inp, i + 1);
            let next_l = c_low(inp, i + 1);
            let next_c = c_close(inp, i + 1);

            let curr_bull = curr_c >= curr_o;
            let curr_bear = curr_c <= curr_o;
            let is_a_turn = is_close_peak && (curr_bull || curr_c > prev_c) && next_c < curr_c;
            let is_v_turn = is_close_trough && (curr_bear || curr_c < prev_c) && next_c > curr_c;

            let confirm_idx = i + swing_len;
            let confirm_time = c_time(inp, confirm_idx);
            let curr_time = c_time(inp, i);

            if is_a_turn {
                pivots.push(BodyPivot {
                    idx: i,
                    turn_end_idx: i + 1,
                    time: curr_time,
                    confirm_idx,
                    confirm_time,
                    price: curr_c,
                    invalidation_price: curr_h.max(next_h),
                    is_high: true,
                });
            }
            if is_v_turn {
                pivots.push(BodyPivot {
                    idx: i,
                    turn_end_idx: i + 1,
                    time: curr_time,
                    confirm_idx,
                    confirm_time,
                    price: curr_c,
                    invalidation_price: curr_l.min(next_l),
                    is_high: false,
                });
            }
        }
    }

    let mut all_levels: Vec<MsnrRec> = Vec::with_capacity(pivots.len() * 2);

    // 1 & 2. R/S + exact body-close RBS/SBR flips
    if show_sr || show_flip {
        for p in &pivots {
            let mut close_break_idx: Option<usize> = None;
            if show_flip {
                for j in (p.turn_end_idx + 1)..count {
                    let c = c_close(inp, j);
                    if if p.is_high { c > p.price } else { c < p.price } {
                        close_break_idx = Some(j);
                        break;
                    }
                }
            }

            if show_sr {
                let side = if p.is_high { 1u8 } else { 0u8 };
                let (used, first_tap_idx, invalidated, invalidated_idx, end_time, touches, is_miss) =
                    eval_lifecycle(
                        inp,
                        count,
                        p.turn_end_idx,
                        p.price,
                        side,
                        p.invalidation_price,
                        p.price,
                        true,
                        p.price,
                        !include_historical,
                        get_atr(p.turn_end_idx),
                    );
                if keep_by_validity(used, invalidated) {
                    all_levels.push(MsnrRec {
                        kind: if p.is_high { 0 } else { 1 },
                        side,
                        price: p.price,
                        zone_top: p.price,
                        zone_bottom: p.price,
                        invalidation_price: p.invalidation_price,
                        origin_idx: p.idx,
                        origin_time: p.time,
                        confirm_idx: p.confirm_idx,
                        confirm_time: p.confirm_time,
                        end_time,
                        used,
                        first_tap_idx,
                        invalidated,
                        invalidated_idx,
                        touches,
                        is_miss,
                    });
                }
            }

            if show_flip {
                if let Some(break_idx) = close_break_idx {
                    let break_h = c_high(inp, break_idx);
                    let break_l = c_low(inp, break_idx);
                    let break_t = c_time(inp, break_idx);
                    let flip_inv = if p.is_high {
                        p.price.min(break_l)
                    } else {
                        p.price.max(break_h)
                    };
                    let side = if p.is_high { 0u8 } else { 1u8 };
                    let (used, first_tap_idx, invalidated, invalidated_idx, end_time, touches, is_miss) =
                        eval_lifecycle(
                            inp,
                            count,
                            break_idx,
                            p.price,
                            side,
                            flip_inv,
                            p.price,
                            false,
                            p.price,
                            !include_historical,
                            get_atr(break_idx),
                        );
                    if keep_by_validity(used, invalidated) {
                        all_levels.push(MsnrRec {
                            kind: if p.is_high { 2 } else { 3 },
                            side,
                            price: p.price,
                            zone_top: p.price,
                            zone_bottom: p.price,
                            invalidation_price: flip_inv,
                            origin_idx: p.idx,
                            origin_time: p.time,
                            confirm_idx: break_idx,
                            confirm_time: break_t,
                            end_time,
                            used,
                            first_tap_idx,
                            invalidated,
                            invalidated_idx,
                            touches,
                            is_miss,
                        });
                    }
                }
            }
        }
    }

    // 3. True GAP Levels (GAP_BULL / GAP_BEAR) & Open Candle Levels (OCL_BULL / OCL_BEAR)
    if show_gap || show_ocl {
        for i in 2..count {
            let ao = c_open(inp, i - 1);
            let ah = c_high(inp, i - 1);
            let al = c_low(inp, i - 1);
            let ac = c_close(inp, i - 1);
            let at = c_time(inp, i - 1);
            let bo = c_open(inp, i);
            let bh = c_high(inp, i);
            let bl = c_low(inp, i);
            let bc = c_close(inp, i);
            let bt = c_time(inp, i);

            let a_range = (ah - al).max(0.0);
            let b_range = (bh - bl).max(0.0);
            if a_range <= 0.0 || b_range <= 0.0 {
                continue;
            }
            let atr_val = get_atr(i);
            let gap = bo - ac;
            let abs_gap = gap.abs();
            let min_gap = (atr_val * 0.08).max(ac.abs() * 0.00025);
            let mut emitted_gap_on_bar = false;

            if show_gap && abs_gap >= min_gap {
                let is_bull_gap = gap > 0.0 && bc > ac && bl > ac;
                let is_bear_gap = gap < 0.0 && bc < ac && bh < ac;

                if is_bull_gap || is_bear_gap {
                    emitted_gap_on_bar = true;
                    let level_price = ac;
                    let z_top = ac.max(bo);
                    let z_bot = ac.min(bo);
                    let inv = if is_bull_gap { al.min(ac) } else { ah.max(ac) };
                    let side = if is_bull_gap { 0u8 } else { 1u8 };

                    let (used, first_tap_idx, invalidated, invalidated_idx, end_time, touches, is_miss) =
                        eval_lifecycle(
                            inp,
                            count,
                            i,
                            level_price,
                            side,
                            inv,
                            level_price,
                            false,
                            level_price,
                            !include_historical,
                            atr_val,
                        );
                    if keep_by_validity(used, invalidated) {
                        all_levels.push(MsnrRec {
                            kind: if is_bull_gap { 10 } else { 11 },
                            side,
                            price: level_price,
                            zone_top: z_top,
                            zone_bottom: z_bot,
                            invalidation_price: inv,
                            origin_idx: i - 1,
                            origin_time: at,
                            confirm_idx: i,
                            confirm_time: bt,
                            end_time,
                            used,
                            first_tap_idx,
                            invalidated,
                            invalidated_idx,
                            touches,
                            is_miss,
                        });
                    }

                    if show_flip {
                        let mut gap_break_idx: Option<usize> = None;
                        for j in (i + 1)..count {
                            let c = c_close(inp, j);
                            if if is_bull_gap { c < level_price } else { c > level_price } {
                                gap_break_idx = Some(j);
                                break;
                            }
                        }
                        if let Some(gb_idx) = gap_break_idx {
                            let flip_side = if is_bull_gap { 1u8 } else { 0u8 };
                            let flip_inv = if flip_side == 0 {
                                level_price.min(c_low(inp, gb_idx))
                            } else {
                                level_price.max(c_high(inp, gb_idx))
                            };
                            let (f_used, f_tap, f_inv, f_inv_idx, f_end, f_touches, f_miss) =
                                eval_lifecycle(
                                    inp,
                                    count,
                                    gb_idx,
                                    level_price,
                                    flip_side,
                                    flip_inv,
                                    level_price,
                                    false,
                                    level_price,
                                    !include_historical,
                                    get_atr(gb_idx),
                                );
                            if keep_by_validity(f_used, f_inv) {
                                all_levels.push(MsnrRec {
                                    kind: if flip_side == 0 { 2 } else { 3 },
                                    side: flip_side,
                                    price: level_price,
                                    zone_top: level_price,
                                    zone_bottom: level_price,
                                    invalidation_price: flip_inv,
                                    origin_idx: i - 1,
                                    origin_time: at,
                                    confirm_idx: gb_idx,
                                    confirm_time: c_time(inp, gb_idx),
                                    end_time: f_end,
                                    used: f_used,
                                    first_tap_idx: f_tap,
                                    invalidated: f_inv,
                                    invalidated_idx: f_inv_idx,
                                    touches: f_touches,
                                    is_miss: f_miss,
                                });
                            }
                        }
                    }
                }
            }

            if show_ocl && !emitted_gap_on_bar {
                let a_ratio = (ac - ao).abs() / a_range;
                let b_body = (bc - bo).abs();
                let b_ratio = b_body / b_range;
                if a_ratio < 0.4 || b_ratio < 0.4 || b_body < 0.4 * atr_val {
                    continue;
                }

                let is_bull_ocl =
                    ac > ao && bc > bo && (bc - ao) >= 1.0 * atr_val && bc > ac && bh > ah;
                let is_bear_ocl =
                    ac < ao && bc < bo && (ao - bc) >= 1.0 * atr_val && bc < ac && bl < al;

                if is_bull_ocl || is_bear_ocl {
                    let level_price = ac;
                    let side = if is_bull_ocl { 0u8 } else { 1u8 };
                    let inv = if is_bull_ocl { al } else { ah };
                    let z_top = ac.max(bo);
                    let z_bot = ac.min(bo);
                    let (used, first_tap_idx, invalidated, invalidated_idx, end_time, touches, is_miss) =
                        eval_lifecycle(
                            inp,
                            count,
                            i,
                            level_price,
                            side,
                            inv,
                            ao,
                            true,
                            level_price,
                            !include_historical,
                            atr_val,
                        );
                    if keep_by_validity(used, invalidated) {
                        all_levels.push(MsnrRec {
                            kind: if is_bull_ocl { 4 } else { 5 },
                            side,
                            price: level_price,
                            zone_top: z_top,
                            zone_bottom: z_bot,
                            invalidation_price: inv,
                            origin_idx: i,
                            origin_time: bt,
                            confirm_idx: i,
                            confirm_time: bt,
                            end_time,
                            used,
                            first_tap_idx,
                            invalidated,
                            invalidated_idx,
                            touches,
                            is_miss,
                        });
                    }
                }
            }
        }
    }

    // 4. Quasimodo (QM_BEAR & QM_BULL) using O(P) two-pointer window
    if show_qm && pivots.len() >= 3 {
        let high_pivots: Vec<BodyPivot> = pivots.iter().copied().filter(|p| p.is_high).collect();
        let low_pivots: Vec<BodyPivot> = pivots.iter().copied().filter(|p| !p.is_high).collect();

        let mut lp_ptr = 0usize;
        for h in 1..high_pivots.len() {
            let h2 = high_pivots[h];
            let h1 = high_pivots[h - 1];
            if h2.invalidation_price <= h1.invalidation_price {
                continue;
            }
            while lp_ptr < low_pivots.len() && low_pivots[lp_ptr].idx <= h1.idx {
                lp_ptr += 1;
            }
            let mut min_low: Option<BodyPivot> = None;
            let mut scan = lp_ptr;
            while scan < low_pivots.len() && low_pivots[scan].idx < h2.idx {
                let cur = low_pivots[scan];
                if min_low.map_or(true, |m| cur.invalidation_price < m.invalidation_price) {
                    min_low = Some(cur);
                }
                scan += 1;
            }
            let l1 = match min_low {
                Some(v) => v,
                None => continue,
            };
            let mut break_idx: Option<usize> = None;
            for j in (h2.idx + 1)..count {
                if c_close(inp, j) > h2.invalidation_price || c_high(inp, j) > h2.invalidation_price {
                    break;
                }
                if c_close(inp, j) < l1.invalidation_price {
                    break_idx = Some(j);
                    break;
                }
            }
            if let Some(b_idx) = break_idx {
                let confirm_idx = b_idx.max(h2.confirm_idx);
                let (used, first_tap_idx, invalidated, invalidated_idx, end_time, touches, is_miss) =
                    eval_lifecycle(
                        inp,
                        count,
                        b_idx,
                        h1.price,
                        1,
                        h2.invalidation_price,
                        h2.invalidation_price,
                        true,
                        h1.price,
                        !include_historical,
                        get_atr(b_idx),
                    );
                if keep_by_validity(used, invalidated) {
                    all_levels.push(MsnrRec {
                        kind: 7, // QM_BEAR
                        side: 1,
                        price: h1.price,
                        zone_top: h1.price,
                        zone_bottom: h1.price,
                        invalidation_price: h2.invalidation_price,
                        origin_idx: h1.idx,
                        origin_time: h1.time,
                        confirm_idx,
                        confirm_time: c_time(inp, confirm_idx),
                        end_time,
                        used,
                        first_tap_idx,
                        invalidated,
                        invalidated_idx,
                        touches,
                        is_miss,
                    });
                }
            }
        }

        let mut hp_ptr = 0usize;
        for l in 1..low_pivots.len() {
            let l2 = low_pivots[l];
            let l1 = low_pivots[l - 1];
            if l2.invalidation_price >= l1.invalidation_price {
                continue;
            }
            while hp_ptr < high_pivots.len() && high_pivots[hp_ptr].idx <= l1.idx {
                hp_ptr += 1;
            }
            let mut max_high: Option<BodyPivot> = None;
            let mut scan = hp_ptr;
            while scan < high_pivots.len() && high_pivots[scan].idx < l2.idx {
                let cur = high_pivots[scan];
                if max_high.map_or(true, |m| cur.invalidation_price > m.invalidation_price) {
                    max_high = Some(cur);
                }
                scan += 1;
            }
            let h1 = match max_high {
                Some(v) => v,
                None => continue,
            };
            let mut break_idx: Option<usize> = None;
            for j in (l2.idx + 1)..count {
                if c_close(inp, j) < l2.invalidation_price || c_low(inp, j) < l2.invalidation_price {
                    break;
                }
                if c_close(inp, j) > h1.invalidation_price {
                    break_idx = Some(j);
                    break;
                }
            }
            if let Some(b_idx) = break_idx {
                let confirm_idx = b_idx.max(l2.confirm_idx);
                let (used, first_tap_idx, invalidated, invalidated_idx, end_time, touches, is_miss) =
                    eval_lifecycle(
                        inp,
                        count,
                        b_idx,
                        l1.price,
                        0,
                        l2.invalidation_price,
                        l2.invalidation_price,
                        true,
                        l1.price,
                        !include_historical,
                        get_atr(b_idx),
                    );
                if keep_by_validity(used, invalidated) {
                    all_levels.push(MsnrRec {
                        kind: 6, // QM_BULL
                        side: 0,
                        price: l1.price,
                        zone_top: l1.price,
                        zone_bottom: l1.price,
                        invalidation_price: l2.invalidation_price,
                        origin_idx: l1.idx,
                        origin_time: l1.time,
                        confirm_idx,
                        confirm_time: c_time(inp, confirm_idx),
                        end_time,
                        used,
                        first_tap_idx,
                        invalidated,
                        invalidated_idx,
                        touches,
                        is_miss,
                    });
                }
            }
        }
    }

    // 5. Engulfing × Strong OB
    if show_ob {
        for k in 3..(count - 1) {
            let ob_o = c_open(inp, k);
            let ob_h = c_high(inp, k);
            let ob_l = c_low(inp, k);
            let ob_c = c_close(inp, k);
            let prev_low = c_low(inp, k - 1).min(c_low(inp, k - 2)).min(c_low(inp, k - 3));
            let prev_high = c_high(inp, k - 1).max(c_high(inp, k - 2)).max(c_high(inp, k - 3));
            let ob_top = ob_o.max(ob_c);
            let ob_bot = ob_o.min(ob_c);
            let atr_val = get_atr(k);

            if ob_l < prev_low {
                let mut confirm_idx: Option<usize> = None;
                for offset in 1..=2 {
                    let e = k + offset;
                    if e >= count {
                        break;
                    }
                    if offset == 2 && c_low(inp, k + 1) < ob_l {
                        break;
                    }
                    let el = c_low(inp, e);
                    if el < ob_l {
                        break;
                    }
                    let eo = c_open(inp, e);
                    let eh = c_high(inp, e);
                    let ec = c_close(inp, e);
                    let e_rng = (eh - el).max(0.0);
                    if ec > eo
                        && e_rng > 0.0
                        && (ec - eo).abs() / e_rng >= 0.45
                        && ec > ob_top
                        && ec > ob_h
                        && (ec - ob_l) >= 0.85 * atr_val
                    {
                        confirm_idx = Some(e);
                        break;
                    }
                }
                if let Some(ci) = confirm_idx {
                    let (used, first_tap_idx, invalidated, invalidated_idx, end_time, touches, is_miss) =
                        eval_lifecycle(
                            inp,
                            count,
                            ci,
                            ob_top,
                            0,
                            ob_l,
                            ob_l,
                            true,
                            ob_top,
                            !include_historical,
                            get_atr(ci),
                        );
                    if keep_by_validity(used, invalidated) {
                        all_levels.push(MsnrRec {
                            kind: 8, // OB_BULL
                            side: 0,
                            price: ob_top,
                            zone_top: ob_top,
                            zone_bottom: ob_bot,
                            invalidation_price: ob_l,
                            origin_idx: k,
                            origin_time: c_time(inp, k),
                            confirm_idx: ci,
                            confirm_time: c_time(inp, ci),
                            end_time,
                            used,
                            first_tap_idx,
                            invalidated,
                            invalidated_idx,
                            touches,
                            is_miss,
                        });
                    }
                }
            }

            if ob_h > prev_high {
                let mut confirm_idx: Option<usize> = None;
                for offset in 1..=2 {
                    let e = k + offset;
                    if e >= count {
                        break;
                    }
                    if offset == 2 && c_high(inp, k + 1) > ob_h {
                        break;
                    }
                    let eh = c_high(inp, e);
                    if eh > ob_h {
                        break;
                    }
                    let eo = c_open(inp, e);
                    let el = c_low(inp, e);
                    let ec = c_close(inp, e);
                    let e_rng = (eh - el).max(0.0);
                    if ec < eo
                        && e_rng > 0.0
                        && (ec - eo).abs() / e_rng >= 0.45
                        && ec < ob_bot
                        && ec < ob_l
                        && (ob_h - ec) >= 0.85 * atr_val
                    {
                        confirm_idx = Some(e);
                        break;
                    }
                }
                if let Some(ci) = confirm_idx {
                    let (used, first_tap_idx, invalidated, invalidated_idx, end_time, touches, is_miss) =
                        eval_lifecycle(
                            inp,
                            count,
                            ci,
                            ob_bot,
                            1,
                            ob_h,
                            ob_h,
                            true,
                            ob_bot,
                            !include_historical,
                            get_atr(ci),
                        );
                    if keep_by_validity(used, invalidated) {
                        all_levels.push(MsnrRec {
                            kind: 9, // OB_BEAR
                            side: 1,
                            price: ob_bot,
                            zone_top: ob_top,
                            zone_bottom: ob_bot,
                            invalidation_price: ob_h,
                            origin_idx: k,
                            origin_time: c_time(inp, k),
                            confirm_idx: ci,
                            confirm_time: c_time(inp, ci),
                            end_time,
                            used,
                            first_tap_idx,
                            invalidated,
                            invalidated_idx,
                            touches,
                            is_miss,
                        });
                    }
                }
            }
        }
    }

    // 6. Prioritization & same-side deduplication
    if include_historical {
        all_levels.sort_by_key(|a| a.confirm_idx);
        let mut hist_deduped: Vec<MsnrRec> = Vec::with_capacity(all_levels.len());
        for lv in all_levels {
            let min_sep = (avg_range * 0.15).max(lv.price.abs() * 0.0001);
            let mut dup = false;
            for d in hist_deduped.iter().rev() {
                if lv.confirm_idx - d.confirm_idx > 6 {
                    break;
                }
                if d.side == lv.side && (d.price - lv.price).abs() < min_sep {
                    dup = true;
                    break;
                }
            }
            if !dup {
                hist_deduped.push(lv);
            }
        }
        return hist_deduped;
    }

    let kind_weight = |k: u8| -> f64 {
        match k {
            6 | 7 => 1.45,   // QM
            10 | 11 => 1.40, // GAP
            2 | 3 => 1.25,   // RBS / SBR
            8 | 9 => 1.15,   // Strong OB
            4 | 5 => 1.10,   // OCL
            _ => 1.0,        // R / S
        }
    };
    let ref_close = c_close(inp, count - 1);

    all_levels.sort_by(|a, b| {
        let a_valid = !a.used && !a.invalidated;
        let b_valid = !b.used && !b.invalidated;
        if a_valid != b_valid {
            return if a_valid { std::cmp::Ordering::Less } else { std::cmp::Ordering::Greater };
        }
        let a_score = (a.price - ref_close).abs() / kind_weight(a.kind);
        let b_score = (b.price - ref_close).abs() / kind_weight(b.kind);
        let sd = a_score.total_cmp(&b_score);
        if sd != std::cmp::Ordering::Equal {
            return sd;
        }
        let pd = msnr_priority(b.kind).cmp(&msnr_priority(a.kind));
        if pd != std::cmp::Ordering::Equal {
            return pd;
        }
        b.confirm_idx.cmp(&a.confirm_idx)
    });

    let mut deduped: Vec<MsnrRec> = Vec::with_capacity(max_levels);
    for lv in all_levels {
        let min_sep = (avg_range * 0.35).max(lv.price.abs() * 0.0002);
        let too_close = deduped.iter().any(|d| {
            d.side == lv.side
                && d.used == lv.used
                && d.invalidated == lv.invalidated
                && (d.price - lv.price).abs() < min_sep
        });
        if !too_close {
            deduped.push(lv);
            if deduped.len() >= max_levels {
                break;
            }
        }
    }
    deduped.sort_by_key(|a| a.confirm_idx);
    deduped
}

/// Exported Rust WASM entry point for MSNR Key Levels.
/// Returns number of levels written into the shared output buffer (stride = 17 f64s/level).
#[no_mangle]
pub extern "C" fn calc_msnr_key_levels(
    in_ptr: *const f64,
    count: usize,
    swing_len: usize,
    max_levels: usize,
    flags: u32,
) -> usize {
    if in_ptr.is_null() || count < 6 {
        set_last_out_len(0);
        return 0;
    }
    let inp = unsafe { slice::from_raw_parts(in_ptr, count * STRIDE) };
    let atr_len = 14usize.min(count.saturating_sub(2).max(2));
    let atr_arr = compute_atr_vec(inp, count, atr_len);
    let levels = compute_msnr_levels_internal(inp, count, &atr_arr, swing_len, max_levels, flags);

    let out = shared_out_mut();
    out.clear();
    out.reserve(levels.len() * MSNR_REC_STRIDE);
    for lv in &levels {
        out.extend_from_slice(&[
            lv.kind as f64,
            lv.side as f64,
            lv.price,
            lv.zone_top,
            lv.zone_bottom,
            lv.invalidation_price,
            lv.origin_idx as f64,
            lv.origin_time,
            lv.confirm_idx as f64,
            lv.confirm_time,
            lv.end_time,
            if lv.used { 1.0 } else { 0.0 },
            lv.first_tap_idx as f64,
            if lv.invalidated { 1.0 } else { 0.0 },
            lv.invalidated_idx as f64,
            lv.touches as f64,
            if lv.is_miss { 1.0 } else { 0.0 },
        ]);
    }
    set_last_out_len(out.len());
    levels.len()
}

// ============================================================================
// 3. Zero-Lookahead SMC Inducement (IDM) & Structure Engine
// ============================================================================

#[derive(Clone, Copy)]
struct StructPt {
    price: f64,
    index: usize,
    time: f64,
}

#[derive(Clone, Copy)]
struct IdmStateRec {
    seq: u32,
    dir: u8, // 0=bullish, 1=bearish
    price: f64,
    origin_idx: usize,
    origin_time: f64,
    confirmed_idx: usize,
    confirmed_time: f64,
    swept_idx: i32,
    swept_price: f64,
}

#[derive(Clone, Copy)]
struct StEvRec {
    seq: u32,
    kind: u8, // 0=BOS, 1=CHoCH, 2=SWEEP
    dir: u8,
    price: f64,
    from_idx: usize,
    from_time: f64,
    to_idx: usize,
    to_time: f64,
}

fn find_extreme_in_window(inp: &[f64], count: usize, from_idx: usize, to_idx: usize, is_high: bool) -> StructPt {
    let start = from_idx.min(count - 1);
    let end = to_idx.min(count - 1).max(start);
    let mut best_idx = start;
    let mut best_px = if is_high { c_high(inp, start) } else { c_low(inp, start) };
    for i in (start + 1)..=end {
        let v = if is_high { c_high(inp, i) } else { c_low(inp, i) };
        if if is_high { v >= best_px } else { v <= best_px } {
            best_px = v;
            best_idx = i;
        }
    }
    StructPt { price: best_px, index: best_idx, time: c_time(inp, best_idx) }
}

#[inline(always)]
fn is_causal_pivot(inp: &[f64], count: usize, p_idx: usize, len: usize, is_high: bool) -> bool {
    if p_idx < len || p_idx + len >= count {
        return false;
    }
    let center = if is_high { c_high(inp, p_idx) } else { c_low(inp, p_idx) };
    for k in (p_idx - len)..=(p_idx + len) {
        if k == p_idx {
            continue;
        }
        let val = if is_high { c_high(inp, k) } else { c_low(inp, k) };
        if if is_high { val > center } else { val < center } {
            return false;
        }
        if k < p_idx && val == center {
            return false;
        }
    }
    true
}

fn find_last_valid_pullback_in_leg(
    inp: &[f64],
    count: usize,
    start_idx: usize,
    end_idx: usize,
    is_bull: bool,
    atr: &[f64],
    min_pb_atr: f64,
) -> Option<StructPt> {
    if end_idx <= start_idx + 1 || end_idx >= count {
        return None;
    }
    let mut leg_extreme = if is_bull { c_high(inp, start_idx) } else { c_low(inp, start_idx) };
    let mut mother_opp = if is_bull { c_low(inp, start_idx) } else { c_high(inp, start_idx) };
    let protected_price = mother_opp;
    let mut in_pb = false;
    let mut pb_ext: Option<StructPt> = None;
    let mut last_valid: Option<StructPt> = None;

    for i in (start_idx + 1)..=end_idx {
        let o = c_open(inp, i);
        let h = c_high(inp, i);
        let l = c_low(inp, i);
        let c = c_close(inp, i);
        let t = c_time(inp, i);
        let raw_atr = atr[i];
        let atr_val = if raw_atr.is_finite() && raw_atr > 0.0 { raw_atr } else { 0.0 };
        let min_depth = if min_pb_atr > 0.0 { atr_val * min_pb_atr } else { 0.0 };

        if is_bull {
            if let Some(lv) = last_valid {
                if l < lv.price {
                    last_valid = None;
                }
            }
            let broke_mother = l < mother_opp;
            let broke_high = h > leg_extreme;
            if broke_mother && broke_high {
                if c >= o {
                    let cand = match pb_ext {
                        Some(p) if in_pb && p.price < l => p,
                        _ => StructPt { price: l, index: i, time: t },
                    };
                    if cand.index > start_idx && cand.price > protected_price && (leg_extreme - cand.price) >= min_depth {
                        last_valid = Some(cand);
                    }
                } else if let Some(p) = pb_ext {
                    if in_pb && p.index > start_idx && p.price > protected_price && (leg_extreme - p.price) >= min_depth {
                        last_valid = Some(p);
                    }
                }
                leg_extreme = h;
                mother_opp = l;
                in_pb = false;
                pb_ext = None;
            } else if broke_high {
                if let Some(p) = pb_ext {
                    if in_pb && p.index > start_idx && p.price > protected_price && (leg_extreme - p.price) >= min_depth {
                        last_valid = Some(p);
                    }
                }
                leg_extreme = h;
                mother_opp = l;
                in_pb = false;
                pb_ext = None;
            } else if in_pb {
                if let Some(ref mut p) = pb_ext {
                    if l < p.price {
                        *p = StructPt { price: l, index: i, time: t };
                    }
                }
            } else if broke_mother {
                in_pb = true;
                pb_ext = Some(StructPt { price: l, index: i, time: t });
            }
        } else {
            if let Some(lv) = last_valid {
                if h > lv.price {
                    last_valid = None;
                }
            }
            let broke_mother = h > mother_opp;
            let broke_low = l < leg_extreme;
            if broke_mother && broke_low {
                if c < o {
                    let cand = match pb_ext {
                        Some(p) if in_pb && p.price > h => p,
                        _ => StructPt { price: h, index: i, time: t },
                    };
                    if cand.index > start_idx && cand.price < protected_price && (cand.price - leg_extreme) >= min_depth {
                        last_valid = Some(cand);
                    }
                } else if let Some(p) = pb_ext {
                    if in_pb && p.index > start_idx && p.price < protected_price && (p.price - leg_extreme) >= min_depth {
                        last_valid = Some(p);
                    }
                }
                leg_extreme = l;
                mother_opp = h;
                in_pb = false;
                pb_ext = None;
            } else if broke_low {
                if let Some(p) = pb_ext {
                    if in_pb && p.index > start_idx && p.price < protected_price && (p.price - leg_extreme) >= min_depth {
                        last_valid = Some(p);
                    }
                }
                leg_extreme = l;
                mother_opp = h;
                in_pb = false;
                pb_ext = None;
            } else if in_pb {
                if let Some(ref mut p) = pb_ext {
                    if h > p.price {
                        *p = StructPt { price: h, index: i, time: t };
                    }
                }
            } else if broke_mother {
                in_pb = true;
                pb_ext = Some(StructPt { price: h, index: i, time: t });
            }
        }
    }
    last_valid
}

/// Exported Rust WASM entry point for SMC Inducement & Structure.
/// Output header (15 f64s):
///   [0] trend (-1=null, 0=bull, 1=bear)
///   [1] idm_swept_in_leg (0/1)
///   [2] has_active_idm (0/1)
///   [3] has_protected (0/1), [4] prot_price, [5] prot_idx, [6] prot_time
///   [7] has_confirmed_target (0/1), [8] ct_price, [9] ct_idx, [10] ct_time
///   [11] has_provisional (0/1), [12] prov_price, [13] prov_idx, [14] prov_time
///   [15] swept_count, [16] events_count   (total meta = 17 f64s)
/// Followed by:
///   - optional active_idm (9 f64s if has_active_idm == 1)
///   - swept_idms (swept_count * 9 f64s)
///   - structure_events (events_count * 8 f64s)
#[no_mangle]
pub extern "C" fn calc_inducement_structure(
    in_ptr: *const f64,
    count: usize,
    mode: u32,           // 0 = mechanical, 1 = swing
    swing_len_opt: usize,
    min_pb_atr_opt: f64,
    bos_wick: u32,       // 0 = close, 1 = wick
    max_hist_opt: usize,
) -> usize {
    let swing_len = swing_len_opt.clamp(2, 12);
    if in_ptr.is_null() || count < swing_len * 2 + 2 {
        set_last_out_len(0);
        return 0;
    }
    let inp = unsafe { slice::from_raw_parts(in_ptr, count * STRIDE) };
    let is_mechanical = mode == 0;
    let is_wick = bos_wick != 0;
    let min_pb_atr = clamp_f64(min_pb_atr_opt, 0.0, 1.5);
    let max_history = max_hist_opt.clamp(1, 12);
    let atr = compute_atr_vec(inp, count, 14);
    let internal_sw_len = (swing_len / 2).max(1).min(4);

    let mut seed_ph: Option<StructPt> = None;
    let mut seed_pl: Option<StructPt> = None;
    let mut trend: i32 = -1; // -1 none, 0 bull, 1 bear
    let mut protected: Option<StructPt> = None;
    let mut confirmed_target: Option<StructPt> = None;
    let mut leg_extreme: Option<StructPt> = None;
    let mut mother_opp = 0.0_f64;
    let mut in_pb = false;
    let mut pb_ext: Option<StructPt> = None;
    let mut active_idm: Option<IdmStateRec> = None;
    let mut idm_swept_in_leg = false;
    let mut ret_extreme: Option<StructPt> = None;

    let mut swept_idms: Vec<IdmStateRec> = Vec::with_capacity(64);
    let mut st_events: Vec<StEvRec> = Vec::with_capacity(128);
    let mut seq: u32 = 0;

    macro_rules! init_new_leg {
        ($dir:expr, $new_prot:expr, $break_idx:expr) => {{
            let _dir: i32 = $dir;
            let _np: StructPt = $new_prot;
            let _bi: usize = $break_idx;
            trend = _dir;
            protected = Some(_np);
            confirmed_target = None;
            idm_swept_in_leg = false;
            ret_extreme = None;
            in_pb = false;
            pb_ext = None;
            let _is_bull = _dir == 0;
            let _h = c_high(inp, _bi);
            let _l = c_low(inp, _bi);
            let _t = c_time(inp, _bi);
            leg_extreme = Some(StructPt { price: if _is_bull { _h } else { _l }, index: _bi, time: _t });
            mother_opp = if _is_bull { _l } else { _h };

            active_idm = None;
            if is_mechanical {
                if let Some(_pb) = find_last_valid_pullback_in_leg(inp, count, _np.index, _bi, _is_bull, &atr, min_pb_atr) {
                    seq += 1;
                    active_idm = Some(IdmStateRec {
                        seq,
                        dir: _dir as u8,
                        price: _pb.price,
                        origin_idx: _pb.index,
                        origin_time: _pb.time,
                        confirmed_idx: _bi,
                        confirmed_time: _t,
                        swept_idx: -1,
                        swept_price: f64::NAN,
                    });
                }
            }
        }};
    }

    for i in 0..count {
        let o = c_open(inp, i);
        let h = c_high(inp, i);
        let l = c_low(inp, i);
        let c = c_close(inp, i);
        let t = c_time(inp, i);

        if trend < 0 {
            if i >= swing_len * 2 {
                let p_idx = i - swing_len;
                if is_causal_pivot(inp, count, p_idx, swing_len, true) {
                    seed_ph = Some(StructPt { price: c_high(inp, p_idx), index: p_idx, time: c_time(inp, p_idx) });
                }
                if is_causal_pivot(inp, count, p_idx, swing_len, false) {
                    seed_pl = Some(StructPt { price: c_low(inp, p_idx), index: p_idx, time: c_time(inp, p_idx) });
                }
            }
            if let (Some(ph), Some(pl)) = (seed_ph, seed_pl) {
                let bull_brk = if is_wick { h > ph.price } else { c > ph.price };
                let bear_brk = if is_wick { l < pl.price } else { c < pl.price };
                if bull_brk && !bear_brk {
                    let sl = find_extreme_in_window(inp, count, ph.index, i, false);
                    init_new_leg!(0, sl, i);
                } else if bear_brk && !bull_brk {
                    let sh = find_extreme_in_window(inp, count, pl.index, i, true);
                    init_new_leg!(1, sh, i);
                }
            }
            continue;
        }

        let mut prot = match protected {
            Some(p) => p,
            None => continue,
        };
        let mut lex = match leg_extreme {
            Some(p) => p,
            None => continue,
        };
        let raw_atr = atr[i];
        let atr_val = if raw_atr.is_finite() && raw_atr > 0.0 { raw_atr } else { 0.0 };
        let min_depth = if min_pb_atr > 0.0 { atr_val * min_pb_atr } else { 0.0 };

        if trend == 0 {
            let choch = if is_wick { l < prot.price } else { c < prot.price };
            if choch {
                if let Some(mut idm) = active_idm.take() {
                    if l < idm.price {
                        idm.swept_idx = i as i32;
                        idm.swept_price = l;
                        swept_idms.push(idm);
                    }
                }
                seq += 1;
                st_events.push(StEvRec { seq, kind: 1, dir: 1, price: prot.price, from_idx: prot.index, from_time: prot.time, to_idx: i, to_time: t });
                let nsh = find_extreme_in_window(inp, count, prot.index, i, true);
                init_new_leg!(1, nsh, i);
                continue;
            }
            if !is_wick && l < prot.price && c >= prot.price {
                if let Some(mut idm) = active_idm {
                    if l < idm.price {
                        idm.swept_idx = i as i32;
                        idm.swept_price = l;
                        swept_idms.push(idm);
                        active_idm = None;
                        idm_swept_in_leg = true;
                        if confirmed_target.is_none() {
                            confirmed_target = Some(lex);
                        }
                    }
                }
                seq += 1;
                st_events.push(StEvRec { seq, kind: 2, dir: 1, price: prot.price, from_idx: prot.index, from_time: prot.time, to_idx: i, to_time: t });
                prot = StructPt { price: l, index: i, time: t };
                protected = Some(prot);
                if ret_extreme.map_or(true, |r| l <= r.price) {
                    ret_extreme = Some(StructPt { price: l, index: i, time: t });
                }
                continue;
            }
            if idm_swept_in_leg {
                if let Some(ct) = confirmed_target {
                    if ret_extreme.map_or(true, |r| l <= r.price) {
                        ret_extreme = Some(StructPt { price: l, index: i, time: t });
                    }
                    let bos = if is_wick { h > ct.price } else { c > ct.price };
                    if bos {
                        seq += 1;
                        st_events.push(StEvRec { seq, kind: 0, dir: 0, price: ct.price, from_idx: ct.index, from_time: ct.time, to_idx: i, to_time: t });
                        let nsl = ret_extreme.unwrap_or_else(|| find_extreme_in_window(inp, count, ct.index, i, false));
                        init_new_leg!(0, nsl, i);
                        continue;
                    }
                    if !is_wick && h > ct.price && c <= ct.price {
                        seq += 1;
                        st_events.push(StEvRec { seq, kind: 2, dir: 0, price: ct.price, from_idx: ct.index, from_time: ct.time, to_idx: i, to_time: t });
                        let np = StructPt { price: h, index: i, time: t };
                        confirmed_target = Some(np);
                        leg_extreme = Some(np);
                        continue;
                    }
                    continue;
                }
            }
            if let Some(mut idm) = active_idm {
                if l < idm.price {
                    if h > lex.price && c < o {
                        lex = StructPt { price: h, index: i, time: t };
                    }
                    idm.swept_idx = i as i32;
                    idm.swept_price = l;
                    swept_idms.push(idm);
                    active_idm = None;
                    idm_swept_in_leg = true;
                    confirmed_target = Some(lex);
                    ret_extreme = Some(find_extreme_in_window(inp, count, lex.index, i, false));
                    in_pb = false;
                    pb_ext = None;
                    continue;
                }
            }
            if is_mechanical {
                let broke_mother = l < mother_opp;
                let broke_high = h > lex.price;
                if broke_mother && broke_high {
                    if c >= o {
                        let cand = match pb_ext {
                            Some(p) if in_pb && p.price < l => p,
                            _ => StructPt { price: l, index: i, time: t },
                        };
                        if cand.index > prot.index && cand.price > prot.price && (lex.price - cand.price) >= min_depth {
                            seq += 1;
                            active_idm = Some(IdmStateRec { seq, dir: 0, price: cand.price, origin_idx: cand.index, origin_time: cand.time, confirmed_idx: i, confirmed_time: t, swept_idx: -1, swept_price: f64::NAN });
                        }
                    } else if let Some(p) = pb_ext {
                        if in_pb && p.index > prot.index && p.price > prot.price && (lex.price - p.price) >= min_depth {
                            seq += 1;
                            active_idm = Some(IdmStateRec { seq, dir: 0, price: p.price, origin_idx: p.index, origin_time: p.time, confirmed_idx: i, confirmed_time: t, swept_idx: -1, swept_price: f64::NAN });
                        }
                    }
                    leg_extreme = Some(StructPt { price: h, index: i, time: t });
                    mother_opp = l;
                    in_pb = false;
                    pb_ext = None;
                } else if broke_high {
                    if let Some(p) = pb_ext {
                        if in_pb && p.index > prot.index && p.price > prot.price && (lex.price - p.price) >= min_depth {
                            seq += 1;
                            active_idm = Some(IdmStateRec { seq, dir: 0, price: p.price, origin_idx: p.index, origin_time: p.time, confirmed_idx: i, confirmed_time: t, swept_idx: -1, swept_price: f64::NAN });
                        }
                    }
                    leg_extreme = Some(StructPt { price: h, index: i, time: t });
                    mother_opp = l;
                    in_pb = false;
                    pb_ext = None;
                } else if in_pb {
                    if let Some(ref mut p) = pb_ext {
                        if l < p.price {
                            *p = StructPt { price: l, index: i, time: t };
                        }
                    }
                } else if broke_mother {
                    in_pb = true;
                    pb_ext = Some(StructPt { price: l, index: i, time: t });
                }
            } else {
                if h > lex.price {
                    lex = StructPt { price: h, index: i, time: t };
                    leg_extreme = Some(lex);
                }
                if i >= internal_sw_len {
                    let p_idx = i - internal_sw_len;
                    if p_idx > prot.index && is_causal_pivot(inp, count, p_idx, internal_sw_len, false) {
                        let p_low = c_low(inp, p_idx);
                        if p_low > prot.price && (lex.price - p_low) >= min_depth && p_low < l {
                            seq += 1;
                            active_idm = Some(IdmStateRec { seq, dir: 0, price: p_low, origin_idx: p_idx, origin_time: c_time(inp, p_idx), confirmed_idx: i, confirmed_time: t, swept_idx: -1, swept_price: f64::NAN });
                        }
                    }
                }
            }
        } else {
            // Bearish mirror
            let choch = if is_wick { h > prot.price } else { c > prot.price };
            if choch {
                if let Some(mut idm) = active_idm.take() {
                    if h > idm.price {
                        idm.swept_idx = i as i32;
                        idm.swept_price = h;
                        swept_idms.push(idm);
                    }
                }
                seq += 1;
                st_events.push(StEvRec { seq, kind: 1, dir: 0, price: prot.price, from_idx: prot.index, from_time: prot.time, to_idx: i, to_time: t });
                let nsl = find_extreme_in_window(inp, count, prot.index, i, false);
                init_new_leg!(0, nsl, i);
                continue;
            }
            if !is_wick && h > prot.price && c <= prot.price {
                if let Some(mut idm) = active_idm {
                    if h > idm.price {
                        idm.swept_idx = i as i32;
                        idm.swept_price = h;
                        swept_idms.push(idm);
                        active_idm = None;
                        idm_swept_in_leg = true;
                        if confirmed_target.is_none() {
                            confirmed_target = Some(lex);
                        }
                    }
                }
                seq += 1;
                st_events.push(StEvRec { seq, kind: 2, dir: 0, price: prot.price, from_idx: prot.index, from_time: prot.time, to_idx: i, to_time: t });
                prot = StructPt { price: h, index: i, time: t };
                protected = Some(prot);
                if ret_extreme.map_or(true, |r| h >= r.price) {
                    ret_extreme = Some(StructPt { price: h, index: i, time: t });
                }
                continue;
            }
            if idm_swept_in_leg {
                if let Some(ct) = confirmed_target {
                    if ret_extreme.map_or(true, |r| h >= r.price) {
                        ret_extreme = Some(StructPt { price: h, index: i, time: t });
                    }
                    let bos = if is_wick { l < ct.price } else { c < ct.price };
                    if bos {
                        seq += 1;
                        st_events.push(StEvRec { seq, kind: 0, dir: 1, price: ct.price, from_idx: ct.index, from_time: ct.time, to_idx: i, to_time: t });
                        let nsh = ret_extreme.unwrap_or_else(|| find_extreme_in_window(inp, count, ct.index, i, true));
                        init_new_leg!(1, nsh, i);
                        continue;
                    }
                    if !is_wick && l < ct.price && c >= ct.price {
                        seq += 1;
                        st_events.push(StEvRec { seq, kind: 2, dir: 1, price: ct.price, from_idx: ct.index, from_time: ct.time, to_idx: i, to_time: t });
                        let np = StructPt { price: l, index: i, time: t };
                        confirmed_target = Some(np);
                        leg_extreme = Some(np);
                        continue;
                    }
                    continue;
                }
            }
            if let Some(mut idm) = active_idm {
                if h > idm.price {
                    if l < lex.price && c >= o {
                        lex = StructPt { price: l, index: i, time: t };
                    }
                    idm.swept_idx = i as i32;
                    idm.swept_price = h;
                    swept_idms.push(idm);
                    active_idm = None;
                    idm_swept_in_leg = true;
                    confirmed_target = Some(lex);
                    ret_extreme = Some(find_extreme_in_window(inp, count, lex.index, i, true));
                    in_pb = false;
                    pb_ext = None;
                    continue;
                }
            }
            if is_mechanical {
                let broke_mother = h > mother_opp;
                let broke_low = l < lex.price;
                if broke_mother && broke_low {
                    if c < o {
                        let cand = match pb_ext {
                            Some(p) if in_pb && p.price > h => p,
                            _ => StructPt { price: h, index: i, time: t },
                        };
                        if cand.index > prot.index && cand.price < prot.price && (cand.price - lex.price) >= min_depth {
                            seq += 1;
                            active_idm = Some(IdmStateRec { seq, dir: 1, price: cand.price, origin_idx: cand.index, origin_time: cand.time, confirmed_idx: i, confirmed_time: t, swept_idx: -1, swept_price: f64::NAN });
                        }
                    } else if let Some(p) = pb_ext {
                        if in_pb && p.index > prot.index && p.price < prot.price && (p.price - lex.price) >= min_depth {
                            seq += 1;
                            active_idm = Some(IdmStateRec { seq, dir: 1, price: p.price, origin_idx: p.index, origin_time: p.time, confirmed_idx: i, confirmed_time: t, swept_idx: -1, swept_price: f64::NAN });
                        }
                    }
                    leg_extreme = Some(StructPt { price: l, index: i, time: t });
                    mother_opp = h;
                    in_pb = false;
                    pb_ext = None;
                } else if broke_low {
                    if let Some(p) = pb_ext {
                        if in_pb && p.index > prot.index && p.price < prot.price && (p.price - lex.price) >= min_depth {
                            seq += 1;
                            active_idm = Some(IdmStateRec { seq, dir: 1, price: p.price, origin_idx: p.index, origin_time: p.time, confirmed_idx: i, confirmed_time: t, swept_idx: -1, swept_price: f64::NAN });
                        }
                    }
                    leg_extreme = Some(StructPt { price: l, index: i, time: t });
                    mother_opp = h;
                    in_pb = false;
                    pb_ext = None;
                } else if in_pb {
                    if let Some(ref mut p) = pb_ext {
                        if h > p.price {
                            *p = StructPt { price: h, index: i, time: t };
                        }
                    }
                } else if broke_mother {
                    in_pb = true;
                    pb_ext = Some(StructPt { price: h, index: i, time: t });
                }
            } else {
                if l < lex.price {
                    lex = StructPt { price: l, index: i, time: t };
                    leg_extreme = Some(lex);
                }
                if i >= internal_sw_len {
                    let p_idx = i - internal_sw_len;
                    if p_idx > prot.index && is_causal_pivot(inp, count, p_idx, internal_sw_len, true) {
                        let p_high = c_high(inp, p_idx);
                        if p_high < prot.price && (p_high - lex.price) >= min_depth && p_high > h {
                            seq += 1;
                            active_idm = Some(IdmStateRec { seq, dir: 1, price: p_high, origin_idx: p_idx, origin_time: c_time(inp, p_idx), confirmed_idx: i, confirmed_time: t, swept_idx: -1, swept_price: f64::NAN });
                        }
                    }
                }
            }
        }
    }

    let swept_start = swept_idms.len().saturating_sub(max_history);
    let swept_slice = &swept_idms[swept_start..];
    let ev_start = st_events.len().saturating_sub(max_history * 2);
    let ev_slice = &st_events[ev_start..];

    let prov = if !idm_swept_in_leg { leg_extreme } else { None };

    let out = shared_out_mut();
    out.clear();
    out.reserve(17 + 9 + swept_slice.len() * IDM_REC_STRIDE + ev_slice.len() * ST_REC_STRIDE);
    out.extend_from_slice(&[
        trend as f64,
        if idm_swept_in_leg { 1.0 } else { 0.0 },
        if active_idm.is_some() { 1.0 } else { 0.0 },
        if protected.is_some() { 1.0 } else { 0.0 },
        protected.map_or(0.0, |p| p.price),
        protected.map_or(-1.0, |p| p.index as f64),
        protected.map_or(0.0, |p| p.time),
        if confirmed_target.is_some() { 1.0 } else { 0.0 },
        confirmed_target.map_or(0.0, |p| p.price),
        confirmed_target.map_or(-1.0, |p| p.index as f64),
        confirmed_target.map_or(0.0, |p| p.time),
        if prov.is_some() { 1.0 } else { 0.0 },
        prov.map_or(0.0, |p| p.price),
        prov.map_or(-1.0, |p| p.index as f64),
        prov.map_or(0.0, |p| p.time),
        swept_slice.len() as f64,
        ev_slice.len() as f64,
    ]);
    if let Some(a) = active_idm {
        out.extend_from_slice(&[
            a.seq as f64,
            a.dir as f64,
            a.price,
            a.origin_idx as f64,
            a.origin_time,
            a.confirmed_idx as f64,
            a.confirmed_time,
            -1.0,
            f64::NAN,
        ]);
    }
    for s in swept_slice {
        out.extend_from_slice(&[
            s.seq as f64,
            s.dir as f64,
            s.price,
            s.origin_idx as f64,
            s.origin_time,
            s.confirmed_idx as f64,
            s.confirmed_time,
            s.swept_idx as f64,
            s.swept_price,
        ]);
    }
    for e in ev_slice {
        out.extend_from_slice(&[
            e.seq as f64,
            e.kind as f64,
            e.dir as f64,
            e.price,
            e.from_idx as f64,
            e.from_time,
            e.to_idx as f64,
            e.to_time,
        ]);
    }
    set_last_out_len(out.len());
    out.len()
}

// ============================================================================
// 4. Alchemist ISC 1.0 Entry Points Engine (native Rust!)
// ============================================================================

#[inline(always)]
fn session_code_for_utc_hour(h_raw: f64) -> u8 {
    let h = ((h_raw % 24.0) + 24.0) % 24.0;
    if h < 6.0 {
        0 // ASIA
    } else if h < 12.0 {
        1 // LONDON
    } else if h < 18.0 {
        2 // NY_AM
    } else {
        3 // NY_PM
    }
}

#[inline(always)]
fn is_utc_hour_in_range(hour: f64, start_h: f64, end_h: f64) -> bool {
    let s = ((start_h.floor() as i64 % 24) + 24) % 24;
    let e = ((end_h.floor() as i64 % 24) + 24) % 24;
    if s == e {
        return false;
    }
    let sf = s as f64;
    let ef = e as f64;
    if s < e {
        hour >= sf && hour < ef
    } else {
        hour >= sf || hour < ef
    }
}

#[inline(always)]
fn qt_info(ts: f64, utc_offset_h: f64) -> (i64, u8, u8) {
    let local_sec = ts + utc_offset_h * 3600.0;
    let local_day = (local_sec / 86400.0).floor() as i64;
    let sec_in_day = ((local_sec % 86400.0) + 86400.0) % 86400.0;
    let hour = sec_in_day / 3600.0;
    let q_num = ((hour / 6.0).floor() as u8) + 1;
    let micro_num = (((sec_in_day % 21600.0) / 5400.0).floor() as u8) + 1;
    (local_day, q_num, micro_num)
}

fn find_nearest_index(bars: &[f64], count: usize, ts: f64, max_tol: f64) -> isize {
    if count == 0 {
        return -1;
    }
    let mut lo: usize = 0;
    let mut hi: isize = (count as isize) - 1;
    while (lo as isize) <= hi {
        let mid = ((lo as isize) + hi) as usize / 2;
        let mt = c_time(bars, mid);
        if mt == ts {
            return mid as isize;
        }
        if mt < ts {
            lo = mid + 1;
        } else {
            hi = (mid as isize) - 1;
        }
    }
    let mut best: isize = -1;
    let mut best_diff = f64::INFINITY;
    if lo < count {
        let d = (c_time(bars, lo) - ts).abs();
        if d < best_diff {
            best_diff = d;
            best = lo as isize;
        }
    }
    if hi >= 0 {
        let d = (c_time(bars, hi as usize) - ts).abs();
        if d < best_diff {
            best_diff = d;
            best = hi;
        }
    }
    if best_diff <= max_tol { best } else { -1 }
}

fn get_twin_extreme(bars: &[f64], count: usize, ts: f64, max_tol: f64, want_high: bool) -> Option<f64> {
    let idx = find_nearest_index(bars, count, ts, max_tol);
    if idx < 0 {
        return None;
    }
    let ui = idx as usize;
    let mut ext = if want_high { c_high(bars, ui) } else { c_low(bars, ui) };
    if ui > 0 && (c_time(bars, ui - 1) - ts).abs() <= max_tol * 1.5 {
        let v = if want_high { c_high(bars, ui - 1) } else { c_low(bars, ui - 1) };
        if if want_high { v > ext } else { v < ext } {
            ext = v;
        }
    }
    if ui + 1 < count && (c_time(bars, ui + 1) - ts).abs() <= max_tol * 1.5 {
        let v = if want_high { c_high(bars, ui + 1) } else { c_low(bars, ui + 1) };
        if if want_high { v > ext } else { v < ext } {
            ext = v;
        }
    }
    Some(ext)
}

#[derive(Clone, Copy)]
struct AlchSwing {
    idx: usize,
    confirm_idx: usize,
    time: f64,
    price: f64,
}

#[derive(Clone, Copy)]
struct AsiaState {
    high: f64,
    low: f64,
    has_bars: bool,
    swept_high: bool,
    swept_low: bool,
    broke_high: bool,
    broke_low: bool,
}

#[derive(Clone, Copy)]
struct QStat {
    open: f64,
    dir: u8, // 0 = bull, 1 = bear
}

#[inline(always)]
fn is_blocked_by_hvn_chop_rust(
    inp: &[f64],
    count: usize,
    bar_idx: usize,
    entry_price: f64,
    atr_val: f64,
    vp_cache: &mut std::collections::HashMap<usize, Option<VpResultInternal>>,
) -> bool {
    if bar_idx < 6 || bar_idx >= count {
        return false;
    }
    let vp_opt = vp_cache.entry(bar_idx).or_insert_with(|| {
        let end_idx = bar_idx - 1;
        let start_idx = (end_idx + 1).saturating_sub(120);
        compute_volume_profile_internal(inp, count, start_idx, end_idx, 64, 0.25, 0.70, 0.20, 0.16, 3)
    });
    let vp = match vp_opt {
        Some(v) => v,
        None => return false,
    };
    let safe_atr = if atr_val > 0.0 { atr_val } else if vp.atr > 0.0 { vp.atr } else { vp.bin_size }.max(1e-9);
    let mut nearest_lvn_dist = f64::INFINITY;
    let mut inside_lvn = false;
    for l in &vp.lvns {
        let d = (entry_price - l.price).abs();
        if d < nearest_lvn_dist {
            nearest_lvn_dist = d;
        }
        if entry_price >= l.low && entry_price <= l.high {
            inside_lvn = true;
        }
    }
    let mut inside_hvn = false;
    for h in &vp.hvns {
        if entry_price >= h.low && entry_price <= h.high {
            inside_hvn = true;
            break;
        }
    }
    let poc = vp.min_price + (vp.poc_idx as f64) * vp.bin_size + vp.bin_size * 0.5;
    let vah = vp.min_price + ((vp.vah_idx + 1) as f64) * vp.bin_size;
    let val = vp.min_price + (vp.val_idx as f64) * vp.bin_size;
    let va_edge_dist = (entry_price - vah).abs().min((entry_price - val).abs());

    if inside_lvn || (nearest_lvn_dist / safe_atr) <= 0.45 {
        return false; // LVN_POCKET
    }
    if (va_edge_dist / safe_atr) <= 0.45 {
        return false; // VA_EDGE
    }
    inside_hvn || ((entry_price - poc).abs() / safe_atr) <= 0.35
}

/// Exported Rust WASM entry point for Alchemist ISC 1.0 Entry Points.
/// `params_ptr` points to 19 f64s:
///   [0] swing_len, [1] min_rr, [2] target_rr, [3] sl_atr_buffer, [4] min_risk_atr,
///   [5] max_risk_atr, [6] discount_max (0..1), [7] cooldown_bars, [8] tap_window_bars,
///   [9] asia_start_utc, [10] asia_end_utc, [11] qt_utc_offset,
///   [12] session_mask (bit0=ASIA, bit1=LDN, bit2=NY_AM, bit3=NY_PM),
///   [13] gate_flags (bit0=req_idm, bit1=req_session, bit2=req_qt, bit3=req_smt,
///                    bit4=refine_htf, bit5=req_trend_bias, bit6=req_rejection, bit7=avoid_hvn_chop),
///   [14] smt_inverse (0/1)
/// Returns number of signals written into shared output buffer (stride = 19 f64s/signal).
#[no_mangle]
pub extern "C" fn calc_alchemist_entries(
    in_ptr: *const f64,
    count: usize,
    params_ptr: *const f64,
    smt_ptr: *const f64,
    smt_count: usize,
    htf_ptr: *const f64,
    htf_count: usize,
) -> usize {
    if in_ptr.is_null() || params_ptr.is_null() || count < 16 {
        set_last_out_len(0);
        return 0;
    }
    let inp = unsafe { slice::from_raw_parts(in_ptr, count * STRIDE) };
    let prm = unsafe { slice::from_raw_parts(params_ptr, 15) };

    let swing_len = (js_round(prm[0]) as usize).clamp(1, 8);
    let min_rr = clamp_f64(prm[1], 1.0, 20.0);
    let target_rr = clamp_f64(prm[2], 0.0, 20.0);
    let sl_atr_buf = clamp_f64(prm[3], 0.0, 2.0);
    let min_risk_atr = clamp_f64(prm[4], 0.0, 5.0);
    let max_risk_atr = clamp_f64(prm[5], 1.0, 99.0);
    let raw_disc = prm[6];
    let discount_max = clamp_f64(if raw_disc > 1.0 { raw_disc / 100.0 } else { raw_disc }, 0.2, 1.0);
    let cooldown_bars = (js_round(prm[7]) as isize).clamp(1, 50);
    let tap_window = (js_round(prm[8]) as usize).clamp(0, 6);
    let asia_start = prm[9];
    let asia_end = prm[10];
    let qt_offset = prm[11];
    let sess_mask = prm[12] as u32;
    let gate_flags = prm[13] as u32;
    let smt_inverse = prm[14] != 0.0;

    let req_idm = (gate_flags & 1) != 0;
    let req_session = (gate_flags & 2) != 0;
    let req_qt = (gate_flags & 4) != 0;
    let req_smt = (gate_flags & 8) != 0;
    let refine_htf = (gate_flags & 16) != 0;
    let req_trend = (gate_flags & 32) != 0;
    let req_reject = (gate_flags & 64) != 0;
    let avoid_hvn_chop = (gate_flags & 128) != 0;

    let smt_bars: &[f64] = if !smt_ptr.is_null() && smt_count > 0 {
        unsafe { slice::from_raw_parts(smt_ptr, smt_count * STRIDE) }
    } else {
        &[]
    };
    let has_smt_ctx = smt_count >= 10 && !smt_ptr.is_null();
    if req_smt && !has_smt_ctx {
        set_last_out_len(0);
        return 0;
    }

    // Estimate median bar step for SMT tolerance
    let mut diffs: Vec<f64> = Vec::with_capacity(12);
    for i in count.saturating_sub(12).max(1)..count {
        let d = c_time(inp, i) - c_time(inp, i - 1);
        if d > 0.0 {
            diffs.push(d);
        }
    }
    let bar_step = if diffs.is_empty() {
        900.0
    } else {
        diffs.sort_by(|a, b| a.total_cmp(b));
        diffs[diffs.len() / 2]
    };
    let smt_tol = bar_step.max(60.0);

    let atr_len = 14usize.min(count.saturating_sub(2).max(2));
    let atr_arr = compute_atr_vec(inp, count, atr_len);
    let mut avg_range = 0.0_f64;
    let r_start = count.saturating_sub(60);
    for i in r_start..count {
        avg_range += (c_high(inp, i) - c_low(inp, i)).max(0.0);
    }
    avg_range = (avg_range / ((count - r_start).max(1) as f64)).max(1e-9);
    let get_atr = |idx: usize| -> f64 {
        let v = atr_arr[idx];
        if v.is_finite() && v > 0.0 { v } else { avg_range }
    };

    // MSNR levels (historical lifecycle + GAP = flags 1|2|4|8|16|64|128 = 223)
    let msnr_levels = compute_msnr_levels_internal(inp, count, &atr_arr, swing_len.max(2), 80, 223);
    let mut lvl_by_confirm: Vec<Vec<usize>> = vec![Vec::new(); count];
    for (li, lv) in msnr_levels.iter().enumerate() {
        if lv.confirm_idx < count {
            lvl_by_confirm[lv.confirm_idx].push(li);
        }
    }

    let ema50 = if req_trend {
        compute_ema_close_vec(inp, count, (count / 3).max(5).min(50))
    } else {
        Vec::new()
    };
    let ema200 = if req_trend && count >= 205 {
        compute_ema_close_vec(inp, count, 200)
    } else {
        Vec::new()
    };

    // Parent HTF MSNR context (sorted by price per side for O(log H) binary search!)
    let htf_bars: &[f64] = if !htf_ptr.is_null() && htf_count >= 10 {
        unsafe { slice::from_raw_parts(htf_ptr, htf_count * STRIDE) }
    } else {
        &[]
    };
    let has_htf = htf_bars.len() >= 10 * STRIDE;
    let mut htf_bull_lvls: Vec<(f64, f64, f64)> = Vec::new(); // (price, confirm_time, inv_time_or_inf)
    let mut htf_bear_lvls: Vec<(f64, f64, f64)> = Vec::new();
    let mut htf_avg_atr = 0.0_f64;
    if has_htf {
        let h_atr_len = 14usize.min(htf_count.saturating_sub(2).max(2));
        let h_atr = compute_atr_vec(htf_bars, htf_count, h_atr_len);
        let h_lvls = compute_msnr_levels_internal(htf_bars, htf_count, &h_atr, swing_len.max(2), 40, 223);
        for lv in h_lvls {
            let inv_t = if lv.invalidated && lv.invalidated_idx >= 0 && (lv.invalidated_idx as usize) < htf_count {
                c_time(htf_bars, lv.invalidated_idx as usize)
            } else {
                f64::INFINITY
            };
            if lv.side == 0 {
                htf_bull_lvls.push((lv.price, lv.confirm_time, inv_t));
            } else {
                htf_bear_lvls.push((lv.price, lv.confirm_time, inv_t));
            }
        }
        htf_bull_lvls.sort_by(|a, b| a.0.total_cmp(&b.0));
        htf_bear_lvls.sort_by(|a, b| a.0.total_cmp(&b.0));
        for &v in h_atr.iter().rev() {
            if v.is_finite() && v > 0.0 {
                htf_avg_atr = v;
                break;
            }
        }
        if htf_avg_atr <= 0.0 {
            let mut sum = 0.0_f64;
            for i in 0..htf_count {
                sum += (c_high(htf_bars, i) - c_low(htf_bars, i)).max(0.0);
            }
            htf_avg_atr = (sum / (htf_count.max(1) as f64)).max(1e-9);
        }
    }

    let check_htf = |is_buy: bool, poi_price: f64, cur_time: f64| -> bool {
        if !has_htf {
            return false;
        }
        let tol = htf_avg_atr * 1.25;
        let lo_p = poi_price - tol;
        let hi_p = poi_price + tol;
        let list = if is_buy { &htf_bull_lvls } else { &htf_bear_lvls };
        let start = list.partition_point(|x| x.0 < lo_p);
        for &(p, ct, inv_t) in &list[start..] {
            if p > hi_p {
                break;
            }
            if ct <= cur_time && inv_t >= cur_time {
                return true;
            }
        }
        false
    };

    let mut asia_by_day: std::collections::HashMap<i64, AsiaState> = std::collections::HashMap::new();
    let mut quarter_stats: std::collections::HashMap<(i64, u8), QStat> = std::collections::HashMap::new();
    let mut vp_cache: std::collections::HashMap<usize, Option<VpResultInternal>> = std::collections::HashMap::new();

    let mut cur_sess_day = i64::MIN;
    let mut cur_sess_code = 255u8;
    let mut cur_sess_h = f64::NEG_INFINITY;
    let mut cur_sess_l = f64::INFINITY;
    let mut prev_sess_h: Option<f64> = None;
    let mut prev_sess_l: Option<f64> = None;
    let mut swept_prev_h = false;
    let mut swept_prev_l = false;

    let mut swing_highs: Vec<AlchSwing> = Vec::with_capacity(count / 8);
    let mut swing_lows: Vec<AlchSwing> = Vec::with_capacity(count / 8);

    let mut bull_bo_idx: isize = -1;
    let mut bull_leg_low: Option<f64> = None;
    let mut bull_leg_high: Option<f64> = None;
    let mut bull_idm: Option<AlchSwing> = None;
    let mut bull_idm_swept: isize = -1;

    let mut bear_bo_idx: isize = -1;
    let mut bear_leg_high: Option<f64> = None;
    let mut bear_leg_low: Option<f64> = None;
    let mut bear_idm: Option<AlchSwing> = None;
    let mut bear_idm_swept: isize = -1;

    let mut active_lvls: Vec<usize> = Vec::with_capacity(64);
    let mut used_poi: Vec<bool> = vec![false; msnr_levels.len()];
    // Track recent taps in insertion-ordered Vecs (matching JS Map insertion order!)
    let mut recent_bull_taps: Vec<(usize, usize, f64)> = Vec::new(); // (li, tap_idx, tap_ext)
    let mut recent_bear_taps: Vec<(usize, usize, f64)> = Vec::new();

    let mut last_buy_idx: isize = -999;
    let mut last_sell_idx: isize = -999;
    let effective_min_rr = if target_rr > 0.0 { min_rr.min(target_rr) } else { min_rr };

    let out = shared_out_mut();
    out.clear();
    let mut sig_count: usize = 0;

    let check_smt = |is_buy: bool, cur_idx: usize, cur_time: f64, shs: &[AlchSwing], sls: &[AlchSwing]| -> bool {
        if !has_smt_ctx {
            return false;
        }
        let list = if is_buy { sls } else { shs };
        let mut p2_idx = cur_idx;
        let mut p2_price = if is_buy { c_low(inp, cur_idx) } else { c_high(inp, cur_idx) };
        let win_start = cur_idx.saturating_sub(3);
        for k in win_start..cur_idx {
            let v = if is_buy { c_low(inp, k) } else { c_high(inp, k) };
            if if is_buy { v < p2_price } else { v > p2_price } {
                p2_price = v;
                p2_idx = k;
            }
        }
        let p2_time = if p2_idx == cur_idx { cur_time } else { c_time(inp, p2_idx) };

        let mut tested = 0usize;
        for sw in list.iter().rev() {
            if sw.idx >= p2_idx {
                continue;
            }
            if p2_idx - sw.idx > 80 {
                break;
            }
            if sw.idx + 2 > p2_idx {
                continue;
            }
            let mode_high = if !smt_inverse { !is_buy } else { is_buy };
            let t1 = match get_twin_extreme(smt_bars, smt_count, sw.time, smt_tol, mode_high) {
                Some(v) => v,
                None => {
                    tested += 1;
                    if tested >= 4 { break; }
                    continue;
                }
            };
            let t2 = match get_twin_extreme(smt_bars, smt_count, p2_time, smt_tol, mode_high) {
                Some(v) => v,
                None => {
                    tested += 1;
                    if tested >= 4 { break; }
                    continue;
                }
            };
            if !smt_inverse {
                if (p2_price < sw.price && t2 > t1) || (p2_price > sw.price && t2 < t1) {
                    return true;
                }
            } else if (p2_price < sw.price && t2 < t1) || (p2_price > sw.price && t2 > t1) {
                return true;
            }
            tested += 1;
            if tested >= 4 {
                break;
            }
        }
        false
    };

    for i in 0..count {
        let o = c_open(inp, i);
        let h = c_high(inp, i);
        let l = c_low(inp, i);
        let c = c_close(inp, i);
        let t = c_time(inp, i);

        if !lvl_by_confirm[i].is_empty() {
            active_lvls.extend_from_slice(&lvl_by_confirm[i]);
        }
        let utc_day = (t / 86400.0).floor() as i64;
        let utc_hour = (((t % 86400.0) + 86400.0) % 86400.0) / 3600.0;
        let sess_code = session_code_for_utc_hour(utc_hour);

        if utc_day != cur_sess_day || sess_code != cur_sess_code {
            if cur_sess_code != 255 && cur_sess_h.is_finite() && cur_sess_l.is_finite() {
                prev_sess_h = Some(cur_sess_h);
                prev_sess_l = Some(cur_sess_l);
            }
            cur_sess_day = utc_day;
            cur_sess_code = sess_code;
            cur_sess_h = h;
            cur_sess_l = l;
            swept_prev_h = false;
            swept_prev_l = false;
        } else {
            if h > cur_sess_h { cur_sess_h = h; }
            if l < cur_sess_l { cur_sess_l = l; }
        }
        if prev_sess_h.map_or(false, |ph| h > ph) { swept_prev_h = true; }
        if prev_sess_l.map_or(false, |pl| l < pl) { swept_prev_l = true; }

        let (local_day, q_num, micro_num) = qt_info(t, qt_offset);
        let q_stat = quarter_stats.entry((local_day, q_num)).or_insert(QStat {
            open: o,
            dir: if c >= o { 0 } else { 1 },
        });
        q_stat.dir = if c >= q_stat.open { 0 } else { 1 };

        let asia = asia_by_day.entry(utc_day).or_insert(AsiaState {
            high: f64::NEG_INFINITY,
            low: f64::INFINITY,
            has_bars: false,
            swept_high: false,
            swept_low: false,
            broke_high: false,
            broke_low: false,
        });
        let in_asia_rng = is_utc_hour_in_range(utc_hour, asia_start, asia_end);
        if in_asia_rng {
            if h > asia.high { asia.high = h; }
            if l < asia.low { asia.low = l; }
            asia.has_bars = true;
        } else if asia.has_bars {
            if h > asia.high { asia.swept_high = true; }
            if l < asia.low { asia.swept_low = true; }
            if c > asia.high { asia.broke_high = true; }
            if c < asia.low { asia.broke_low = true; }
        }
        let asia_snap = *asia;

        // Confirm swing pivots at i - swing_len
        if i >= swing_len * 2 {
            let p_idx = i - swing_len;
            let ph = c_high(inp, p_idx);
            let pl = c_low(inp, p_idx);
            let mut is_h = true;
            let mut is_l = true;
            for k in (p_idx - swing_len)..=(p_idx + swing_len) {
                if k == p_idx { continue; }
                if if k < p_idx { c_high(inp, k) > ph } else { c_high(inp, k) >= ph } { is_h = false; }
                if if k < p_idx { c_low(inp, k) < pl } else { c_low(inp, k) <= pl } { is_l = false; }
                if !is_h && !is_l { break; }
            }
            if is_h {
                let sw = AlchSwing { idx: p_idx, confirm_idx: i, time: c_time(inp, p_idx), price: ph };
                swing_highs.push(sw);
                if bear_bo_idx >= 0 && (p_idx as isize) > bear_bo_idx && bear_leg_high.map_or(true, |lh| sw.price < lh) {
                    bear_idm = Some(sw);
                }
            }
            if is_l {
                let sw = AlchSwing { idx: p_idx, confirm_idx: i, time: c_time(inp, p_idx), price: pl };
                swing_lows.push(sw);
                if bull_bo_idx >= 0 && (p_idx as isize) > bull_bo_idx && bull_leg_low.map_or(true, |ll| sw.price > ll) {
                    bull_idm = Some(sw);
                }
            }
        }

        let last_sh = swing_highs.last().copied();
        let last_sl = swing_lows.last().copied();

        if let Some(sh) = last_sh {
            if sh.idx < i && c > sh.price && bull_bo_idx < (sh.confirm_idx as isize) {
                let origin_low = match last_sl {
                    Some(sl) if sl.idx < i => sl.price,
                    _ => {
                        let mut m = f64::INFINITY;
                        for k in sh.idx..=i {
                            let kl = c_low(inp, k);
                            if kl < m { m = kl; }
                        }
                        m
                    }
                };
                bull_bo_idx = i as isize;
                bull_leg_low = Some(origin_low);
                bull_leg_high = Some(h);
                bull_idm = None;
                bull_idm_swept = -1;
            } else if bull_bo_idx >= 0 && bull_leg_high.map_or(false, |lh| h > lh) {
                bull_leg_high = Some(h);
            }
        } else if bull_bo_idx >= 0 && bull_leg_high.map_or(false, |lh| h > lh) {
            bull_leg_high = Some(h);
        }

        if let Some(sl) = last_sl {
            if sl.idx < i && c < sl.price && bear_bo_idx < (sl.confirm_idx as isize) {
                let origin_high = match last_sh {
                    Some(sh) if sh.idx < i => sh.price,
                    _ => {
                        let mut m = f64::NEG_INFINITY;
                        for k in sl.idx..=i {
                            let kh = c_high(inp, k);
                            if kh > m { m = kh; }
                        }
                        m
                    }
                };
                bear_bo_idx = i as isize;
                bear_leg_high = Some(origin_high);
                bear_leg_low = Some(l);
                bear_idm = None;
                bear_idm_swept = -1;
            } else if bear_bo_idx >= 0 && bear_leg_low.map_or(false, |ll| l < ll) {
                bear_leg_low = Some(l);
            }
        } else if bear_bo_idx >= 0 && bear_leg_low.map_or(false, |ll| l < ll) {
            bear_leg_low = Some(l);
        }

        if let Some(idm) = bull_idm {
            if l < idm.price && bull_idm_swept < (idm.confirm_idx as isize) {
                bull_idm_swept = i as isize;
            }
        }
        if let Some(idm) = bear_idm {
            if h > idm.price && bear_idm_swept < (idm.confirm_idx as isize) {
                bear_idm_swept = i as isize;
            }
        }

        if i < swing_len * 2 + 4 {
            continue;
        }
        let atr_val = get_atr(i);
        let tap_tol = atr_val * 0.15;

        let mut k = active_lvls.len();
        while k > 0 {
            k -= 1;
            let li = active_lvls[k];
            let lv = &msnr_levels[li];
            if used_poi[li]
                || (lv.invalidated_idx >= 0 && (lv.invalidated_idx as usize) <= i)
                || (lv.first_tap_idx >= 0 && (lv.first_tap_idx as usize) < i)
            {
                active_lvls.swap_remove(k);
                continue;
            }
            if lv.side == 0 && l <= lv.zone_top + tap_tol && c >= lv.invalidation_price {
                if !recent_bull_taps.iter().any(|x| x.0 == li) {
                    recent_bull_taps.push((li, i, l));
                }
            } else if lv.side == 1 && h >= lv.zone_bottom - tap_tol && c <= lv.invalidation_price {
                if !recent_bear_taps.iter().any(|x| x.0 == li) {
                    recent_bear_taps.push((li, i, h));
                }
            }
        }

        recent_bull_taps.retain_mut(|x| {
            let lv = &msnr_levels[x.0];
            if i - x.1 > tap_window || c < lv.invalidation_price {
                false
            } else {
                if l < x.2 { x.2 = l; }
                true
            }
        });
        recent_bear_taps.retain_mut(|x| {
            let lv = &msnr_levels[x.0];
            if i - x.1 > tap_window || c > lv.invalidation_price {
                false
            } else {
                if h > x.2 { x.2 = h; }
                true
            }
        });

        if (sess_mask & (1u32 << sess_code)) == 0 {
            continue;
        }

        let prev_o = c_open(inp, i - 1);
        let prev_c = c_close(inp, i - 1);
        let c_rng = (h - l).max(1e-9);
        let c_body = (c - o).abs();
        let ema_f = if req_trend { ema50[i] } else { f64::NAN };
        let ema_s = if req_trend && !ema200.is_empty() { ema200[i] } else { f64::NAN };

        let eval_qt = |is_buy: bool| -> (bool, u8) {
            let opp_dir = if is_buy { 1u8 } else { 0u8 };
            if q_num == 3 {
                let q4p = quarter_stats.get(&(local_day - 1, 4)).map(|x| x.dir);
                let q1 = quarter_stats.get(&(local_day, 1)).map(|x| x.dir);
                let q2 = quarter_stats.get(&(local_day, 2)).map(|x| x.dir);
                if q4p == Some(opp_dir) && q1 == Some(opp_dir) && q2 == Some(opp_dir) {
                    return (true, 1); // XAMD_REV
                }
            }
            if q_num == 4 {
                let q1 = quarter_stats.get(&(local_day, 1)).map(|x| x.dir);
                let q2 = quarter_stats.get(&(local_day, 2)).map(|x| x.dir);
                let q3 = quarter_stats.get(&(local_day, 3)).map(|x| x.dir);
                if q1 == Some(opp_dir) && q2 == Some(opp_dir) && q3 == Some(opp_dir) {
                    return (true, 2); // AMDX_REV
                }
            }
            if q_num == 2 || q_num == 3 {
                return (true, 0);
            }
            if (sess_code == 0 || sess_code == 3) && (micro_num == 2 || micro_num == 3) {
                return (true, 0);
            }
            (false, 0)
        };

        let eval_session_play = |is_buy: bool, poi_price: f64, qt_model: u8| -> Option<u8> {
            if !req_session {
                return Some(4); // all_session
            }
            if asia_snap.has_bars && asia_snap.high > asia_snap.low && !in_asia_rng {
                if is_buy && asia_snap.swept_low { return Some(0); }
                if !is_buy && asia_snap.swept_high { return Some(0); }
                let rng = asia_snap.high - asia_snap.low;
                if is_buy && asia_snap.broke_high {
                    let r = (poi_price - asia_snap.low) / rng;
                    if r >= 0.3 && r <= 0.55 { return Some(1); }
                }
                if !is_buy && asia_snap.broke_low {
                    let r = (asia_snap.high - poi_price) / rng;
                    if r >= 0.3 && r <= 0.55 { return Some(1); }
                }
            }
            if is_buy && swept_prev_l { return Some(2); }
            if !is_buy && swept_prev_h { return Some(2); }
            if (sess_code == 0 || sess_code == 3) && (qt_model == 2 || micro_num == 2 || micro_num == 3) {
                return Some(3);
            }
            None
        };

        // BUY evaluation
        if let (Some(bl_low), Some(bl_high)) = (bull_leg_low, bull_leg_high) {
            if bull_bo_idx >= 0 && (i as isize) - last_buy_idx >= cooldown_bars {
                let leg_range = bl_high - bl_low;
                let mut hit_pos: Option<usize> = None;
                for (ti, &(li, _tap_idx, tap_ext)) in recent_bull_taps.iter().enumerate() {
                    if used_poi[li] { continue; }
                    let poi = &msnr_levels[li];
                    if poi.price < bl_low - atr_val * 0.5 || poi.price >= bl_high { continue; }
                    if discount_max < 1.0 && leg_range > 0.0 && (poi.price - bl_low) / leg_range > discount_max {
                        continue;
                    }
                    let has_idm = bull_idm.map_or(false, |idm| idm.price > poi.price)
                        && bull_idm_swept >= 0
                        && (i as isize) - bull_idm_swept <= 24;
                    if req_idm && !has_idm { continue; }
                    if req_trend {
                        if !ema_f.is_finite() { continue; }
                        if !ema_s.is_finite() {
                            if !(c > ema_f && poi.price >= ema_f - atr_val) { continue; }
                        } else if !(ema_f > ema_s && c > ema_s && poi.price >= ema_s - atr_val) {
                            continue;
                        }
                    }
                    let rej_ok = if !req_reject {
                        c > o || c >= poi.price
                    } else {
                        let is_pin = (o.min(c) - l) / c_rng >= 0.45 && c >= o;
                        let is_eng = c > o && c > prev_o.max(prev_c) && c_body >= atr_val * 0.3;
                        is_pin || is_eng
                    };
                    if !rej_ok { continue; }

                    let (qt_ok, qt_model) = eval_qt(true);
                    if req_qt && !qt_ok { continue; }
                    let sp = match eval_session_play(true, poi.price, qt_model) {
                        Some(v) => v,
                        None => continue,
                    };
                    let has_smt = check_smt(true, i, t, &swing_highs, &swing_lows);
                    if req_smt && !has_smt { continue; }
                    let htf_ok = check_htf(true, poi.price, t);
                    if refine_htf && has_htf && !htf_ok { continue; }
                    if avoid_hvn_chop && is_blocked_by_hvn_chop_rust(inp, count, i, c, atr_val, &mut vp_cache) {
                        continue;
                    }
                    let raw_sl = poi.invalidation_price.min(tap_ext) - atr_val * sl_atr_buf;
                    let sl_price = if min_risk_atr > 0.0 { raw_sl.min(c - atr_val * min_risk_atr) } else { raw_sl };
                    let risk = c - sl_price;
                    if risk <= 0.0 || risk > atr_val * max_risk_atr { continue; }
                    let tp_price = if target_rr > 0.0 {
                        c + risk * target_rr
                    } else if asia_snap.has_bars && sp == 0 && asia_snap.high > c {
                        bl_high.max(asia_snap.high)
                    } else {
                        bl_high
                    };
                    let reward = tp_price - c;
                    if reward <= 0.0 { continue; }
                    let rr = reward / risk;
                    if rr < effective_min_rr { continue; }

                    let asia_play = if sp == 0 { 0.0 } else if sp == 1 { 1.0 } else { 2.0 };
                    out.extend_from_slice(&[
                        i as f64,
                        t,
                        0.0,
                        c,
                        sl_price,
                        tp_price,
                        rr,
                        poi.kind as f64,
                        poi.price,
                        poi.origin_idx as f64,
                        poi.confirm_idx as f64,
                        if htf_ok { 1.0 } else { 0.0 },
                        if has_idm { 1.0 } else { 0.0 },
                        sess_code as f64,
                        sp as f64,
                        q_num as f64,
                        qt_model as f64,
                        if has_smt { 1.0 } else { 0.0 },
                        asia_play,
                    ]);
                    sig_count += 1;
                    used_poi[li] = true;
                    last_buy_idx = i as isize;
                    hit_pos = Some(ti);
                    break;
                }
                if let Some(ti) = hit_pos {
                    recent_bull_taps.remove(ti);
                }
            }
        }

        // SELL evaluation
        if let (Some(br_high), Some(br_low)) = (bear_leg_high, bear_leg_low) {
            if bear_bo_idx >= 0 && (i as isize) - last_sell_idx >= cooldown_bars {
                let leg_range = br_high - br_low;
                let mut hit_pos: Option<usize> = None;
                for (ti, &(li, _tap_idx, tap_ext)) in recent_bear_taps.iter().enumerate() {
                    if used_poi[li] { continue; }
                    let poi = &msnr_levels[li];
                    if poi.price > br_high + atr_val * 0.5 || poi.price <= br_low { continue; }
                    if discount_max < 1.0 && leg_range > 0.0 && (br_high - poi.price) / leg_range > discount_max {
                        continue;
                    }
                    let has_idm = bear_idm.map_or(false, |idm| idm.price < poi.price)
                        && bear_idm_swept >= 0
                        && (i as isize) - bear_idm_swept <= 24;
                    if req_idm && !has_idm { continue; }
                    if req_trend {
                        if !ema_f.is_finite() { continue; }
                        if !ema_s.is_finite() {
                            if !(c < ema_f && poi.price <= ema_f + atr_val) { continue; }
                        } else if !(ema_f < ema_s && c < ema_s && poi.price <= ema_s + atr_val) {
                            continue;
                        }
                    }
                    let rej_ok = if !req_reject {
                        c < o || c <= poi.price
                    } else {
                        let is_pin = (h - o.max(c)) / c_rng >= 0.45 && c <= o;
                        let is_eng = c < o && c < prev_o.min(prev_c) && c_body >= atr_val * 0.3;
                        is_pin || is_eng
                    };
                    if !rej_ok { continue; }

                    let (qt_ok, qt_model) = eval_qt(false);
                    if req_qt && !qt_ok { continue; }
                    let sp = match eval_session_play(false, poi.price, qt_model) {
                        Some(v) => v,
                        None => continue,
                    };
                    let has_smt = check_smt(false, i, t, &swing_highs, &swing_lows);
                    if req_smt && !has_smt { continue; }
                    let htf_ok = check_htf(false, poi.price, t);
                    if refine_htf && has_htf && !htf_ok { continue; }
                    if avoid_hvn_chop && is_blocked_by_hvn_chop_rust(inp, count, i, c, atr_val, &mut vp_cache) {
                        continue;
                    }
                    let raw_sl = poi.invalidation_price.max(tap_ext) + atr_val * sl_atr_buf;
                    let sl_price = if min_risk_atr > 0.0 { raw_sl.max(c + atr_val * min_risk_atr) } else { raw_sl };
                    let risk = sl_price - c;
                    if risk <= 0.0 || risk > atr_val * max_risk_atr { continue; }
                    let tp_price = if target_rr > 0.0 {
                        c - risk * target_rr
                    } else if asia_snap.has_bars && sp == 0 && asia_snap.low < c {
                        br_low.min(asia_snap.low)
                    } else {
                        br_low
                    };
                    let reward = c - tp_price;
                    if reward <= 0.0 { continue; }
                    let rr = reward / risk;
                    if rr < effective_min_rr { continue; }

                    let asia_play = if sp == 0 { 0.0 } else if sp == 1 { 1.0 } else { 2.0 };
                    out.extend_from_slice(&[
                        i as f64,
                        t,
                        1.0,
                        c,
                        sl_price,
                        tp_price,
                        rr,
                        poi.kind as f64,
                        poi.price,
                        poi.origin_idx as f64,
                        poi.confirm_idx as f64,
                        if htf_ok { 1.0 } else { 0.0 },
                        if has_idm { 1.0 } else { 0.0 },
                        sess_code as f64,
                        sp as f64,
                        q_num as f64,
                        qt_model as f64,
                        if has_smt { 1.0 } else { 0.0 },
                        asia_play,
                    ]);
                    sig_count += 1;
                    used_poi[li] = true;
                    last_sell_idx = i as isize;
                    hit_pos = Some(ti);
                    break;
                }
                if let Some(ti) = hit_pos {
                    recent_bear_taps.remove(ti);
                }
            }
        }
    }

    set_last_out_len(out.len());
    sig_count
}
