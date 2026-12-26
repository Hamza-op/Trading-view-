import test from 'node:test';
import assert from 'node:assert/strict';
import type { Candle } from '../data/types';
import {
  calcVolumeProfile,
  calcVolumeProfileAtBar,
  classifyPriceContext,
  computeValueAreaIndices,
  findNearestOpposingHvn,
} from './pa/volumeProfileNodes';

function makeBar(time: number, open: number, high: number, low: number, close: number, volume: number): Candle {
  return { time, open, high, low, close, volume };
}

test('computeValueAreaIndices matches textbook CBOT / Bookmap 70% Value Area calculation', () => {
  // Prices: 6001..6007 -> indices 0..6
  // Volumes: [9000, 10000, 22000, 24000, 31200, 21200, 20000, 15000, 11600] -> total 164,000
  // Target 70% = 114,800; POC at idx 4 (31,200)
  // Step 1: below pair (idx 3+2 = 46,000) > above pair (idx 5+6 = 41,200) -> acc = 77,200, valIdx=2, vahIdx=4
  // Step 2: above pair (idx 5+6 = 41,200) > below pair (idx 1+0 = 19,000) -> acc = 118,400 >= 114,800 -> valIdx=2, vahIdx=6
  const vols = [9000, 10000, 22000, 24000, 31200, 21200, 20000, 15000, 11600];
  const res = computeValueAreaIndices(vols, 0.7);
  assert.equal(res.totalVolume, 164000);
  assert.equal(res.pocIdx, 4);
  assert.equal(res.valIdx, 2);
  assert.equal(res.vahIdx, 6);
});

test('Gaussian-KDE Volume Profile detects bimodal HVNs and structural LVN between them (not outer tails)', () => {
  const candles: Candle[] = [];
  const t0 = 1700000000;
  // Cluster 1: 45 bars trading heavily around 100.0 (99.2..100.8)
  for (let i = 0; i < 45; i++) {
    const mid = 100 + Math.sin(i * 0.7) * 0.4;
    candles.push(makeBar(t0 + i * 900, mid - 0.2, mid + 0.5, mid - 0.5, mid + 0.2, 500));
  }
  // Thin impulse gap through 105.0 (only 3 fast low-volume bars)
  candles.push(makeBar(t0 + 45 * 900, 101.0, 104.2, 100.8, 104.0, 40));
  candles.push(makeBar(t0 + 46 * 900, 104.0, 107.2, 103.8, 107.0, 35));
  candles.push(makeBar(t0 + 47 * 900, 107.0, 109.6, 106.8, 109.5, 45));

  // Cluster 2: 45 bars trading heavily around 110.0 (109.2..110.8)
  for (let i = 0; i < 45; i++) {
    const mid = 110 + Math.cos(i * 0.7) * 0.4;
    candles.push(makeBar(t0 + (48 + i) * 900, mid - 0.2, mid + 0.5, mid - 0.5, mid + 0.2, 460));
  }

  const profile = calcVolumeProfile(candles, {
    mode: 'rolling',
    lookbackBars: 120,
    bins: 64,
    kdeBandwidthAtr: 0.25,
    maxNodes: 3,
  });

  assert.ok(profile, 'Profile should compute on bimodal candles');
  assert.equal(profile.dataMode, 'volume');
  assert.ok(profile.hvns.length >= 2, `Expected >=2 HVNs, got ${profile.hvns.length}`);
  assert.ok(profile.lvns.length >= 1, `Expected >=1 LVN between HVNs, got ${profile.lvns.length}`);

  const hvnPrices = profile.hvns.map((h) => h.price).sort((a, b) => a - b);
  assert.ok(Math.abs(hvnPrices[0] - 100) < 1.2, `Lower HVN should be near 100, got ${hvnPrices[0]}`);
  assert.ok(Math.abs(hvnPrices[hvnPrices.length - 1] - 110) < 1.2, `Upper HVN should be near 110, got ${hvnPrices[hvnPrices.length - 1]}`);

  const lvnPrice = profile.lvns[0].price;
  assert.ok(
    lvnPrice > 102 && lvnPrice < 108,
    `Primary LVN must lie strictly in the thin pocket between 100 and 110, got ${lvnPrice}`
  );

  // Context classification verifies HVN_CHOP vs LVN_POCKET and opposing HVN target
  const hvnCtx = classifyPriceContext(hvnPrices[0], profile, profile.atr);
  assert.equal(hvnCtx.context, 'HVN_CHOP');
  const lvnCtx = classifyPriceContext(lvnPrice, profile, profile.atr);
  assert.equal(lvnCtx.context, 'LVN_POCKET');
  const oppUp = findNearestOpposingHvn(lvnPrice, 'buy', profile);
  assert.ok(oppUp != null && oppUp > lvnPrice && Math.abs(oppUp - 110) < 1.5);
});

test('calcVolumeProfileAtBar is strictly zero-lookahead (invariant to future bars)', () => {
  const t0 = 1700000000;
  const base: Candle[] = [];
  for (let i = 0; i < 80; i++) {
    const p = 2000 + Math.sin(i * 0.2) * 15;
    base.push(makeBar(t0 + i * 900, p - 1, p + 3, p - 3, p + 1, 100 + (i % 7) * 25));
  }

  const withFuture: Candle[] = [...base];
  // Append massive future volume spike at completely different prices
  for (let i = 80; i < 200; i++) {
    const p = 2400 + Math.sin(i * 0.3) * 10;
    withFuture.push(makeBar(t0 + i * 900, p - 2, p + 4, p - 4, p + 2, 999999));
  }

  const evalIdx = 75;
  const pTrunc = calcVolumeProfileAtBar(base, evalIdx, { mode: 'rolling', lookbackBars: 60, bins: 48 });
  const pFull = calcVolumeProfileAtBar(withFuture, evalIdx, { mode: 'rolling', lookbackBars: 60, bins: 48 });

  assert.ok(pTrunc && pFull);
  assert.equal(pTrunc.poc, pFull.poc);
  assert.equal(pTrunc.vah, pFull.vah);
  assert.equal(pTrunc.val, pFull.val);
  assert.deepEqual(pTrunc.hvns, pFull.hvns);
  assert.deepEqual(pTrunc.lvns, pFull.lvns);
  assert.equal(pFull.toTime, base[evalIdx - 1].time, 'Must end strictly at barIdx - 1');
});

test('calcVolumeProfile gracefully falls back to TPO mode when imported bars have zero volume', () => {
  const t0 = 1700000000;
  const zeroVol: Candle[] = [];
  for (let i = 0; i < 40; i++) {
    const p = 500 + (i < 20 ? 0 : 12) + Math.sin(i) * 0.5;
    zeroVol.push(makeBar(t0 + i * 900, p - 0.3, p + 0.8, p - 0.8, p + 0.3, 0));
  }
  const profile = calcVolumeProfile(zeroVol, { mode: 'rolling', lookbackBars: 40, bins: 40 });
  assert.ok(profile);
  assert.equal(profile.dataMode, 'tpo_fallback');
  assert.ok(profile.totalVolume > 0);
  assert.ok(profile.hvns.length >= 1);
});
