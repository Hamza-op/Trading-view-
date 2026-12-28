import test from 'node:test';
import assert from 'node:assert/strict';
import { Candle } from '../data/types';
import {
  calcAlchemistEntries,
  calcMsnrKeyLevels,
  getParentHtf,
  getSmtTwinConfig,
} from './priceAction';

function mkBar(time: number, open: number, high: number, low: number, close: number): Candle {
  return { time, open, high, low, close, volume: 100 };
}

test('MSNR Key Levels detects R & S strictly on candle bodies (not wicks)', () => {
  const t0 = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  const step = 900;
  const prices = [
    [100, 102, 99, 101],
    [101, 104, 100, 103],
    [103, 107, 102, 106],
    [106, 114, 105, 108], // R peak: wick 114, body top 108
    [108, 109, 103, 104], // next bear candle opens 108
    [104, 105, 101, 102],
    [102, 103, 98, 99],
    [99, 100, 92, 97],    // S trough: wick 92, body bot 97
    [97, 102, 96, 101],   // next bull candle opens 97
    [101, 104, 100, 103],
    [103, 105, 101, 102],
    [102, 104, 100, 103],
  ];
  const candles = prices.map(([o, h, l, c], i) => mkBar(t0 + i * step, o, h, l, c));
  const levels = calcMsnrKeyLevels(candles, {
    swingLength: 2,
    showSR: true,
    showFlip: false,
    showOcl: false,
    showQm: false,
    showStrongOb: false,
  });

  const res = levels.find((l) => l.kind === 'R');
  const sup = levels.find((l) => l.kind === 'S');
  assert.ok(res, 'Should detect Resistance (R)');
  assert.ok(sup, 'Should detect Support (S)');
  assert.equal(res!.price, 108, 'Resistance must anchor on body close/open (108), not wick (114)');
  assert.equal(res!.invalidationPrice, 114);
  assert.equal(sup!.price, 97, 'Support must anchor on body close/open (97), not wick (92)');
  assert.equal(sup!.invalidationPrice, 92);
});

test('MSNR Key Levels detects RBS & SBR role reversals after close breaks R / S', () => {
  const t0 = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  const step = 900;
  const rPrices = [
    [100, 102, 99, 101],
    [101, 104, 100, 103],
    [103, 107, 102, 106],
    [106, 110, 105, 108], // R at 108, wick 110
    [108, 109, 104, 105],
    [105, 106, 102, 103],
    [103, 105, 102, 104],
    [104, 113, 103, 112], // closes cleanly above 110 -> RBS flip!
    [112, 114, 109, 113],
    [113, 115, 111, 114],
  ];
  const rCandles = rPrices.map(([o, h, l, c], i) => mkBar(t0 + i * step, o, h, l, c));
  const rLevels = calcMsnrKeyLevels(rCandles, {
    swingLength: 2,
    showSR: true,
    showFlip: true,
    showOcl: false,
    showQm: false,
    showStrongOb: false,
  });
  const rbs = rLevels.find((l) => l.kind === 'RBS');
  assert.ok(rbs, 'Should emit RBS after clean upward break of R');
  assert.equal(rbs!.side, 'bull');
  assert.equal(rbs!.price, 108);

  // Mirror for SBR
  const sPrices = [
    [100, 101, 98, 99],
    [99, 100, 96, 97],
    [97, 98, 93, 94],
    [94, 95, 90, 92],     // S at 92, wick 90
    [92, 96, 91, 95],
    [95, 98, 94, 97],
    [97, 98, 95, 96],
    [96, 97, 87, 88],     // closes cleanly below 90 -> SBR flip!
    [88, 91, 86, 87],
    [87, 89, 85, 86],
  ];
  const sCandles = sPrices.map(([o, h, l, c], i) => mkBar(t0 + i * step, o, h, l, c));
  const sLevels = calcMsnrKeyLevels(sCandles, {
    swingLength: 2,
    showSR: true,
    showFlip: true,
    showOcl: false,
    showQm: false,
    showStrongOb: false,
  });
  const sbr = sLevels.find((l) => l.kind === 'SBR');
  assert.ok(sbr, 'Should emit SBR after clean downward break of S');
  assert.equal(sbr!.side, 'bear');
  assert.equal(sbr!.price, 92);
});

test('MSNR Key Levels detects OCL_BULL & OCL_BEAR at exact 2-candle boundary', () => {
  const t0 = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  const step = 900;
  const bars: Candle[] = [];
  for (let i = 0; i < 6; i++) bars.push(mkBar(t0 + i * step, 100, 101, 99, 100.2));
  // 2 consecutive solid bullish displacement candles: boundary at 102.5
  bars.push(mkBar(t0 + 6 * step, 100.2, 102.8, 100.1, 102.5));
  bars.push(mkBar(t0 + 7 * step, 102.5, 106.0, 102.3, 105.6));
  bars.push(mkBar(t0 + 8 * step, 105.6, 106.5, 104.5, 105.8));

  const bullLevels = calcMsnrKeyLevels(bars, {
    showSR: false,
    showFlip: false,
    showOcl: true,
    showQm: false,
    showStrongOb: false,
  });
  const oclBull = bullLevels.find((l) => l.kind === 'OCL_BULL');
  assert.ok(oclBull, 'Should detect OCL_BULL');
  assert.equal(oclBull!.price, 102.5);

  // Bearish OCL
  const bBars: Candle[] = [];
  for (let i = 0; i < 6; i++) bBars.push(mkBar(t0 + i * step, 100, 101, 99, 99.8));
  bBars.push(mkBar(t0 + 6 * step, 99.8, 99.9, 97.2, 97.5));
  bBars.push(mkBar(t0 + 7 * step, 97.5, 97.7, 94.0, 94.4));
  bBars.push(mkBar(t0 + 8 * step, 94.4, 95.5, 93.5, 94.2));

  const bearLevels = calcMsnrKeyLevels(bBars, {
    showSR: false,
    showFlip: false,
    showOcl: true,
    showQm: false,
    showStrongOb: false,
  });
  const oclBear = bearLevels.find((l) => l.kind === 'OCL_BEAR');
  assert.ok(oclBear, 'Should detect OCL_BEAR');
  assert.equal(oclBear!.price, 97.5);
});

test('MSNR Key Levels detects QM_BEAR & QM_BULL at left-shoulder body level', () => {
  const t0 = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  const step = 900;
  // Bearish QM: H1 (body 108, wick 109) -> L1 (98) -> H2 (wick 114, Head) -> break below 98
  const raw = [
    [100, 101, 99, 100],
    [100, 103, 99, 102],
    [102, 106, 101, 105],
    [105, 109, 104, 108], // idx 3: H1 left shoulder (body 108)
    [108, 108.5, 102, 103],
    [103, 104, 100, 101],
    [101, 102, 98, 99],   // idx 6: L1 mid low (98)
    [99, 105, 98.5, 104],
    [104, 108, 103, 107],
    [107, 114, 106, 111], // idx 9: H2 head (>109)
    [111, 112, 104, 105],
    [105, 106, 100, 101],
    [101, 102, 94, 95],   // idx 12: breaks below L1 (98)
    [95, 99, 94, 98],
    [98, 102, 97, 101],
  ];
  const candles = raw.map(([o, h, l, c], i) => mkBar(t0 + i * step, o, h, l, c));
  const levels = calcMsnrKeyLevels(candles, {
    swingLength: 2,
    showSR: false,
    showFlip: false,
    showOcl: false,
    showQm: true,
    showStrongOb: false,
  });
  const qmBear = levels.find((l) => l.kind === 'QM_BEAR');
  assert.ok(qmBear, 'Should detect QM_BEAR');
  assert.equal(qmBear!.price, 108, 'QM_BEAR must anchor at left shoulder body price');
  assert.equal(qmBear!.invalidationPrice, 114, 'QM_BEAR invalidation must be Head high');

  // Mirror for Bullish QM
  const bullCandles = raw.map(([o, h, l, c], i) =>
    mkBar(t0 + i * step, 200 - o, 200 - l, 200 - h, 200 - c)
  );
  const bullLevels = calcMsnrKeyLevels(bullCandles, {
    swingLength: 2,
    showSR: false,
    showFlip: false,
    showOcl: false,
    showQm: true,
    showStrongOb: false,
  });
  const qmBull = bullLevels.find((l) => l.kind === 'QM_BULL');
  assert.ok(qmBull, 'Should detect QM_BULL');
  assert.equal(qmBull!.price, 92, 'QM_BULL must anchor at left shoulder body price');
  assert.equal(qmBull!.invalidationPrice, 86, 'QM_BULL invalidation must be Head low');
});

test('MSNR Strong OB requires prior liquidity sweep before engulfing', () => {
  const t0 = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  const step = 900;

  // Case A: WITH sweep below prior 3-bar low (99.0)
  const withSweep: Candle[] = [
    mkBar(t0 + 0 * step, 100, 101, 99.0, 100),
    mkBar(t0 + 1 * step, 100, 101, 99.2, 100),
    mkBar(t0 + 2 * step, 100, 101, 99.1, 100),
    mkBar(t0 + 3 * step, 100, 100.2, 98.2, 99.3), // sweeps below 99.0!
    mkBar(t0 + 4 * step, 99.3, 103.0, 99.1, 102.6), // strong bullish engulfing
    mkBar(t0 + 5 * step, 102.6, 103.5, 102.0, 103.0),
  ];
  const sweepRes = calcMsnrKeyLevels(withSweep, {
    showSR: false,
    showFlip: false,
    showOcl: false,
    showQm: false,
    showStrongOb: true,
  });
  const obBull = sweepRes.find((l) => l.kind === 'OB_BULL');
  assert.ok(obBull, 'Should detect OB_BULL when candle sweeps prior lows and engulfs');
  assert.equal(obBull!.price, 100);

  // Case B: WITHOUT sweep (low stays above 99.0)
  const noSweep: Candle[] = [
    mkBar(t0 + 0 * step, 100, 101, 99.0, 100),
    mkBar(t0 + 1 * step, 100, 101, 99.2, 100),
    mkBar(t0 + 2 * step, 100, 101, 99.1, 100),
    mkBar(t0 + 3 * step, 100, 100.2, 99.4, 99.6), // NO sweep
    mkBar(t0 + 4 * step, 99.6, 103.0, 99.5, 102.6), // engulfs, but no liquidity sweep
    mkBar(t0 + 5 * step, 102.6, 103.5, 102.0, 103.0),
  ];
  const noSweepRes = calcMsnrKeyLevels(noSweep, {
    showSR: false,
    showFlip: false,
    showOcl: false,
    showQm: false,
    showStrongOb: true,
  });
  assert.equal(
    noSweepRes.filter((l) => l.kind === 'OB_BULL').length,
    0,
    'Must NOT detect Strong OB without prior liquidity sweep'
  );
});

test('Alchemist Strict 4-Pillar Entry Points honors all gates, HTF refinement, and missing SMT', () => {
  assert.equal(getParentHtf('1m'), '15m');
  assert.equal(getParentHtf('5m'), '1H');
  assert.equal(getParentHtf('15m'), '4H');
  assert.equal(getParentHtf('1H'), '1D');
  assert.equal(getParentHtf('1D'), null);
  assert.equal(getSmtTwinConfig('OANDA:XAUUSD')?.twin, 'XAGUSD');

  // Build controlled 15m XAUUSD + XAGUSD intraday session (2026-01-05, UTC)
  // Asia Range: 00:00-05:00 UTC (bars 0..19) trading between 2650 and 2656
  // London (06:00-10:00 UTC) / NY AM Q3 (qtUtcOffset=-4 -> 12:00-18:00 local = 16:00-22:00 UTC)
  const day0 = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  const step = 900; // 15m
  const xau: Candle[] = [];
  const xag: Candle[] = [];

  for (let i = 0; i < 84; i++) {
    const t = day0 + i * step;
    // Gentle Asia range 2651..2655 (bars 0..19)
    let o = 2653;
    let h = 2654.2;
    let l = 2651.8;
    let c = 2653.2;

    // Correlated XAG defaults
    let so = 30.0;
    let sh = 30.1;
    let sl = 29.9;
    let sc = 30.02;

    if (i === 19) {
      h = 2655.5;
      l = 2650.5;
    }

    // Prior swing low around bar 28 (sweeps Asia Low 2650.5 -> 2648.0)
    if (i >= 24 && i <= 27) {
      o = 2652; h = 2652.5; l = 2649.5; c = 2650.0;
      so = 29.95; sh = 30.0; sl = 29.85; sc = 29.88;
    } else if (i === 28) {
      o = 2650.0; h = 2650.4; l = 2648.0; c = 2649.2;
      so = 29.88; sh = 29.9; sl = 29.50; sc = 29.60; // XAG deep low = 29.50
    } else if (i >= 29 && i <= 34) {
      // Rally up forming swing high at bar 34 (2660)
      const p = 2649.2 + (i - 28) * 1.8;
      o = p - 0.8; h = p + 0.5; l = p - 1.0; c = p + 0.2;
      so = 29.6 + (i - 28) * 0.08; sh = so + 0.1; sl = so - 0.02; sc = so + 0.07;
    } else if (i === 35 || i === 36) {
      // Pullback
      o = 2658; h = 2658.5; l = 2655.5; c = 2656.0;
    } else if (i >= 37 && i <= 40) {
      // Leg up breaking above 2660 (bullish BO!)
      o = 2656 + (i - 37) * 2.5;
      h = o + 3.0; l = o - 0.5; c = o + 2.5;
      if (i === 40) { h = 2672; c = 2671; }
    } else if (i >= 41 && i <= 50) {
      // Create fresh bullish OCL base around 2662 then rally to 2678 (ERL $)
      if (i === 41) { o = 2671; h = 2671.5; l = 2664; c = 2665; }
      else if (i === 42) { o = 2665; h = 2665.2; l = 2660; c = 2660.5; }
      else if (i === 43) { o = 2660.5; h = 2664.0; l = 2660.2; c = 2663.5; } // OCL candle 1
      else if (i === 44) { o = 2663.5; h = 2669.0; l = 2663.2; c = 2668.5; } // OCL candle 2 -> OCL at 2663.5
      else if (i === 48) { o = 2667.5; h = 2668.5; l = 2666.8; c = 2668.0; } // Stay above OB_BULL (2665) & bar 47 low (2666.5) so OCL_BULL (2663.5) stays fresh until bar 65
      else if (i === 49) { o = 2666.5; h = 2670; l = 2666.0; c = 2669.5; }
      else if (i === 50) { o = 2669.5; h = 2674; l = 2669.0; c = 2673.5; }
      else if (i === 47) { o = 2669; h = 2670; l = 2666.5; c = 2667; }
      else { o = 2668; h = 2671; l = 2667; c = 2669; }
    } else if (i >= 51 && i <= 66) {
      // High at 2680 (ERL $), clean post-BO IDM swing low at bar 56 (2666.0 > 2663.5),
      // then sweep IDM & tap OCL_BULL (2663.5) at bar 65 (16:15 UTC = 12:15 NY = Q3!)
      if (i === 52) { o = 2673; h = 2680; l = 2672; c = 2679; }
      else if (i === 54) { o = 2675; h = 2676; l = 2671; c = 2672; }
      else if (i === 55) { o = 2672; h = 2672.5; l = 2668.5; c = 2669; }
      else if (i === 56) { o = 2669; h = 2670; l = 2666.0; c = 2668.5; } // IDM low = 2666.0
      else if (i === 57) { o = 2668.5; h = 2672; l = 2668.0; c = 2671.5; }
      else if (i === 58) { o = 2671.5; h = 2675; l = 2671.0; c = 2674; }
      else if (i >= 62 && i <= 64) { o = 2674 - (i - 62) * 3; h = o + 0.5; l = o - 2.5; c = o - 2.0; }
      else if (i === 65) {
        // Sweep IDM (2666.0) & tap OCL (2663.5) with bullish rejection close!
        o = 2666.0; h = 2666.5; l = 2662.2; c = 2665.5;
        // XAG holds HIGHER low (29.75 > 29.50) -> Bullish SMT!
        so = 29.85; sh = 29.9; sl = 29.75; sc = 29.88;
      } else if (i === 66) {
        // Second bar of NY AM Q3 confirming bounce
        o = 2665.5; h = 2669.0; l = 2663.0; c = 2666.2;
        so = 29.88; sh = 29.95; sl = 29.80; sc = 29.92;
      } else {
        o = 2674; h = 2676; l = 2672; c = 2674;
      }
    }

    xau.push(mkBar(t, o, h, l, c));
    xag.push(mkBar(t, so, sh, sl, sc));
  }

  // Missing SMT twin when requireSmt is true -> 0 signals + statusNote
  const missingSmt = calcAlchemistEntries(xau, {
    symbol: 'OANDA:XAUUSD',
    timeframe: '15m',
    requireSmt: true,
    smtContext: null,
  });
  assert.equal(missingSmt.signals.length, 0);
  assert.ok(missingSmt.statusNote?.includes('XAGUSD'));

  // Positive case: XAG holds higher low -> SMT confirmed, all 4 pillars pass in Q3
  const strictBuy = calcAlchemistEntries(xau, {
    symbol: 'OANDA:XAUUSD',
    timeframe: '15m',
    swingLength: 2,
    minRR: 2.0,
    requireInducement: true,
    requireAsiaKillzone: true,
    requireQuarterlyTheory: true,
    requireSmt: true,
    refineFromHtf: false,
    smtContext: { twinSymbol: 'XAGUSD', inverse: false, candles: xag },
  });
  const buySigs = strictBuy.signals.filter((s) => s.side === 'buy');
  assert.ok(buySigs.length >= 1, 'Strict 4-pillar BUY setup must fire when all 4 pillars align');
  assert.equal(buySigs[0].qtQuarter, 'Q3');
  assert.equal(buySigs[0].hasInducement, true);
  assert.equal(buySigs[0].hasSmt, true);
  assert.ok(buySigs[0].rr >= 2.0);
  assert.ok(buySigs[0].slPrice < buySigs[0].entryPrice && buySigs[0].entryPrice < buySigs[0].tpPrice);
  assert.ok(buySigs[0].badge.includes('SMT'));

  // Negative case: Break SMT by making XAG move identically (scaled /100) to XAU -> zero divergence on any swing
  const xagNoSmt = xau.map((b) =>
    mkBar(b.time, b.open / 100, b.high / 100, b.low / 100, b.close / 100)
  );
  const noSmtRes = calcAlchemistEntries(xau, {
    symbol: 'OANDA:XAUUSD',
    timeframe: '15m',
    swingLength: 2,
    minRR: 2.0,
    requireInducement: true,
    requireAsiaKillzone: true,
    requireQuarterlyTheory: true,
    requireSmt: true,
    refineFromHtf: false,
    smtContext: { twinSymbol: 'XAGUSD', inverse: false, candles: xagNoSmt },
  });
  assert.equal(
    noSmtRes.signals.filter((s) => s.side === 'buy').length,
    0,
    'Breaking SMT divergence must suppress BUY signals in strict mode'
  );

  // HTF -> LTF refinement positive case: 4H bullish Support right near 2663.5
  const h4Start = day0 - 12 * 14400;
  const h4Matching: Candle[] = [
    mkBar(h4Start + 0 * 14400, 2670, 2672, 2667, 2668),
    mkBar(h4Start + 1 * 14400, 2668, 2669, 2665, 2666),
    mkBar(h4Start + 2 * 14400, 2666, 2667, 2661, 2663.5), // S trough body = 2663.5
    mkBar(h4Start + 3 * 14400, 2663.5, 2670, 2663, 2669),
    mkBar(h4Start + 4 * 14400, 2669, 2675, 2668, 2674),
    mkBar(h4Start + 5 * 14400, 2674, 2678, 2672, 2676),
    mkBar(h4Start + 6 * 14400, 2676, 2679, 2674, 2677),
    mkBar(h4Start + 7 * 14400, 2677, 2680, 2673, 2675),
    mkBar(h4Start + 8 * 14400, 2675, 2678, 2671, 2674),
    mkBar(h4Start + 9 * 14400, 2674, 2677, 2670, 2673),
    mkBar(h4Start + 10 * 14400, 2673, 2676, 2669, 2672),
    mkBar(h4Start + 11 * 14400, 2672, 2675, 2668, 2671),
  ];
  const htfMatched = calcAlchemistEntries(xau, {
    symbol: 'OANDA:XAUUSD',
    timeframe: '15m',
    swingLength: 2,
    minRR: 2.0,
    requireInducement: true,
    requireAsiaKillzone: true,
    requireQuarterlyTheory: true,
    requireSmt: true,
    refineFromHtf: true,
    smtContext: { twinSymbol: 'XAGUSD', inverse: false, candles: xag },
    htfContext: { timeframe: '4H', candles: h4Matching },
  });
  const htfBuys = htfMatched.signals.filter((s) => s.side === 'buy');
  assert.ok(htfBuys.length >= 1, 'HTF-refined BUY setup must fire when 4H POI aligns');
  assert.equal(htfBuys[0].htfRefinedFrom, '4H');
  assert.ok(htfBuys[0].badge.includes('4H→15m'));

  // HTF -> LTF refinement negative case: unrelated 4H candles far away (+200 USD)
  const h4Far = h4Matching.map((b) =>
    mkBar(b.time, b.open + 200, b.high + 200, b.low + 200, b.close + 200)
  );
  const htfMissed = calcAlchemistEntries(xau, {
    symbol: 'OANDA:XAUUSD',
    timeframe: '15m',
    swingLength: 2,
    minRR: 2.0,
    requireInducement: true,
    requireAsiaKillzone: true,
    requireQuarterlyTheory: true,
    requireSmt: true,
    refineFromHtf: true,
    smtContext: { twinSymbol: 'XAGUSD', inverse: false, candles: xag },
    htfContext: { timeframe: '4H', candles: h4Far },
  });
  assert.equal(
    htfMissed.signals.filter((s) => s.side === 'buy').length,
    0,
    'Unaligned HTF POI must suppress LTF entry when refineFromHtf is true'
  );
});

test('MSNR Key Levels excludes used and invalidated levels immediately (incl. live bar & pre-confirm taps)', () => {
  const t0 = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  const step = 900;
  // Fresh R at idx 3 (body 108, wick 110), turnEndIdx 4, confirmIdx 5
  const base: Candle[] = [
    mkBar(t0 + 0 * step, 100, 102, 99, 101),
    mkBar(t0 + 1 * step, 101, 104, 100, 103),
    mkBar(t0 + 2 * step, 103, 107, 102, 106),
    mkBar(t0 + 3 * step, 106, 110, 105, 108), // R peak body=108, wick=110
    mkBar(t0 + 4 * step, 108, 109, 103, 104), // turnEndIdx=4
    mkBar(t0 + 5 * step, 104, 105, 101, 102), // confirmIdx=5
    mkBar(t0 + 6 * step, 102, 104, 100, 103),
  ];

  // 1. Fresh untouched R is returned
  const fresh = calcMsnrKeyLevels(base, {
    swingLength: 2,
    showSR: true,
    showFlip: false,
    showOcl: false,
    showQm: false,
    showStrongOb: false,
  });
  assert.ok(fresh.some((l) => l.kind === 'R' && l.price === 108 && !l.used && !l.invalidated));

  // 2. IMMEDIATELY on the bar that taps 108 (even if it is live bar n-1), R is USED and excluded
  const liveTap = [...base, mkBar(t0 + 7 * step, 103, 108.6, 102.5, 104)];
  const onLiveTap = calcMsnrKeyLevels(liveTap, {
    swingLength: 2,
    showSR: true,
    showFlip: false,
    showOcl: false,
    showQm: false,
    showStrongOb: false,
  });
  assert.equal(
    onLiveTap.some((l) => l.kind === 'R' && l.price === 108),
    false,
    'Tapped R must be hidden immediately on the tapping bar (used=true)'
  );

  // 3. Pre-confirm tap between turnEndIdx (4) and confirmIdx (5) also marks R as used immediately
  const preConfirmTap: Candle[] = [
    mkBar(t0 + 0 * step, 100, 102, 99, 101),
    mkBar(t0 + 1 * step, 101, 104, 100, 103),
    mkBar(t0 + 2 * step, 103, 107, 102, 106),
    mkBar(t0 + 3 * step, 106, 110, 105, 108), // R peak body=108, wick=110
    mkBar(t0 + 4 * step, 108, 109, 103, 104), // turnEndIdx=4
    mkBar(t0 + 5 * step, 104, 108.4, 101, 102), // confirmIdx=5 taps 108!
    mkBar(t0 + 6 * step, 102, 104, 100, 103),
  ];
  const afterPreConfirmTap = calcMsnrKeyLevels(preConfirmTap, {
    swingLength: 2,
    showSR: true,
    showFlip: false,
    showOcl: false,
    showQm: false,
    showStrongOb: false,
  });
  assert.equal(
    afterPreConfirmTap.some((l) => l.kind === 'R' && l.price === 108),
    false,
    'R tapped before confirmIdx must be excluded'
  );

  // 4. Wick sweep above invalidationPrice (110) invalidates R immediately
  const sweptBars = [...base, mkBar(t0 + 7 * step, 103, 111.5, 102.5, 104)];
  const afterSweep = calcMsnrKeyLevels(sweptBars, {
    swingLength: 2,
    showSR: true,
    showFlip: false,
    showOcl: false,
    showQm: false,
    showStrongOb: false,
  });
  assert.equal(
    afterSweep.some((l) => l.kind === 'R' && l.price === 108),
    false,
    'Wick-swept (invalidated) R must be excluded under PDF valid-only rules'
  );

  // 5. Tapped OCL_BULL is hidden immediately
  const oclFresh: Candle[] = [
    mkBar(t0 + 0 * step, 100, 101, 99, 100.2),
    mkBar(t0 + 1 * step, 100.2, 101, 99.5, 100.4),
    mkBar(t0 + 2 * step, 100.4, 101, 99.8, 100.5),
    mkBar(t0 + 3 * step, 100.5, 103.5, 100.2, 103.0), // OCL candle 1
    mkBar(t0 + 4 * step, 103.0, 106.5, 102.8, 106.0), // OCL candle 2 -> OCL_BULL at 103.0
    mkBar(t0 + 5 * step, 106.0, 107.0, 105.0, 106.5),
  ];
  assert.ok(
    calcMsnrKeyLevels(oclFresh, { showSR: false, showFlip: false, showOcl: true, showQm: false, showStrongOb: false })
      .some((l) => l.kind === 'OCL_BULL' && l.price === 103.0)
  );
  const oclTapped = [...oclFresh, mkBar(t0 + 6 * step, 106.5, 106.8, 102.7, 105.5)];
  assert.equal(
    calcMsnrKeyLevels(oclTapped, { showSR: false, showFlip: false, showOcl: true, showQm: false, showStrongOb: false })
      .some((l) => l.kind === 'OCL_BULL' && l.price === 103.0),
    false,
    'Tapped OCL_BULL must be excluded immediately'
  );
});

test('Alchemist Entries honors all-session toggles (allowAsia/allowLondon/allowNewYorkAm/allowNewYorkPm)', async () => {
  const { getSessionForUtcHour } = await import('./priceAction');
  assert.equal(getSessionForUtcHour(2), 'ASIA');
  assert.equal(getSessionForUtcHour(9), 'LONDON');
  assert.equal(getSessionForUtcHour(15), 'NY_AM');
  assert.equal(getSessionForUtcHour(21), 'NY_PM');

  // Verify disabling all 4 sessions yields 0 entries
  const day0 = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  const bars: Candle[] = [];
  for (let i = 0; i < 96; i++) {
    const wave = Math.sin(i * 0.4) * 5;
    bars.push(mkBar(day0 + i * 900, 2650 + wave, 2653 + wave, 2647 + wave, 2651 + wave));
  }
  const blocked = calcAlchemistEntries(bars, {
    symbol: 'OANDA:XAUUSD',
    timeframe: '15m',
    allowAsia: false,
    allowLondon: false,
    allowNewYorkAm: false,
    allowNewYorkPm: false,
    requireInducement: false,
    requireSessionSetup: false,
    requireQuarterlyTheory: false,
    requireSmt: false,
    refineFromHtf: false,
  });
  assert.equal(blocked.signals.length, 0, 'Disabling all sessions must block all entries');
});

test('MSNR Key Levels detects exact line-chart A/V peaks even when an adjacent candle has a taller wick', () => {
  const t0 = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  const step = 900;
  const bars: Candle[] = [
    mkBar(t0 + 0 * step, 3600.0, 3602.0, 3599.0, 3601.5),
    mkBar(t0 + 1 * step, 3601.5, 3604.0, 3601.0, 3603.25),
    // Neighbor candle has a massive spike wick (3620.00) but closes LOWER (3606.10) than peak bar!
    mkBar(t0 + 2 * step, 3603.25, 3620.0, 3603.0, 3606.1),
    // True line-chart A-peak closes at exact 3611.47 (wick only 3613.00 < 3620.00)
    mkBar(t0 + 3 * step, 3606.1, 3613.0, 3605.5, 3611.47),
    mkBar(t0 + 4 * step, 3611.47, 3612.0, 3604.0, 3605.0),
    mkBar(t0 + 5 * step, 3605.0, 3606.0, 3601.0, 3602.0),
    mkBar(t0 + 6 * step, 3602.0, 3603.5, 3600.5, 3601.8),
  ];

  const levels = calcMsnrKeyLevels(bars, {
    swingLength: 2,
    showSR: true,
    showFlip: false,
    showGap: false,
    showOcl: false,
    showQm: false,
    showStrongOb: false,
  });

  const res = levels.find((l) => l.kind === 'R');
  assert.ok(res, 'Body/close A-peak must be detected even when neighbor bar had a taller wick');
  assert.equal(res!.price, 3611.47, 'A-level price must match exact candle close to 0.00 cent');
});

test('MSNR Key Levels detects GAP_BULL / GAP_BEAR at exact previous close and flips broken GAP to SBR/RBS', () => {
  const t0 = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  const step = 3600;
  const bars: Candle[] = [
    mkBar(t0 + 0 * step, 3598.0, 3600.0, 3597.0, 3599.2),
    mkBar(t0 + 1 * step, 3599.2, 3601.0, 3598.5, 3600.25), // prev close = exact 3600.25
    // Weekend/session gap UP: opens at 3612.80, stays above 3600.25
    mkBar(t0 + 2 * step, 3612.8, 3618.0, 3611.5, 3616.4),
    mkBar(t0 + 3 * step, 3616.4, 3620.0, 3614.0, 3618.9),
    mkBar(t0 + 4 * step, 3618.9, 3621.0, 3616.0, 3619.5),
    mkBar(t0 + 5 * step, 3619.5, 3622.0, 3617.0, 3620.1),
  ];

  const freshGap = calcMsnrKeyLevels(bars, {
    showSR: false,
    showFlip: true,
    showGap: true,
    showOcl: false,
    showQm: false,
    showStrongOb: false,
  });
  const gapBull = freshGap.find((l) => l.kind === 'GAP_BULL');
  assert.ok(gapBull, 'Should detect fresh GAP_BULL');
  assert.equal(gapBull!.price, 3600.25, 'GAP_BULL line must sit at exact previous candle close');
  assert.equal(gapBull!.zoneTop, 3612.8);
  assert.equal(gapBull!.zoneBottom, 3600.25);

  // Now close cleanly below 3600.25 -> GAP_BULL flips to fresh SBR at exact 3600.25!
  const brokenBars = [
    ...bars,
    mkBar(t0 + 6 * step, 3620.1, 3620.5, 3594.0, 3596.0),
    mkBar(t0 + 7 * step, 3596.0, 3598.5, 3593.0, 3595.2),
  ];
  const flipped = calcMsnrKeyLevels(brokenBars, {
    showSR: false,
    showFlip: true,
    showGap: true,
    showOcl: false,
    showQm: false,
    showStrongOb: false,
  });
  assert.equal(flipped.some((l) => l.kind === 'GAP_BULL'), false, 'Broken GAP_BULL must be invalidated');
  const sbr = flipped.find((l) => l.kind === 'SBR' && l.price === 3600.25);
  assert.ok(sbr, 'Broken GAP_BULL must flip to fresh SBR at exact 3600.25');
});

test('MSNR Key Levels flags MISS on near-miss untouched levels and supports showUnfresh for wick-touched levels', () => {
  const t0 = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  const step = 900;
  // R at exact 108.00 (wick 110.00), avg range ~4 -> nearTol ~ 0.88, reboundTol ~ 1.40
  const base: Candle[] = [
    mkBar(t0 + 0 * step, 100, 102, 99, 101),
    mkBar(t0 + 1 * step, 101, 104, 100, 103),
    mkBar(t0 + 2 * step, 103, 107, 102, 106),
    mkBar(t0 + 3 * step, 106, 110, 105, 108), // R peak at exact 108
    mkBar(t0 + 4 * step, 108, 109, 103, 104),
    mkBar(t0 + 5 * step, 104, 105, 101, 102),
    // Approaches to 107.60 (0.40 shy of 108 -> MISS!) and reverses down to close 102.50
    mkBar(t0 + 6 * step, 102, 107.6, 101.8, 102.5),
  ];

  const missLevels = calcMsnrKeyLevels(base, {
    swingLength: 2,
    showSR: true,
    showFlip: false,
    showGap: false,
    showOcl: false,
    showQm: false,
    showStrongOb: false,
  });
  const rMiss = missLevels.find((l) => l.kind === 'R' && l.price === 108);
  assert.ok(rMiss, 'Near-miss level must remain fresh and visible');
  assert.equal(rMiss!.used, false);
  assert.equal(rMiss!.isMiss, true, 'Near-miss without touch must set isMiss=true');

  // Now wick touches 108.40 and closes back at 105.00 (unfresh, NOT broken!)
  const tappedBars = [...base, mkBar(t0 + 7 * step, 102.5, 108.4, 102.0, 105.0)];
  const freshOnly = calcMsnrKeyLevels(tappedBars, {
    swingLength: 2,
    showSR: true,
    showFlip: false,
    showGap: false,
    showOcl: false,
    showQm: false,
    showStrongOb: false,
    showUnfresh: false,
  });
  assert.equal(freshOnly.some((l) => l.kind === 'R' && l.price === 108), false);

  const withUnfresh = calcMsnrKeyLevels(tappedBars, {
    swingLength: 2,
    showSR: true,
    showFlip: false,
    showGap: false,
    showOcl: false,
    showQm: false,
    showStrongOb: false,
    showUnfresh: true,
  });
  const rUnfresh = withUnfresh.find((l) => l.kind === 'R' && l.price === 108);
  assert.ok(rUnfresh, 'showUnfresh=true must return wick-touched unbroken level');
  assert.equal(rUnfresh!.used, true);
  assert.equal(rUnfresh!.invalidated, false);
  assert.equal(rUnfresh!.isMiss, false, 'Once touched, isMiss clears to false');
});

test('Multi-Timeframe MSNR guarantees 0.00-cent cross-chart parity (4H chart === 15m projected 4H) in Live and Replay', async () => {
  const { calcMultiTimeframeMsnr, syncHtfCandlesWithLtf } = await import('./priceAction');
  const { aggregateCandlesByTimeframe } = await import('../data/replayHelpers');

  // Build 480 realistic 15m bars (5 full days = 30 x 4H bars) on SAXO:XAUUSD
  const startSec = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  const ltf15m: Candle[] = [];
  let px = 3600.0;
  for (let i = 0; i < 480; i++) {
    const wave = Math.sin(i * 0.065) * 28 + Math.cos(i * 0.023) * 18;
    const target = Number((3600 + wave).toFixed(2));
    const open = px;
    const close = target;
    const high = Number((Math.max(open, close) + 2.4 + (i % 5) * 0.35).toFixed(2));
    const low = Number((Math.min(open, close) - 2.1 - (i % 4) * 0.3).toFixed(2));
    ltf15m.push(mkBar(startSec + i * 900, open, high, low, close));
    px = close;
  }

  // Canonical 4H chart built from the exact same market history
  const full4H = aggregateCandlesByTimeframe(ltf15m, '4H', 'SAXO:XAUUSD');

  const opts = {
    swingLength: 3,
    maxLevels: 12,
    showSR: true,
    showFlip: true,
    showGap: true,
    showOcl: true,
    showQm: true,
    showStrongOb: true,
    onlyValid: true,
    showUnfresh: false,
  };

  // 1. LIVE PARITY: direct 4H chart levels vs 4H levels projected onto 15m chart
  const direct4HLevels = calcMsnrKeyLevels(full4H, { ...opts, maxLevels: 8 });
  const projectedLive = calcMultiTimeframeMsnr({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: ltf15m,
    htfCandlesByTf: { '4H': full4H },
    higherTimeframes: ['4H'],
    includeActiveTf: true,
    options: opts,
    htfMaxLevelsPerTf: 8,
  });
  const proj4HLive = projectedLive.levels.filter((l) => l.timeframe === '4H');
  assert.ok(direct4HLevels.length > 0, 'Should produce 4H MSNR levels');
  assert.equal(proj4HLive.length, direct4HLevels.length, 'Projected 4H count must match 4H chart');
  for (let i = 0; i < direct4HLevels.length; i++) {
    assert.equal(
      proj4HLive[i].price,
      direct4HLevels[i].price,
      `0.00-cent violation on live 4H level #${i}: ${proj4HLive[i].price} !== ${direct4HLevels[i].price}`
    );
    assert.equal(proj4HLive[i].kind, direct4HLevels[i].kind);
    assert.equal(proj4HLive[i].used, direct4HLevels[i].used);
    assert.equal(proj4HLive[i].isMiss, direct4HLevels[i].isMiss);
  }

  // 2. MID-BAR BAR REPLAY PARITY (ZERO LOOKAHEAD): cut at bar 347 (mid-way inside a 4H bucket!)
  const replay15m = ltf15m.slice(0, 347);
  const directReplay4H = aggregateCandlesByTimeframe(replay15m, '4H', 'SAXO:XAUUSD');
  // Even if raw cached 4H array accidentally contained future bars, syncHtfCandlesWithLtf MUST strip them & stitch exact forming bar!
  const syncedReplay4H = syncHtfCandlesWithLtf(full4H, replay15m, '4H', 'SAXO:XAUUSD');
  assert.equal(syncedReplay4H.length, directReplay4H.length, 'Synced Replay 4H length must match direct Replay 4H');
  const lastDirect = directReplay4H[directReplay4H.length - 1];
  const lastSynced = syncedReplay4H[syncedReplay4H.length - 1];
  assert.equal(lastSynced.time, lastDirect.time);
  assert.equal(lastSynced.open, lastDirect.open, 'Forming 4H open must match to exact cent');
  assert.equal(lastSynced.high, lastDirect.high, 'Forming 4H high must match to exact cent (zero lookahead)');
  assert.equal(lastSynced.low, lastDirect.low, 'Forming 4H low must match to exact cent (zero lookahead)');
  assert.equal(lastSynced.close, lastDirect.close, 'Forming 4H close must match to exact cent');

  const directReplay4HLevels = calcMsnrKeyLevels(directReplay4H, { ...opts, maxLevels: 8 });
  const projectedReplay = calcMultiTimeframeMsnr({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: replay15m,
    htfCandlesByTf: { '4H': full4H },
    higherTimeframes: ['4H'],
    includeActiveTf: true,
    options: opts,
    htfMaxLevelsPerTf: 8,
  });
  const proj4HReplay = projectedReplay.levels.filter((l) => l.timeframe === '4H');
  assert.equal(proj4HReplay.length, directReplay4HLevels.length);
  for (let i = 0; i < directReplay4HLevels.length; i++) {
    assert.equal(
      proj4HReplay[i].price,
      directReplay4HLevels[i].price,
      `0.00-cent violation on Replay 4H level #${i}`
    );
    assert.equal(proj4HReplay[i].kind, directReplay4HLevels[i].kind);
  }

  // 3. Storyline rows generated cleanly for both 4H and 15m
  assert.equal(projectedLive.storyline.length, 2);
  assert.equal(projectedLive.storyline[0].timeframe, '4H');
  assert.equal(projectedLive.storyline[1].timeframe, '15m');
});

test('Top-Down Focus mode matches exact 4H POI on both 4H & 15m charts (0.00-cent) and tags LTF refinements', async () => {
  const { calcMultiTimeframeMsnr } = await import('./priceAction');
  const { aggregateCandlesByTimeframe } = await import('../data/replayHelpers');

  const startSec = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  const ltf15m: Candle[] = [];
  let px = 3600.0;
  for (let i = 0; i < 480; i++) {
    const wave = Math.sin(i * 0.065) * 28 + Math.cos(i * 0.023) * 18;
    const target = Number((3600 + wave).toFixed(2));
    const open = px;
    const close = target;
    const high = Number((Math.max(open, close) + 2.4 + (i % 5) * 0.35).toFixed(2));
    const low = Number((Math.min(open, close) - 2.1 - (i % 4) * 0.3).toFixed(2));
    ltf15m.push(mkBar(startSec + i * 900, open, high, low, close));
    px = close;
  }

  const full4H = aggregateCandlesByTimeframe(ltf15m, '4H', 'SAXO:XAUUSD');
  const opts = {
    swingLength: 3,
    maxLevels: 12,
    showSR: true,
    showFlip: true,
    showGap: true,
    showOcl: true,
    showQm: true,
    showStrongOb: true,
    onlyValid: true,
    showUnfresh: false,
  };

  // Direct 4H chart in Top-Down Focus mode
  const direct4HTopDown = calcMultiTimeframeMsnr({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '4H',
    activeCandles: full4H,
    htfCandlesByTf: {},
    higherTimeframes: [],
    includeActiveTf: true,
    options: opts,
    focusMode: 'topdown',
    detectTurtleSoup: true,
  });

  // 15m chart projecting 4H in Top-Down Focus mode
  const ltf15mTopDown = calcMultiTimeframeMsnr({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: ltf15m,
    htfCandlesByTf: { '4H': full4H },
    higherTimeframes: ['4H'],
    includeActiveTf: true,
    options: opts,
    focusMode: 'topdown',
    detectTurtleSoup: true,
  });

  const direct4HPois = direct4HTopDown.levels.filter((l) => l.timeframe === '4H' && l.isHtfPoi);
  const projected4HPois = ltf15mTopDown.levels.filter((l) => l.timeframe === '4H' && l.isHtfPoi);

  assert.ok(direct4HPois.length >= 1 && direct4HPois.length <= 2, '4H Top-Down marks latest Bear/Bull POIs');
  assert.equal(projected4HPois.length, direct4HPois.length, '15m must project the exact same 4H POIs');

  for (let i = 0; i < direct4HPois.length; i++) {
    assert.equal(projected4HPois[i].id, direct4HPois[i].id);
    assert.equal(projected4HPois[i].price, direct4HPois[i].price, '0.00-cent POI line parity');
    assert.equal(
      projected4HPois[i].invalidationPrice,
      direct4HPois[i].invalidationPrice,
      '0.00-cent POI wick boundary parity'
    );
    assert.equal(projected4HPois[i].poiZoneTop, direct4HPois[i].poiZoneTop);
    assert.equal(projected4HPois[i].poiZoneBottom, direct4HPois[i].poiZoneBottom);
  }

  // Verify Top-Down reduces clutter on 15m compared to Full Map
  const ltf15mAll = calcMultiTimeframeMsnr({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: ltf15m,
    htfCandlesByTf: { '4H': full4H },
    higherTimeframes: ['4H'],
    includeActiveTf: true,
    options: opts,
    focusMode: 'all',
  });
  assert.ok(
    ltf15mTopDown.levels.length <= ltf15mAll.levels.length,
    'Top-Down Focus should be cleaner/more focused than Full Map'
  );
});

test('Active-Tap HTF POI preservation + causal Bearish & Bullish Turtle Soup (TS -> TS ✓) with zero lookahead & breakout rejection', async () => {
  const { calcMultiTimeframeMsnr } = await import('./priceAction');
  const { aggregateCandlesByTimeframe, getUtcBucketStart } = await import('../data/replayHelpers');

  // Build clean 15m candles (16 bars per exact NY-rollover 4H bucket) that create an unmistakable 4H A-level
  // Resistance (R) at 3670.00 (wick high 3678.00) and a 4H V-level Support (S) at 3610.00 (wick low 3602.00)
  const startSec = getUtcBucketStart(Date.UTC(2026, 0, 5, 0, 0, 0) / 1000, '4H', 'SAXO:XAUUSD');
  const bars: Candle[] = [];
  let t = startSec;

  const push4H = (
    open: number,
    high: number,
    low: number,
    close: number,
    wickBarIdx = 8
  ) => {
    for (let k = 0; k < 16; k++) {
      const frac0 = k / 16;
      const frac1 = (k + 1) / 16;
      const bOpen = Number((open + (close - open) * frac0).toFixed(2));
      const bClose = k === 15 ? close : Number((open + (close - open) * frac1).toFixed(2));
      const bHigh = k === wickBarIdx ? high : Number((Math.max(bOpen, bClose) + 0.8).toFixed(2));
      const bLow = k === wickBarIdx ? low : Number((Math.min(bOpen, bClose) - 0.8).toFixed(2));
      bars.push(mkBar(t, bOpen, Math.max(bOpen, bClose, bHigh), Math.min(bOpen, bClose, bLow), bClose));
      t += 900;
    }
  };

  // 14 x 4H bars establishing a clean A-peak at bar 4 (close 3670.00, wick high 3678.00)
  // and a clean V-valley at bar 9 (close 3610.00, wick low 3602.00)
  push4H(3630, 3642, 3628, 3640); // 0
  push4H(3640, 3652, 3638, 3650); // 1
  push4H(3650, 3662, 3648, 3660); // 2
  push4H(3660, 3668, 3658, 3666); // 3
  push4H(3666, 3678, 3664, 3670); // 4 -> exact 4H A-peak R at 3670.00 (inv 3678.00)
  push4H(3670, 3674, 3652, 3654); // 5
  push4H(3654, 3656, 3636, 3638); // 6
  push4H(3638, 3640, 3620, 3622); // 7
  push4H(3622, 3624, 3612, 3614); // 8
  push4H(3614, 3616, 3602, 3610); // 9 -> exact 4H V-valley S at 3610.00 (inv 3602.00)
  push4H(3610, 3626, 3608, 3624); // 10
  push4H(3624, 3640, 3622, 3638); // 11
  push4H(3638, 3654, 3636, 3652); // 12
  push4H(3652, 3666, 3650, 3664); // 13 (approaching 3670.00 from below!)

  const opts = {
    swingLength: 3,
    maxLevels: 12,
    showSR: true,
    showFlip: false,
    showGap: false,
    showOcl: false,
    showQm: false,
    showStrongOb: false,
    onlyValid: true,
    showUnfresh: false,
  };

  // --- REPLAY STEP 1: Right before the Turtle Soup sweep ---
  const beforeSweepBars = bars.slice();
  const htfBefore = aggregateCandlesByTimeframe(beforeSweepBars, '4H', 'SAXO:XAUUSD');
  const resBefore = calcMultiTimeframeMsnr({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: beforeSweepBars,
    htfCandlesByTf: { '4H': htfBefore },
    higherTimeframes: ['4H'],
    includeActiveTf: true,
    options: opts,
    focusMode: 'topdown',
    detectTurtleSoup: true,
  });

  const bearPoiBefore = resBefore.levels.find((l) => l.timeframe === '4H' && l.side === 'bear' && l.isHtfPoi);
  assert.ok(bearPoiBefore, '4H A-level Resistance POI should exist before sweep');
  assert.equal(bearPoiBefore!.price, 3670.0, 'Exact 4H A-level close = 3670.00');
  assert.equal(bearPoiBefore!.invalidationPrice, 3678.0, 'Exact 4H A-level wick = 3678.00');
  assert.equal(bearPoiBefore!.activeTap, false);
  assert.equal(
    resBefore.turtleSoups.filter((e) => e.side === 'bear' && e.isHtfPoiSweep).length,
    0,
    'Zero bearish HTF POI Turtle Soup before sweep occurs'
  );

  // --- REPLAY STEP 2: 15m sweeps above 3670.00 to 3675.40 (inside 3670-3678 POI) & reclaims 3668.20 ---
  const withSweepBars = [
    ...beforeSweepBars,
    mkBar(t, 3664.0, 3669.2, 3663.5, 3668.8), // approach
    mkBar(t + 900, 3668.8, 3675.4, 3667.5, 3668.2), // Bearish 1-bar Turtle Soup!
  ];
  const htfAtSweep = aggregateCandlesByTimeframe(withSweepBars, '4H', 'SAXO:XAUUSD');
  const resAtSweep = calcMultiTimeframeMsnr({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: withSweepBars,
    htfCandlesByTf: { '4H': htfAtSweep },
    higherTimeframes: ['4H'],
    includeActiveTf: true,
    options: opts,
    focusMode: 'topdown',
    detectTurtleSoup: true,
  });

  const bearPoiAtSweep = resAtSweep.levels.find((l) => l.timeframe === '4H' && l.side === 'bear' && l.isHtfPoi);
  assert.ok(bearPoiAtSweep, 'Active-Tap 4H POI stays visible when explicit Turtle Soup mode is enabled');
  assert.equal(bearPoiAtSweep!.price, 3670.0);
  assert.equal(bearPoiAtSweep!.activeTap, true, '4H POI should be flagged activeTap === true');

  // In standard unused-only MSNR mode (detectTurtleSoup: false), the tapped/used 3670.0 level MUST vanish immediately!
  const resUnusedOnlyAtSweep = calcMultiTimeframeMsnr({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: withSweepBars,
    htfCandlesByTf: { '4H': htfAtSweep },
    higherTimeframes: ['4H'],
    includeActiveTf: true,
    options: opts,
    focusMode: 'topdown',
    detectTurtleSoup: false,
  });
  assert.ok(
    resUnusedOnlyAtSweep.levels.every((l) => !l.used && !l.invalidated),
    'Standard MSNR Key Levels must strictly emit unused levels only'
  );
  assert.equal(
    resUnusedOnlyAtSweep.levels.some((l) => l.timeframe === '4H' && l.price === 3670.0),
    false,
    'Tapped/used 4H level 3670.0 must immediately disappear in unused-only MSNR mode'
  );

  const bearTsAtSweep = resAtSweep.turtleSoups.find((e) => e.side === 'bear' && e.isHtfPoiSweep);
  assert.ok(bearTsAtSweep, 'Bearish HTF POI Turtle Soup should trigger on reclaim close');
  assert.equal(bearTsAtSweep!.reclaimedLevel, 3670.0, 'Exact f64 reclaimed HTF level');
  assert.equal(bearTsAtSweep!.sweepExtreme, 3675.4, 'Exact f64 sweep wick high (SL anchor)');
  assert.equal(bearTsAtSweep!.sourceTf, '4H');
  assert.equal(bearTsAtSweep!.mssConfirmed, false, 'Zero-lookahead: MSS must be false before break bar exists');

  // --- REPLAY STEP 3: Next 15m bar closes below sweep bar low (3667.5) -> causal TS ✓ MSS confirmation! ---
  const withMssBars = [
    ...withSweepBars,
    mkBar(t + 1800, 3668.2, 3668.5, 3660.0, 3661.4), // Displacement close below 3667.5 -> MSS!
  ];
  const htfAtMss = aggregateCandlesByTimeframe(withMssBars, '4H', 'SAXO:XAUUSD');
  const resAtMss = calcMultiTimeframeMsnr({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: withMssBars,
    htfCandlesByTf: { '4H': htfAtMss },
    higherTimeframes: ['4H'],
    includeActiveTf: true,
    options: opts,
    focusMode: 'topdown',
    detectTurtleSoup: true,
    turtleSoupRequireMss: true,
  });

  const bearTsConfirmed = resAtMss.turtleSoups.find((e) => e.side === 'bear' && e.isHtfPoiSweep);
  assert.ok(bearTsConfirmed, 'Bearish HTF POI Turtle Soup should pass requireMss after MSS bar');
  assert.equal(bearTsConfirmed!.mssConfirmed, true, 'Causal MSS upgrade to TS ✓');
  assert.equal(bearTsConfirmed!.mssIdx, withMssBars.length - 1);

  // --- REPLAY STEP 4: Real breakout (body closes strictly above 3678.00) -> NO false Bearish TS! ---
  const breakoutBars = [
    ...beforeSweepBars,
    mkBar(t, 3664.0, 3684.5, 3663.5, 3682.0), // Clean breakout close above invalidation 3678!
    mkBar(t + 900, 3682.0, 3688.0, 3680.0, 3686.5),
  ];
  const htfBreakout = aggregateCandlesByTimeframe(breakoutBars, '4H', 'SAXO:XAUUSD');
  const resBreakout = calcMultiTimeframeMsnr({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: breakoutBars,
    htfCandlesByTf: { '4H': htfBreakout },
    higherTimeframes: ['4H'],
    includeActiveTf: true,
    options: opts,
    focusMode: 'topdown',
    detectTurtleSoup: true,
  });
  assert.equal(
    resBreakout.turtleSoups.filter((e) => e.side === 'bear' && e.isHtfPoiSweep && e.reclaimedLevel === 3670.0).length,
    0,
    'Clean breakout above HTF POI must NOT emit a false Bearish Turtle Soup'
  );

  // --- BULLISH 2-BAR TURTLE SOUP AT 4H V-LEVEL SUPPORT (3610.00 / wick 3602.00) ---
  const bullApproachBars = [
    ...beforeSweepBars,
    mkBar(t, 3664.0, 3665.0, 3630.0, 3632.0),
    mkBar(t + 900, 3632.0, 3633.0, 3611.0, 3612.5), // approaching 3610.00 from above
    mkBar(t + 1800, 3612.5, 3613.0, 3605.2, 3608.8), // Bar 1: sweeps below 3610.00 inside [3602, 3610]
    mkBar(t + 2700, 3608.8, 3615.8, 3607.5, 3614.6), // Bar 2: reclaims strictly above 3610.00!
    mkBar(t + 3600, 3614.6, 3622.0, 3614.0, 3620.5), // Bar 3: closes above 3615.8 -> MSS ✓!
  ];
  const htfBull = aggregateCandlesByTimeframe(bullApproachBars, '4H', 'SAXO:XAUUSD');
  const resBull = calcMultiTimeframeMsnr({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: bullApproachBars,
    htfCandlesByTf: { '4H': htfBull },
    higherTimeframes: ['4H'],
    includeActiveTf: true,
    options: opts,
    focusMode: 'topdown',
    detectTurtleSoup: true,
  });

  const bullTs = resBull.turtleSoups.find((e) => e.side === 'bull' && e.isHtfPoiSweep);
  assert.ok(bullTs, '2-bar Bullish HTF POI Turtle Soup should trigger at 4H V-level');
  assert.equal(bullTs!.reclaimedLevel, 3610.0, 'Exact f64 reclaimed 4H V-level');
  assert.equal(bullTs!.sweepExtreme, 3605.2, 'Exact f64 sweep wick low (SL anchor)');
  assert.equal(bullTs!.mssConfirmed, true, 'Bullish Turtle Soup MSS confirmed');
});

test('Top-Down Focus respects HTF hierarchy (4H 1-swing -> 1H 1-2 swings + 4H -> 15m/5m strict HTF refine with 0 mid-range noise)', async () => {
  const {
    calcMultiTimeframeMsnr,
    getAutoMsnrHigherTimeframes,
    getOptimalMsnrSwingLength,
  } = await import('./priceAction');
  const { aggregateCandlesByTimeframe, getUtcBucketStart } = await import('../data/replayHelpers');

  // Verify calibrated swing lengths & clean auto MTF map
  assert.equal(getOptimalMsnrSwingLength('1D', 'auto'), 2);
  assert.equal(getOptimalMsnrSwingLength('4H', 'auto'), 3);
  assert.equal(getOptimalMsnrSwingLength('1H', 'auto'), 3);
  assert.equal(getOptimalMsnrSwingLength('15m', 'auto'), 3);
  assert.equal(getOptimalMsnrSwingLength('5m', 'auto'), 5);
  assert.equal(getOptimalMsnrSwingLength('4H', 'tight'), 2);
  assert.equal(getOptimalMsnrSwingLength('4H', 'major'), 4);

  assert.deepEqual(getAutoMsnrHigherTimeframes('1D'), []);
  assert.deepEqual(getAutoMsnrHigherTimeframes('4H'), []);
  assert.deepEqual(getAutoMsnrHigherTimeframes('1H'), ['4H']);
  assert.deepEqual(getAutoMsnrHigherTimeframes('15m'), ['1H', '4H']);
  assert.deepEqual(getAutoMsnrHigherTimeframes('5m'), ['15m', '1H', '4H']);

  // Build 1440 x 5m bars (5 full days = 480 x 15m bars = 120 x 1H bars = 30 x 4H bars)
  const startSec = getUtcBucketStart(Date.UTC(2026, 0, 5, 0, 0, 0) / 1000, '4H', 'SAXO:XAUUSD');
  const bars5m: Candle[] = [];
  let px = 3600.0;
  for (let i = 0; i < 1440; i++) {
    const wave = Math.sin(i * 0.022) * 26 + Math.cos(i * 0.008) * 16;
    const target = Number((3600 + wave).toFixed(2));
    const open = px;
    const close = target;
    const high = Number((Math.max(open, close) + 1.5 + (i % 4) * 0.25).toFixed(2));
    const low = Number((Math.min(open, close) - 1.4 - (i % 3) * 0.2).toFixed(2));
    bars5m.push(mkBar(startSec + i * 300, open, high, low, close));
    px = close;
  }

  const bars15m = aggregateCandlesByTimeframe(bars5m, '15m', 'SAXO:XAUUSD');
  const bars1H = aggregateCandlesByTimeframe(bars5m, '1H', 'SAXO:XAUUSD');
  const bars4H = aggregateCandlesByTimeframe(bars5m, '4H', 'SAXO:XAUUSD');

  const opts = {
    maxLevels: 12,
    showSR: true,
    showFlip: true,
    showGap: true,
    showOcl: true,
    showQm: true,
    showStrongOb: false,
    onlyValid: true,
    showUnfresh: false,
  };

  // 1. On 4H: pure 4H key levels, 1 major swing per side (<= 2 total), zero REF clutter
  const res4H = calcMultiTimeframeMsnr({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '4H',
    activeCandles: bars4H,
    htfCandlesByTf: {},
    higherTimeframes: getAutoMsnrHigherTimeframes('4H'),
    includeActiveTf: true,
    options: opts,
    focusMode: 'topdown',
    sensitivityPreset: 'auto',
    detectTurtleSoup: false,
  });
  assert.ok(res4H.levels.length >= 1 && res4H.levels.length <= 2, '4H marks 1 clean swing (<= 2 levels)');
  assert.equal(res4H.levels.filter((l) => l.isRefined).length, 0, '4H has zero REF clutter');
  assert.ok(res4H.levels.every((l) => l.timeframe === '4H' && l.isHtfPoi));

  // 2. On 1H: projects exact 4H key levels (0.00c parity) + marks 1-2 swings of 1H key levels
  const res1H = calcMultiTimeframeMsnr({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '1H',
    activeCandles: bars1H,
    htfCandlesByTf: { '4H': bars4H },
    higherTimeframes: getAutoMsnrHigherTimeframes('1H'),
    includeActiveTf: true,
    options: opts,
    focusMode: 'topdown',
    sensitivityPreset: 'auto',
    detectTurtleSoup: false,
  });
  const proj4HOn1H = res1H.levels.filter((l) => l.timeframe === '4H');
  assert.equal(proj4HOn1H.length, res4H.levels.length, '1H projects exact 4H key levels');
  for (let i = 0; i < res4H.levels.length; i++) {
    assert.equal(proj4HOn1H[i].price, res4H.levels[i].price, '0.00-cent 4H parity on 1H');
  }
  const own1HBear = res1H.levels.filter((l) => l.timeframe === '1H' && l.side === 'bear');
  const own1HBull = res1H.levels.filter((l) => l.timeframe === '1H' && l.side === 'bull');
  assert.ok(own1HBear.length <= 2 && own1HBull.length <= 2, '1H caps at 1-2 swings per side');

  // 3. On 15m (with 1H + 4H): any 15m level MUST be a genuine refinement near HTF (zero mid-range noise!)
  const res15m = calcMultiTimeframeMsnr({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: bars15m,
    htfCandlesByTf: { '1H': bars1H, '4H': bars4H },
    higherTimeframes: getAutoMsnrHigherTimeframes('15m'),
    includeActiveTf: true,
    options: opts,
    focusMode: 'topdown',
    sensitivityPreset: 'auto',
    detectTurtleSoup: false,
  });
  const lv15On15 = res15m.levels.filter((l) => l.timeframe === '15m');
  assert.ok(
    lv15On15.every((l) => l.isRefined === true && Boolean(l.refinedForTf)),
    'Every 15m level on 15m Top-Down must strictly refine an HTF key level (zero mid-range fallback noise)'
  );

  // 4. On 5m (with 15m + 1H + 4H): exact 0.00c parity for 4H & 15m refinements and ZERO 5m levels!
  const res5m = calcMultiTimeframeMsnr({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '5m',
    activeCandles: bars5m,
    htfCandlesByTf: { '15m': bars15m, '1H': bars1H, '4H': bars4H },
    higherTimeframes: getAutoMsnrHigherTimeframes('5m'),
    includeActiveTf: true,
    options: opts,
    focusMode: 'topdown',
    sensitivityPreset: 'auto',
    detectTurtleSoup: false,
  });

  assert.equal(
    res5m.levels.filter((l) => l.timeframe === '5m').length,
    0,
    'Sub-15m chart (5m) must emit ZERO 5m MSNR levels when HTF/15m context is active'
  );

  const lv15On5 = res5m.levels.filter((l) => l.timeframe === '15m');
  assert.equal(lv15On5.length, lv15On15.length, '5m must project exact same 15m refinement set as 15m chart');
  for (let i = 0; i < lv15On15.length; i++) {
    assert.equal(lv15On5[i].id, lv15On15[i].id);
    assert.equal(lv15On5[i].price, lv15On15[i].price, '0.00-cent 15m refinement parity on 5m');
  }

  // 5. Every marked MSNR key level across ALL timeframes MUST be strictly unused (!used && !invalidated)
  for (const [label, res] of [
    ['4H', res4H],
    ['1H', res1H],
    ['15m', res15m],
    ['5m', res5m],
  ] as const) {
    assert.ok(
      res.levels.every((l) => !l.used && !l.invalidated),
      `${label} Top-Down MSNR must strictly emit unused levels only`
    );
  }
});



