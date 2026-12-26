import { Candle } from '../../data/types';
import { wasmCalcVolumeProfileSlice } from '../../engine/rustDataEngine';

export type VolumeProfileMode = 'rolling' | 'session' | 'composite';

export interface VolumeProfileBin {
  price: number;
  low: number;
  high: number;
  rawVolume: number;
  buyVolume: number;
  sellVolume: number;
  kdeDensity: number; // normalized [0..1]
  inValueArea: boolean;
}

export interface VolumeNode {
  kind: 'HVN' | 'LVN';
  price: number;
  low: number;
  high: number;
  binIndex: number;
  density: number; // normalized KDE density [0..1]
  prominence: number; // topological prominence [0..1]
  volumeShare: number; // fraction of total profile volume inside [low, high]
}

export interface VolumeProfileResult {
  bins: VolumeProfileBin[];
  poc: number;
  pocBinIndex: number;
  vah: number;
  val: number;
  hvns: VolumeNode[];
  lvns: VolumeNode[];
  totalVolume: number;
  minPrice: number;
  maxPrice: number;
  binSize: number;
  atr: number;
  dataMode: 'volume' | 'tpo_fallback';
  fromTime: number;
  toTime: number;
  barCount: number;
}

export interface VolumeProfileOptions {
  mode?: VolumeProfileMode;
  lookbackBars?: number;
  compositeSessions?: number;
  bins?: number;
  kdeBandwidthAtr?: number;
  valueAreaPct?: number; // accepts 0.50..0.95 or 50..95
  hvnProminence?: number;
  lvnProminence?: number;
  maxNodes?: number;
}

export type VolumePriceContext = 'HVN_CHOP' | 'LVN_POCKET' | 'VA_EDGE' | 'OUTSIDE_VA' | 'NEUTRAL';

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function utcDayKey(tsSec: number): number {
  return Math.floor(tsSec / 86400);
}

/**
 * Computes standard CBOT / TradingView Value Area (POC + 70% iterative 2-row expansion)
 * directly over an array of bin volumes. Exported for unit-test verification against textbook examples.
 */
export function computeValueAreaIndices(
  rawVolumes: number[],
  valueAreaFraction = 0.7
): { pocIdx: number; valIdx: number; vahIdx: number; totalVolume: number } {
  const n = rawVolumes.length;
  if (n === 0) return { pocIdx: 0, valIdx: 0, vahIdx: 0, totalVolume: 0 };

  let totalVolume = 0;
  let pocIdx = 0;
  let maxVol = -1;
  const midIdx = (n - 1) / 2;

  for (let i = 0; i < n; i++) {
    const v = Math.max(0, rawVolumes[i] || 0);
    totalVolume += v;
    if (v > maxVol || (v === maxVol && Math.abs(i - midIdx) < Math.abs(pocIdx - midIdx))) {
      maxVol = v;
      pocIdx = i;
    }
  }

  if (totalVolume <= 0) {
    return { pocIdx: Math.floor(midIdx), valIdx: 0, vahIdx: n - 1, totalVolume: 0 };
  }

  const target = totalVolume * clamp(valueAreaFraction, 0.1, 0.99);
  let valIdx = pocIdx;
  let vahIdx = pocIdx;
  let acc = Math.max(0, rawVolumes[pocIdx] || 0);

  while (acc < target && (valIdx > 0 || vahIdx < n - 1)) {
    const up1 = vahIdx + 1 < n ? Math.max(0, rawVolumes[vahIdx + 1] || 0) : -1;
    const up2 = vahIdx + 2 < n ? Math.max(0, rawVolumes[vahIdx + 2] || 0) : 0;
    const upPair = up1 >= 0 ? up1 + up2 : -1;
    const upStep = vahIdx + 2 < n ? 2 : vahIdx + 1 < n ? 1 : 0;

    const dn1 = valIdx - 1 >= 0 ? Math.max(0, rawVolumes[valIdx - 1] || 0) : -1;
    const dn2 = valIdx - 2 >= 0 ? Math.max(0, rawVolumes[valIdx - 2] || 0) : 0;
    const dnPair = dn1 >= 0 ? dn1 + dn2 : -1;
    const dnStep = valIdx - 2 >= 0 ? 2 : valIdx - 1 >= 0 ? 1 : 0;

    if (upStep === 0 && dnStep === 0) break;

    if (upPair > dnPair || (upPair === dnPair && upStep > 0 && dnStep === 0)) {
      vahIdx += upStep;
      acc += Math.max(0, upPair);
    } else if (dnStep > 0) {
      valIdx -= dnStep;
      acc += Math.max(0, dnPair);
    } else {
      vahIdx += upStep;
      acc += Math.max(0, upPair);
    }
  }

  return { pocIdx, valIdx, vahIdx, totalVolume };
}

function resolveSliceBounds(
  candles: Candle[],
  endIdxInclusive: number,
  mode: VolumeProfileMode,
  lookbackBars: number,
  compositeSessions: number
): { startIdx: number; endIdx: number } {
  const endIdx = Math.min(candles.length - 1, Math.max(0, endIdxInclusive));
  if (mode === 'rolling') {
    const startIdx = Math.max(0, endIdx - lookbackBars + 1);
    return { startIdx, endIdx };
  }

  const endDay = utcDayKey(candles[endIdx].time);

  if (mode === 'session') {
    // Walk back to start of current UTC session
    let curStart = endIdx;
    while (curStart > 0 && utcDayKey(candles[curStart - 1].time) === endDay) {
      curStart--;
    }
    const curCount = endIdx - curStart + 1;
    // Early in a brand-new UTC day (< 8 bars), anchor to previous completed session for stability
    if (curCount < 8 && curStart > 0) {
      const prevEnd = curStart - 1;
      const prevDay = utcDayKey(candles[prevEnd].time);
      let prevStart = prevEnd;
      while (prevStart > 0 && utcDayKey(candles[prevStart - 1].time) === prevDay) {
        prevStart--;
      }
      return { startIdx: prevStart, endIdx: prevEnd };
    }
    return { startIdx: curStart, endIdx };
  }

  // 'composite': include the last `compositeSessions` distinct UTC days up to endIdx
  let daysSeen = 1;
  let lastDay = endDay;
  let startIdx = endIdx;
  while (startIdx > 0) {
    const d = utcDayKey(candles[startIdx - 1].time);
    if (d !== lastDay) {
      if (daysSeen >= compositeSessions) break;
      daysSeen++;
      lastDay = d;
    }
    startIdx--;
  }
  return { startIdx, endIdx };
}

function calcSliceAtr(candles: Candle[], startIdx: number, endIdx: number, period = 14): number {
  const count = endIdx - startIdx + 1;
  if (count <= 0) return 0;
  const from = Math.max(startIdx, endIdx - Math.max(period * 2, 28) + 1);
  let sum = 0;
  let n = 0;
  for (let i = from; i <= endIdx; i++) {
    const c = candles[i];
    const prevClose = i > startIdx ? candles[i - 1].close : c.open;
    const tr = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
    if (Number.isFinite(tr) && tr > 0) {
      sum += tr;
      n++;
    }
  }
  return n > 0 ? sum / n : 0;
}

/**
 * Gaussian Kernel Density Estimation over binned volume array.
 * Boundary-renormalized so extreme top/bottom bins are neither attenuated nor artificially spiked.
 */
function smoothGaussianKde(rawVolumes: number[], sigmaBin: number): number[] {
  const n = rawVolumes.length;
  if (n === 0) return [];
  const sigma = Math.max(0.6, sigmaBin);
  const radius = Math.min(n - 1, Math.max(2, Math.ceil(sigma * 3)));
  const twoSigSq = 2 * sigma * sigma;

  const weights = new Float64Array(radius + 1);
  for (let k = 0; k <= radius; k++) {
    weights[k] = Math.exp(-(k * k) / twoSigSq);
  }

  const out = new Array<number>(n).fill(0);
  let maxVal = 0;

  for (let i = 0; i < n; i++) {
    let num = 0;
    let den = 0;
    const jStart = Math.max(0, i - radius);
    const jEnd = Math.min(n - 1, i + radius);
    for (let j = jStart; j <= jEnd; j++) {
      const w = weights[Math.abs(i - j)];
      num += rawVolumes[j] * w;
      den += w;
    }
    const val = den > 0 ? num / den : 0;
    out[i] = val;
    if (val > maxVal) maxVal = val;
  }

  if (maxVal > 0) {
    for (let i = 0; i < n; i++) out[i] /= maxVal;
  }
  return out;
}

interface CandidatePeak {
  idx: number;
  density: number;
  prominence: number;
  refBase: number;
}

function detectPeaksAndValleys(
  kde: number[],
  bins: VolumeProfileBin[],
  totalVolume: number,
  sigmaBin: number,
  hvnProminence: number,
  lvnProminence: number,
  maxNodes: number
): { hvns: VolumeNode[]; lvns: VolumeNode[] } {
  const n = kde.length;
  if (n < 5) return { hvns: [], lvns: [] };

  // 1. Collect local maxima (collapsing flat plateaus to midpoint)
  const rawPeakIndices: number[] = [];
  let i = 1;
  while (i < n - 1) {
    if (kde[i] > kde[i - 1]) {
      let j = i;
      while (j + 1 < n - 1 && kde[j + 1] === kde[i]) j++;
      if (kde[j] > kde[j + 1]) {
        rawPeakIndices.push(Math.round((i + j) / 2));
      }
      i = j + 1;
    } else {
      i++;
    }
  }

  // Fallback: if strictly monotonic / edge peak, include global max
  if (rawPeakIndices.length === 0) {
    let best = 0;
    for (let k = 1; k < n; k++) {
      if (kde[k] > kde[best]) best = k;
    }
    rawPeakIndices.push(best);
  }

  // 2. Topological prominence for every local peak (standard scipy peak_prominences definition)
  const globalMax = Math.max(...kde);
  const candidates: CandidatePeak[] = [];
  for (const idx of rawPeakIndices) {
    const h = kde[idx];
    let leftMin = h;
    for (let l = idx - 1; l >= 0; l--) {
      if (kde[l] < leftMin) leftMin = kde[l];
      if (kde[l] > h) break;
    }
    let rightMin = h;
    for (let r = idx + 1; r < n; r++) {
      if (kde[r] < rightMin) rightMin = kde[r];
      if (kde[r] > h) break;
    }
    const isGlobal = h >= globalMax - 1e-9;
    const refBase = isGlobal ? Math.min(leftMin, rightMin) : Math.max(leftMin, rightMin);
    const prominence = Math.max(0, h - refBase);
    candidates.push({ idx, density: h, prominence, refBase });
  }

  const minSep = Math.max(2, Math.round(sigmaBin * 1.4));

  // Qualifying peaks for HVN selection
  const rankedPeaks = candidates
    .filter((p) => p.density >= 0.32 && (p.prominence >= hvnProminence || p.density >= globalMax - 1e-9))
    .sort((a, b) => b.density * 0.6 + b.prominence * 0.4 - (a.density * 0.6 + a.prominence * 0.4));

  const selectedPeaks: CandidatePeak[] = [];
  for (const p of rankedPeaks) {
    if (selectedPeaks.some((s) => Math.abs(s.idx - p.idx) < minSep)) continue;
    selectedPeaks.push(p);
    if (selectedPeaks.length >= maxNodes) break;
  }

  const hvns: VolumeNode[] = selectedPeaks.map((p) => {
    const threshold = p.refBase + p.prominence * 0.58;
    const maxHalfBins = Math.max(1, Math.min(4, Math.ceil(sigmaBin * 1.1)));
    let lo = p.idx;
    while (lo > 0 && p.idx - lo < maxHalfBins && kde[lo - 1] >= threshold) lo--;
    let hi = p.idx;
    while (hi < n - 1 && hi - p.idx < maxHalfBins && kde[hi + 1] >= threshold) hi++;

    let volSum = 0;
    for (let b = lo; b <= hi; b++) volSum += bins[b].rawVolume;

    return {
      kind: 'HVN',
      price: bins[p.idx].price,
      low: bins[lo].low,
      high: bins[hi].high,
      binIndex: p.idx,
      density: p.density,
      prominence: p.prominence,
      volumeShare: totalVolume > 0 ? volSum / totalVolume : 0,
    };
  });

  // 3. Structural LVNs: deepest valleys STRICTLY between qualifying peaks (never empty chart tails!)
  const structuralPeaks = candidates
    .filter((p) => p.density >= 0.28 && (p.prominence >= hvnProminence * 0.65 || p.density >= globalMax - 1e-9))
    .sort((a, b) => a.idx - b.idx);

  // Deduplicate closely spaced structural peaks (keep taller peak)
  const cleanPeaks: CandidatePeak[] = [];
  for (const p of structuralPeaks) {
    const prev = cleanPeaks[cleanPeaks.length - 1];
    if (prev && p.idx - prev.idx < minSep) {
      if (p.density > prev.density) cleanPeaks[cleanPeaks.length - 1] = p;
    } else {
      cleanPeaks.push(p);
    }
  }

  const candidateLvns: VolumeNode[] = [];
  for (let k = 0; k < cleanPeaks.length - 1; k++) {
    const pLeft = cleanPeaks[k];
    const pRight = cleanPeaks[k + 1];
    if (pRight.idx - pLeft.idx < 2) continue;

    let minIdx = pLeft.idx + 1;
    let minVal = kde[minIdx];
    for (let b = pLeft.idx + 2; b < pRight.idx; b++) {
      if (kde[b] < minVal) {
        minVal = kde[b];
        minIdx = b;
      }
    }

    const flankHeight = Math.min(pLeft.density, pRight.density);
    const valleyDepth = Math.max(0, flankHeight - minVal);
    if (valleyDepth < lvnProminence) continue;
    if (minVal > flankHeight * 0.72) continue;

    const lvThreshold = minVal + valleyDepth * 0.32;
    const maxHalfBins = Math.max(1, Math.min(3, Math.ceil(sigmaBin * 0.9)));
    let lo = minIdx;
    while (lo > pLeft.idx + 1 && minIdx - lo < maxHalfBins && kde[lo - 1] <= lvThreshold) lo--;
    let hi = minIdx;
    while (hi < pRight.idx - 1 && hi - minIdx < maxHalfBins && kde[hi + 1] <= lvThreshold) hi++;

    let volSum = 0;
    for (let b = lo; b <= hi; b++) volSum += bins[b].rawVolume;

    candidateLvns.push({
      kind: 'LVN',
      price: bins[minIdx].price,
      low: bins[lo].low,
      high: bins[hi].high,
      binIndex: minIdx,
      density: minVal,
      prominence: valleyDepth,
      volumeShare: totalVolume > 0 ? volSum / totalVolume : 0,
    });
  }

  const lvns = candidateLvns
    .sort((a, b) => b.prominence - a.prominence)
    .slice(0, maxNodes);

  return { hvns, lvns };
}

/**
 * Core causal calculation over candles[startIdx .. endIdx] (inclusive).
 * Does not copy the candles array — fast enough for thousands of Strategy Tester bars.
 */
export function calcVolumeProfileSlice(
  candles: Candle[],
  startIdx: number,
  endIdx: number,
  options: VolumeProfileOptions = {}
): VolumeProfileResult | null {
  if (!candles || candles.length === 0) return null;
  const s = Math.max(0, startIdx);
  const e = Math.min(candles.length - 1, endIdx);
  const barCount = e - s + 1;
  if (barCount < 5) return null;

  const numBins = clamp(Math.round(options.bins ?? 64), 24, 128);
  const kdeBandwidthAtr = clamp(options.kdeBandwidthAtr ?? 0.25, 0.08, 1.2);
  const rawVaPct = options.valueAreaPct ?? 0.7;
  const vaFraction = clamp(rawVaPct > 1 ? rawVaPct / 100 : rawVaPct, 0.5, 0.95);
  const hvnProminence = clamp(options.hvnProminence ?? 0.2, 0.05, 0.6);
  const lvnProminence = clamp(options.lvnProminence ?? 0.16, 0.04, 0.6);
  const maxNodes = clamp(Math.round(options.maxNodes ?? 3), 1, 8);

  const wasmRes = wasmCalcVolumeProfileSlice(candles, s, e, {
    bins: numBins,
    kdeBandwidthAtr,
    vaFraction,
    hvnProminence,
    lvnProminence,
    maxNodes,
  });
  if (wasmRes) return wasmRes;

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  let sumVol = 0;

  for (let i = s; i <= e; i++) {
    const c = candles[i];
    if (c.low < minPrice) minPrice = c.low;
    if (c.high > maxPrice) maxPrice = c.high;
    if (Number.isFinite(c.volume) && c.volume > 0) sumVol += c.volume;
  }

  const priceRange = maxPrice - minPrice;
  if (!Number.isFinite(priceRange) || priceRange <= 0) return null;

  const dataMode: 'volume' | 'tpo_fallback' = sumVol > 0 ? 'volume' : 'tpo_fallback';
  const binSize = priceRange / numBins;
  const rawVolumes = new Array<number>(numBins).fill(0);
  const buyVolumes = new Array<number>(numBins).fill(0);
  const sellVolumes = new Array<number>(numBins).fill(0);

  for (let i = s; i <= e; i++) {
    const c = candles[i];
    const barVol = dataMode === 'volume' ? Math.max(0, c.volume || 0) : 1;
    if (barVol <= 0) continue;

    const barRange = c.high - c.low;
    const buyFrac = barRange > 0 ? clamp((c.close - c.low) / barRange, 0.15, 0.85) : c.close >= c.open ? 0.6 : 0.4;
    const sellFrac = 1 - buyFrac;

    const loBin = clamp(Math.floor((c.low - minPrice) / binSize), 0, numBins - 1);
    const hiBin = clamp(Math.floor((c.high - minPrice) / binSize), 0, numBins - 1);

    const bodyLow = Math.min(c.open, c.close);
    const bodyHigh = Math.max(c.open, c.close);
    const bLoBin = clamp(Math.floor((bodyLow - minPrice) / binSize), loBin, hiBin);
    const bHiBin = clamp(Math.floor((bodyHigh - minPrice) / binSize), bLoBin, hiBin);

    // 60% weighted across candle body (where most two-sided volume executes) + 40% across full range
    const fullCount = hiBin - loBin + 1;
    const bodyCount = bHiBin - bLoBin + 1;
    const fullShare = (barVol * 0.4) / fullCount;
    const bodyShare = (barVol * 0.6) / bodyCount;

    for (let b = loBin; b <= hiBin; b++) {
      rawVolumes[b] += fullShare;
      buyVolumes[b] += fullShare * buyFrac;
      sellVolumes[b] += fullShare * sellFrac;
    }
    for (let b = bLoBin; b <= bHiBin; b++) {
      rawVolumes[b] += bodyShare;
      buyVolumes[b] += bodyShare * buyFrac;
      sellVolumes[b] += bodyShare * sellFrac;
    }
  }

  const { pocIdx, valIdx, vahIdx, totalVolume } = computeValueAreaIndices(rawVolumes, vaFraction);
  const atr = calcSliceAtr(candles, s, e, 14) || priceRange / 12;
  const sigmaPrice = Math.max(binSize * 1.2, atr * kdeBandwidthAtr);
  const sigmaBin = clamp(sigmaPrice / binSize, 0.9, numBins / 5);
  const kde = smoothGaussianKde(rawVolumes, sigmaBin);

  const bins: VolumeProfileBin[] = new Array(numBins);
  for (let b = 0; b < numBins; b++) {
    const low = minPrice + b * binSize;
    const high = low + binSize;
    bins[b] = {
      price: low + binSize * 0.5,
      low,
      high,
      rawVolume: rawVolumes[b],
      buyVolume: buyVolumes[b],
      sellVolume: sellVolumes[b],
      kdeDensity: kde[b],
      inValueArea: b >= valIdx && b <= vahIdx,
    };
  }

  const { hvns, lvns } = detectPeaksAndValleys(
    kde,
    bins,
    totalVolume,
    sigmaBin,
    hvnProminence,
    lvnProminence,
    maxNodes
  );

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

/**
 * Computes the Volume Profile up through the latest available candle (for chart overlay).
 */
export function calcVolumeProfile(
  candles: Candle[],
  options: VolumeProfileOptions = {}
): VolumeProfileResult | null {
  if (!candles || candles.length < 5) return null;
  const mode: VolumeProfileMode = options.mode ?? 'rolling';
  const lookbackBars = clamp(Math.round(options.lookbackBars ?? 120), 20, 1200);
  const compositeSessions = clamp(Math.round(options.compositeSessions ?? 3), 1, 15);
  const { startIdx, endIdx } = resolveSliceBounds(
    candles,
    candles.length - 1,
    mode,
    lookbackBars,
    compositeSessions
  );
  return calcVolumeProfileSlice(candles, startIdx, endIdx, options);
}

/**
 * Strictly zero-lookahead causal profile evaluated BEFORE bar `barIdx` closes
 * (uses ONLY completed bars `candles[.. barIdx - 1]`).
 */
export function calcVolumeProfileAtBar(
  candles: Candle[],
  barIdx: number,
  options: VolumeProfileOptions = {}
): VolumeProfileResult | null {
  if (!candles || barIdx < 6 || barIdx >= candles.length) return null;
  const mode: VolumeProfileMode = options.mode ?? 'rolling';
  const lookbackBars = clamp(Math.round(options.lookbackBars ?? 120), 20, 1200);
  const compositeSessions = clamp(Math.round(options.compositeSessions ?? 3), 1, 15);
  const { startIdx, endIdx } = resolveSliceBounds(
    candles,
    barIdx - 1,
    mode,
    lookbackBars,
    compositeSessions
  );
  return calcVolumeProfileSlice(candles, startIdx, endIdx, options);
}

/**
 * Classifies where a candidate entry price sits relative to a causal Volume Profile.
 */
export function classifyPriceContext(
  price: number,
  profile: VolumeProfileResult,
  atr: number
): {
  context: VolumePriceContext;
  nearestHvn: VolumeNode | null;
  nearestLvn: VolumeNode | null;
  nearestHvnDistAtr: number;
  nearestLvnDistAtr: number;
  vaEdgeDistAtr: number;
} {
  const safeAtr = Math.max(1e-9, atr > 0 ? atr : profile.atr || profile.binSize);

  let nearestHvn: VolumeNode | null = null;
  let nearestHvnDist = Infinity;
  let insideHvn = false;
  for (const h of profile.hvns) {
    const d = Math.abs(price - h.price);
    if (d < nearestHvnDist) {
      nearestHvnDist = d;
      nearestHvn = h;
    }
    if (price >= h.low && price <= h.high) insideHvn = true;
  }

  let nearestLvn: VolumeNode | null = null;
  let nearestLvnDist = Infinity;
  let insideLvn = false;
  for (const l of profile.lvns) {
    const d = Math.abs(price - l.price);
    if (d < nearestLvnDist) {
      nearestLvnDist = d;
      nearestLvn = l;
    }
    if (price >= l.low && price <= l.high) insideLvn = true;
  }

  const vaEdgeDist = Math.min(Math.abs(price - profile.vah), Math.abs(price - profile.val));
  const nearestHvnDistAtr = nearestHvnDist / safeAtr;
  const nearestLvnDistAtr = nearestLvnDist / safeAtr;
  const vaEdgeDistAtr = vaEdgeDist / safeAtr;

  let context: VolumePriceContext = 'NEUTRAL';
  if (insideLvn || nearestLvnDistAtr <= 0.45) {
    context = 'LVN_POCKET';
  } else if (vaEdgeDistAtr <= 0.45) {
    context = 'VA_EDGE';
  } else if (insideHvn || Math.abs(price - profile.poc) / safeAtr <= 0.35) {
    context = 'HVN_CHOP';
  } else if (price > profile.vah || price < profile.val) {
    context = 'OUTSIDE_VA';
  }

  return {
    context,
    nearestHvn,
    nearestLvn,
    nearestHvnDistAtr,
    nearestLvnDistAtr,
    vaEdgeDistAtr,
  };
}

/**
 * Finds the nearest opposing HVN or POC in the trade direction (candidate liquidity magnet / take-profit cap).
 */
export function findNearestOpposingHvn(
  entryPrice: number,
  side: 'buy' | 'sell',
  profile: VolumeProfileResult
): number | null {
  const candidates: number[] = [profile.poc, ...profile.hvns.map((h) => h.price)];
  let best: number | null = null;
  let bestDist = Infinity;
  for (const p of candidates) {
    if (side === 'buy' && p > entryPrice) {
      const d = p - entryPrice;
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    } else if (side === 'sell' && p < entryPrice) {
      const d = entryPrice - p;
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
  }
  return best;
}
