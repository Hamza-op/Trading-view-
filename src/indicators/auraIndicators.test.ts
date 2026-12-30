import test from 'node:test';
import assert from 'node:assert/strict';
import type { Candle } from '../data/types';
import {
  calcAuraEntryConfirmations,
  calcAuraMultiTimeframeMsnr,
  calcAuraSingleTfKeyLevels,
  calcKillzonesAndPivots,
  calcMultiTimeframeFvg,
  calcSingleTfFvgZones,
  calcSmtDivergences,
  calcAuraLiquidityAndCrt,
  getAuraSkipOneStructuralTf,
  selectAuraWaveLevels,
} from './priceAction';
import { calcAuraSmcRefinements, calcInducementStructure } from './inducement';
import {
  AURA_MSNR_STRATEGY_ID,
  BUILT_IN_STRATEGIES,
  optimizeStrategyParams,
  runAutomatedStrategy,
} from '../backtest/strategyRunner';
import { getDefaultFriction } from '../backtest/broker';

function bar(time: number, open: number, high: number, low: number, close: number): Candle {
  return { time, open, high, low, close, volume: 100 };
}

test('Aura MSNR enforces mandatory Turtle Soup on A/V, same-color OCL (+OB/FVG), 0.5 CE, and strictly unused levels', () => {
  const t0 = 1_700_000_000;
  // Build sequence with:
  // 1) A-level WITHOUT Turtle Soup wick sweep -> MUST be rejected when enforceTurtleSoupAV=true
  // 2) A-level WITH 2-candle Turtle Soup wick sweep -> MUST be accepted at exact close
  // 3) Same-color bearish OCL backed by FVG -> MUST be detected with hasFvg=true
  const candles: Candle[] = [
    bar(t0 + 0 * 900, 100, 102, 99, 101.5),
    bar(t0 + 1 * 900, 101.5, 104, 101, 103.5),
    bar(t0 + 2 * 900, 103.5, 106, 103, 105.5), // Peak WITHOUT TS (next bar high 105.8 < 106)
    bar(t0 + 3 * 900, 105.5, 105.8, 102.5, 103.0),
    bar(t0 + 4 * 900, 103.0, 103.5, 101.5, 102.0),
    bar(t0 + 5 * 900, 102.0, 105.0, 101.8, 104.8),
    bar(t0 + 6 * 900, 104.8, 108.0, 104.5, 107.6), // Peak bar (close = 107.6, high = 108.0)
    bar(t0 + 7 * 900, 107.6, 109.2, 105.0, 105.4), // Turtle Soup wick sweep above 108.0 & close back below!
    bar(t0 + 8 * 900, 105.4, 105.5, 101.5, 102.0), // 2nd consecutive red bar -> Bearish OCL at 105.4
    bar(t0 + 9 * 900, 102.0, 102.4, 99.0, 99.5),   // Leaves Bearish FVG below bar 7 low (105.0 > 102.4)!
    bar(t0 + 10 * 900, 99.5, 100.5, 98.0, 98.5),
    bar(t0 + 11 * 900, 98.5, 99.2, 97.5, 98.0),
  ];

  const strictLevels = calcAuraSingleTfKeyLevels(candles, '1H', {
    swingLength: 2,
    enforceTurtleSoupAV: true,
    enforceLiquidityInvalidation: false,
    showAV: true,
    showOcl: true,
    showFlip: false,
    showQml: false,
    showCe05: false,
  });

  // Strictly unused invariant
  assert.ok(strictLevels.every((l) => !l.used && !l.invalidated));

  // Peak at 105.5 (no TS) must NOT appear as an A level; peak at 107.6 (with TS) MUST appear
  assert.equal(strictLevels.some((l) => l.kind === 'A' && l.price === 105.5), false);
  const tsA = strictLevels.find((l) => l.kind === 'A' && l.price === 107.6);
  assert.ok(tsA, 'Valid A level with 2-candle Turtle Soup must be marked at exact close 107.6');
  assert.equal(tsA.hasTurtleSoup, true);

  // Same-color OCL at 105.4 backed by FVG
  const oclFvg = strictLevels.find((l) => l.kind === 'OCL_BEAR' && l.price === 105.4);
  assert.ok(oclFvg, 'Same-color bearish OCL at 105.4 must be detected');
  assert.equal(oclFvg.hasFvg, true, 'OCL adjacent to FVG must be flagged hasFvg=true');

  // Tap 105.4 on next candle -> OCL must immediately vanish (unused only!)
  const tappedCandles = [...candles, bar(t0 + 12 * 900, 98.0, 105.6, 97.8, 100.0)];
  const afterTap = calcAuraSingleTfKeyLevels(tappedCandles, '1H', {
    swingLength: 2,
    enforceTurtleSoupAV: true,
    enforceLiquidityInvalidation: false,
  });
  assert.equal(afterTap.some((l) => l.price === 105.4), false, 'Tapped level must vanish immediately');
});

test('Aura MSNR Skip-1-TF map, 50% Premium/Discount filter, and First & Last selection', () => {
  assert.equal(getAuraSkipOneStructuralTf('1W'), '4H');
  assert.equal(getAuraSkipOneStructuralTf('1D'), '1H');
  assert.equal(getAuraSkipOneStructuralTf('4H'), '30m');
  assert.equal(getAuraSkipOneStructuralTf('1H'), '15m');
  assert.equal(getAuraSkipOneStructuralTf('30m'), '5m');

  const t0 = 1_700_000_000;
  // External leg: High = 120, Low = 100 -> 50% EQ = 110; current price = 105
  const candles: Candle[] = Array.from({ length: 20 }, (_, i) => {
    const px = i === 4 ? 120 : i === 14 ? 100 : 105;
    return bar(t0 + i * 3600, px, px + (i === 4 ? 0 : 1), px - (i === 14 ? 0 : 1), 105);
  });

  const mockLevels = [
    // Below 50% (110) sell level -> MUST be eliminated by 50% filter!
    { id: '1H:A_1', kind: 'A' as const, side: 'bear' as const, price: 108, invalidationPrice: 109, originIdx: 1, originTime: t0, confirmIdx: 2, confirmTime: t0, timeframe: '1H' as const, used: false as const, invalidated: false as const, hasTurtleSoup: true, hasEngulfing: false, hasFvg: false, hasQmlOclConfluence: false, auraScore: 62, label: 'A' },
    // 3 sell levels above 50% (112 = First, 115 = Middle -> dropped!, 119 = Last/Apex)
    { id: '1H:A_2', kind: 'A' as const, side: 'bear' as const, price: 112, invalidationPrice: 113, originIdx: 2, originTime: t0, confirmIdx: 3, confirmTime: t0, timeframe: '1H' as const, used: false as const, invalidated: false as const, hasTurtleSoup: true, hasEngulfing: false, hasFvg: false, hasQmlOclConfluence: false, auraScore: 62, label: 'A' },
    { id: '1H:A_3', kind: 'A' as const, side: 'bear' as const, price: 115, invalidationPrice: 116, originIdx: 3, originTime: t0, confirmIdx: 4, confirmTime: t0, timeframe: '1H' as const, used: false as const, invalidated: false as const, hasTurtleSoup: true, hasEngulfing: false, hasFvg: false, hasQmlOclConfluence: false, auraScore: 62, label: 'A' },
    { id: '1H:QML_4', kind: 'QML_BEAR' as const, side: 'bear' as const, price: 119, invalidationPrice: 120, originIdx: 4, originTime: t0, confirmIdx: 5, confirmTime: t0, timeframe: '1H' as const, used: false as const, invalidated: false as const, hasTurtleSoup: true, hasEngulfing: false, hasFvg: true, hasQmlOclConfluence: true, auraScore: 100, label: 'QML+OCL' },
  ];

  const { selected } = selectAuraWaveLevels(mockLevels, candles, {
    selectionMode: 'first_last',
    enforce50Filter: true,
  });
  assert.equal(selected.length, 2, 'First & Last keeps only 2 levels beyond 50%');
  assert.equal(selected[0].price, 112, 'First beyond 50%');
  assert.equal(selected[1].price, 119, 'Last/Apex beyond 50% (middle 115 dropped)');
  assert.equal(selected[1].isBestSelection, true, 'QML+OCL (score 100) wins Lecture 10 Best selection');

  const bestOnly = selectAuraWaveLevels(mockLevels, candles, {
    selectionMode: 'best_one',
    enforce50Filter: true,
  });
  assert.equal(bestOnly.selected.length, 1);
  assert.equal(bestOnly.selected[0].price, 119);
});

test('MTF FVG & iFVG detects 3-candle gaps, auto-deletes on close fill, and flips to iFVG', () => {
  const t0 = 1_700_000_000;
  // Bullish FVG between bar 0 high (101) and bar 2 low (105); bar 3 low (105.5) overlaps bar 1 high (106)
  const openFvgBars: Candle[] = [
    bar(t0 + 0 * 900, 99, 101, 98, 100.5),
    bar(t0 + 1 * 900, 100.5, 106, 100.2, 105.8),
    bar(t0 + 2 * 900, 105.8, 108, 105.0, 107.5),
    bar(t0 + 3 * 900, 107.5, 109, 105.5, 108.0),
  ];
  const fvgs = calcSingleTfFvgZones(openFvgBars, '15m', {
    fillMode: 'close',
    minGapAtr: 0.05,
    showIfvg: true,
  });
  assert.equal(fvgs.length, 1);
  assert.equal(fvgs[0].side, 'bull');
  assert.equal(fvgs[0].isInversion, false);
  assert.equal(fvgs[0].bottom, 101);
  assert.equal(fvgs[0].top, 105);
  assert.equal(fvgs[0].ce, 103);

  // Close strictly below 101 -> deletes Bull FVG and flips to Bear iFVG!
  const invertedBars = [...openFvgBars, bar(t0 + 4 * 900, 108.0, 108.2, 99.5, 100.0)];
  const invZones = calcSingleTfFvgZones(invertedBars, '15m', {
    fillMode: 'close',
    minGapAtr: 0.05,
    showIfvg: true,
  });
  assert.equal(invZones.some((z) => z.isInversion && z.side === 'bear' && z.bottom === 101 && z.top === 105), true);

  // With showIfvg: false, filled FVG is completely deleted
  const noIfvg = calcSingleTfFvgZones(invertedBars, '15m', {
    fillMode: 'close',
    minGapAtr: 0.05,
    showIfvg: false,
  });
  assert.equal(noIfvg.some((z) => z.bottom === 101 && z.top === 105), false);

  // MTF wrapper works cleanly
  const mtf = calcMultiTimeframeFvg({
    symbol: 'OANDA:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: openFvgBars,
    htfCandlesByTf: {},
    higherTimeframes: [],
    options: { fillMode: 'close', minGapAtr: 0.05, showIfvg: true },
  });
  assert.equal(mtf.length, 1);
});

test('ICT Killzones + Pivots calculates NY sessions, PDH/PDL/DO, and Aura Lecture 6 IDR 25%/75%', () => {
  // 2026-06-10 09:00 America/New_York = 13:00 UTC (EDT = UTC-4) -> inside NY AM Killzone (08:30-11:00 NY)
  const nyAmStartUtc = Math.floor(Date.UTC(2026, 5, 10, 13, 0, 0) / 1000);
  const bars: Candle[] = [
    bar(nyAmStartUtc, 2300, 2310, 2295, 2308),
    bar(nyAmStartUtc + 900, 2308, 2315, 2302, 2312),
    bar(nyAmStartUtc + 1800, 2312, 2314, 2305, 2309),
  ];
  const prevDayUtc = Math.floor(Date.UTC(2026, 5, 9, 0, 0, 0) / 1000);
  const currDayUtc = Math.floor(Date.UTC(2026, 5, 10, 0, 0, 0) / 1000);
  const daily: Candle[] = [
    bar(prevDayUtc, 2280, 2340, 2260, 2305), // Range = 80 -> IDR 25% = 2280, IDR 75% = 2320
    bar(currDayUtc, 2305, 2315, 2295, 2309),
  ];

  const res = calcKillzonesAndPivots({
    symbol: 'OANDA:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: bars,
    dailyCandles: daily,
    options: { showNyAm: true, showDailyPivots: true, showIdr2575: true, maxDays: 2 },
  });

  const nyAm = res.sessions.find((s) => s.kzId === 'ny_am');
  assert.ok(nyAm, 'NY AM Killzone session must be detected');
  assert.equal(nyAm.high, 2315);
  assert.equal(nyAm.low, 2295);

  const pdh = res.pivots.find((p) => p.kind === 'PDH');
  const idr25 = res.pivots.find((p) => p.kind === 'IDR_25');
  const idr75 = res.pivots.find((p) => p.kind === 'IDR_75');
  assert.equal(pdh?.price, 2340);
  assert.equal(idr25?.price, 2280);
  assert.equal(idr75?.price, 2320);
});

test('SMT Divergence detects Bearish Gold vs Silver sweep divergence and emits zero false SMT when both sweep', () => {
  const t0 = 1_700_000_000;
  // 20 bars with two distinct swing highs at idx 5 and idx 13 above their respective baselines
  const mkSeries = (base: number, h1: number, h2: number): Candle[] =>
    Array.from({ length: 20 }, (_, i) => {
      const peak = i === 5 ? h1 : i === 13 ? h2 : base - Math.abs((i % 8) - 4) * 0.5;
      return bar(t0 + i * 900, peak - 0.5, peak, peak - 1.5, peak - 0.3);
    });

  // Gold sweeps (110 -> 114), Silver stays protected (30 -> 28) => Bearish SMT!
  const gold = mkSeries(100, 110, 114);
  const silverProtected = mkSeries(24, 30, 28);
  const smts = calcSmtDivergences(gold, {
    twinSymbol: 'SAXO:XAGUSD',
    inverse: false,
    candles: silverProtected,
  }, { swingLength: 2 });
  assert.ok(smts.some((s) => s.side === 'bear' && s.firstPrice === 110 && s.secondPrice === 114));

  // Both sweep (110->114 and 30->34) => NO Bearish SMT!
  const silverAlsoSwept = mkSeries(24, 30, 34);
  const noSmt = calcSmtDivergences(gold, {
    twinSymbol: 'SAXO:XAGUSD',
    inverse: false,
    candles: silverAlsoSwept,
  }, { swingLength: 2 });
  assert.equal(noSmt.some((s) => s.side === 'bear'), false);
});

test('Aura Liquidity & HTF CRT detects FVG-confirmed Bullish 4H CRT and Lecture 7 SMC OB+FVG', () => {
  const t0 = 1_700_000_000;
  const htf4H: Candle[] = [
    bar(t0 + 0 * 14400, 100, 104, 99, 103.5),
    bar(t0 + 1 * 14400, 103.5, 112, 103, 111.5), // Bullish FVG between bar 0 high (104) & bar 2 low (108)
    bar(t0 + 2 * 14400, 111.5, 115, 108, 114.0),
    bar(t0 + 3 * 14400, 114.0, 114.5, 109.0, 111.0), // Prev candle low = 109.0, high = 114.5
    bar(t0 + 4 * 14400, 111.0, 112.0, 106.5, 110.5), // Bullish CRT sweeps 109.0 into FVG [104..108] & closes back above 109.0!
    bar(t0 + 5 * 14400, 110.5, 113.0, 110.0, 112.5), // Currently forming bar (hasn't hit target 114.5 yet)
  ];

  // Build 15m active series spanning same range
  const bars15m: Candle[] = Array.from({ length: 24 }, (_, i) =>
    bar(t0 + i * 900, 110 + (i % 3), 112 + (i % 3), 109, 111)
  );
  bars15m[bars15m.length - 1] = bar(t0 + 5 * 14400, 110.5, 113.0, 110.0, 112.5);

  const liqRes = calcAuraLiquidityAndCrt({
    symbol: 'OANDA:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: bars15m,
    htfCandlesByTf: { '4H': htf4H },
    options: { showHtfCrt: true, showEqhEql: false, showStopHunt: false, showIdmVoid: false },
  });
  const crt4H = liqRes.crtLevels.find((c) => c.timeframe === '4H' && c.bias === 'bull');
  assert.ok(crt4H, '4H Bullish CRT must be detected');
  assert.equal(crt4H.fvgConfirmed, true, 'CRT rejecting off 4H FVG must be flagged fvgConfirmed=true');
  assert.equal(crt4H.targetPrice, 114.5);

  // Aura Lecture 7 SMC OB+FVG + 50% EQ refinement helper
  const smcRes = calcInducementStructure(htf4H, { swingLength: 2, bosBreakMode: 'close' });
  const ref = calcAuraSmcRefinements(htf4H, smcRes, { maxOrderBlocks: 2, enforce50Filter: false });
  assert.ok(Array.isArray(ref.orderBlocks));

  // Verify Aura MTF wrapper on 4H returns strictly unused levels only
  const mtfAura = calcAuraMultiTimeframeMsnr({
    symbol: 'OANDA:XAUUSD',
    activeTimeframe: '4H',
    activeCandles: htf4H,
    htfCandlesByTf: {},
    higherTimeframes: [],
    options: { selectionMode: 'first_last', enforce50Filter: true },
  });
  assert.ok(mtfAura.levels.every((l) => !l.used && !l.invalidated));
});

test('Aura MSNR: RBS/SBR never require Turtle Soup, and HTF A/V+TS refines on LTF with ANY matching unused level (A/V without 2nd TS or SBR)', () => {
  // 1) Verify RBS/SBR works with enforceTurtleSoupAV=true even when broken pivot had NO Turtle Soup
  const t0 = 1_700_000_000;
  const sbrSeries: Candle[] = [
    bar(t0 + 0 * 900, 106, 107, 104, 105),
    bar(t0 + 1 * 900, 105, 105.5, 102.5, 103),
    bar(t0 + 2 * 900, 103, 103.5, 101.0, 101.5), // V pivot at close=101.5 (NO Turtle Soup: next bar low 101.2 > 101.0)
    bar(t0 + 3 * 900, 101.5, 104.0, 101.2, 103.8),
    bar(t0 + 4 * 900, 103.8, 105.0, 103.0, 104.5),
    bar(t0 + 5 * 900, 104.5, 104.8, 99.0, 99.5),  // Body close strictly below 101.5 -> flips V into unused SBR at 101.5!
    bar(t0 + 6 * 900, 99.5, 100.2, 97.5, 98.0),
    bar(t0 + 7 * 900, 98.0, 99.0, 96.5, 97.0),
  ];

  const sbrLevels = calcAuraSingleTfKeyLevels(sbrSeries, '15m', {
    swingLength: 2,
    enforceTurtleSoupAV: true,
    enforceLiquidityInvalidation: false,
    showAV: true,
    showFlip: true,
    showOcl: false,
    showQml: false,
    showCe05: false,
  });
  const sbr = sbrLevels.find((l) => l.kind === 'SBR' && l.price === 101.5);
  assert.ok(sbr, 'SBR must be detected even when the original broken V pivot had NO Turtle Soup');
  assert.equal(sbr.hasTurtleSoup, false);

  // 2) Verify HTF 4H A-level WITH Turtle Soup refines on 15m with:
  //    (a) a matching unused 15m A-level WITHOUT a 2nd Turtle Soup
  //    (b) a matching unused 15m SBR level
  const h4Start = 1_700_006_400; // Clean 4H boundary (multiple of 14400)
  const htf4H: Candle[] = [
    bar(h4Start + 0 * 14400, 100, 103, 99, 102.5),
    bar(h4Start + 1 * 14400, 102.5, 106, 102, 105.5),
    bar(h4Start + 2 * 14400, 105.5, 110.0, 105.0, 109.2), // 4H A peak (close = 109.2, high = 110.0)
    bar(h4Start + 3 * 14400, 109.2, 111.0, 104.5, 105.0), // 4H Turtle Soup sweep above 110.0 & close below!
    bar(h4Start + 4 * 14400, 105.0, 105.5, 100.0, 100.8),
    bar(h4Start + 5 * 14400, 100.8, 102.0, 96.0, 97.0),
    bar(h4Start + 6 * 14400, 97.0, 98.5, 95.0, 96.2),
  ];

  // 15m candles covering the same time range up to the end of 4H bar 6:
  // Inside the 4H A zone [109.2..111.0], form a clean 15m A-level at 109.8 WITHOUT Turtle Soup!
  const ltf15mNonTsA: Candle[] = [
    bar(h4Start + 2 * 14400 + 0 * 900, 106.0, 107.5, 105.5, 107.2),
    bar(h4Start + 2 * 14400 + 1 * 900, 107.2, 109.0, 107.0, 108.8),
    bar(h4Start + 2 * 14400 + 2 * 900, 108.8, 110.4, 108.5, 109.8), // 15m A peak at 109.8 (NO TS: next bar high 110.1 < 110.4)
    bar(h4Start + 2 * 14400 + 3 * 900, 109.8, 110.1, 107.2, 107.5),
    bar(h4Start + 2 * 14400 + 4 * 900, 107.5, 107.8, 105.0, 105.5),
    bar(h4Start + 4 * 14400 + 0 * 900, 105.0, 105.4, 101.0, 101.5),
    bar(h4Start + 5 * 14400 + 0 * 900, 101.5, 102.0, 96.5, 97.2),
    bar(h4Start + 6 * 14400 + 0 * 900, 97.2, 98.2, 95.5, 96.2),
  ];

  const mtfWithNonTsA = calcAuraMultiTimeframeMsnr({
    symbol: 'OANDA:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: ltf15mNonTsA,
    htfCandlesByTf: { '4H': htf4H },
    higherTimeframes: ['4H'],
    options: {
      swingLength: 2,
      enforceTurtleSoupAV: true,
      enforce50Filter: true,
      enforceLiquidityInvalidation: false,
      showAV: true,
      showFlip: true,
      showOcl: false,
      showQml: false,
      showCe05: false,
    },
  });

  const htfAnchor = mtfWithNonTsA.levels.find((l) => l.timeframe === '4H' && l.kind === 'A');
  assert.ok(htfAnchor, '4H A anchor with Turtle Soup must be present');
  assert.equal(htfAnchor.hasTurtleSoup, true);

  const ltfRefinedA = mtfWithNonTsA.levels.find(
    (l) => l.timeframe === '15m' && l.kind === 'A' && l.isRefined
  );
  assert.ok(ltfRefinedA, '15m A level WITHOUT 2nd Turtle Soup must refine the 4H A+TS anchor');
  assert.equal(ltfRefinedA.hasTurtleSoup, false);
  assert.equal(ltfRefinedA.refinedForTf, '4H');
  assert.equal(ltfRefinedA.price, 109.8);
  assert.ok(mtfWithNonTsA.levels.every((l) => !l.used && !l.invalidated));

  // Case (b): Inside the same 4H A zone [109.2..111.0], form a 15m SBR at 109.5 (no TS) -> must refine 4H anchor!
  const ltf15mSbr: Candle[] = [
    bar(h4Start + 2 * 14400 + 0 * 900, 111.2, 111.8, 110.8, 111.5),
    bar(h4Start + 2 * 14400 + 1 * 900, 111.5, 111.9, 110.2, 110.6),
    bar(h4Start + 2 * 14400 + 2 * 900, 110.6, 110.8, 109.1, 109.5), // 15m V pivot at idx=2, close=109.5 (no TS)
    bar(h4Start + 2 * 14400 + 3 * 900, 109.5, 110.9, 109.3, 110.6),
    bar(h4Start + 2 * 14400 + 4 * 900, 110.6, 110.8, 109.8, 110.2),
    bar(h4Start + 3 * 14400 + 0 * 900, 110.2, 110.4, 106.5, 107.0), // Closes strictly below 109.5 -> flips into unused 15m SBR!
    bar(h4Start + 4 * 14400 + 0 * 900, 107.0, 107.4, 101.0, 101.5),
    bar(h4Start + 5 * 14400 + 0 * 900, 101.5, 102.0, 96.5, 97.2),
    bar(h4Start + 6 * 14400 + 0 * 900, 97.2, 98.2, 95.5, 96.2),
  ];

  const mtfWithSbr = calcAuraMultiTimeframeMsnr({
    symbol: 'OANDA:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: ltf15mSbr,
    htfCandlesByTf: { '4H': htf4H },
    higherTimeframes: ['4H'],
    options: {
      swingLength: 2,
      enforceTurtleSoupAV: true,
      enforce50Filter: true,
      enforceLiquidityInvalidation: false,
      showAV: true,
      showFlip: true,
      showOcl: false,
      showQml: false,
      showCe05: false,
    },
  });

  const ltfRefinedSbr = mtfWithSbr.levels.find(
    (l) => l.timeframe === '15m' && l.kind === 'SBR' && l.isRefined
  );
  assert.ok(ltfRefinedSbr, '15m SBR level must refine the 4H A+TS anchor');
  assert.equal(ltfRefinedSbr.refinedForTf, '4H');
  assert.equal(ltfRefinedSbr.price, 109.5);
});

test('Aura Entry & Strategy Tester: HTF->LTF refined Limit entry uses exact SAXO:XAUUSD pip SL, is zero-lookahead, and backtests cleanly', () => {
  const h4Start = 1_700_006_400; // Clean 4H boundary
  // 4H chart (auto swingLength=3) forms a valid A-level WITH Turtle Soup at idx=3 (close=2510.00, sweep=2513.50)
  // Confirmed at end of 4H bar 6 (confirmIdx=6, knownAtTime = h4Start + 7 * 14400)
  const htf4H: Candle[] = [
    bar(h4Start + 0 * 14400, 2486, 2491, 2484, 2490),
    bar(h4Start + 1 * 14400, 2490, 2496, 2488, 2495),
    bar(h4Start + 2 * 14400, 2495, 2504, 2494, 2502),
    bar(h4Start + 3 * 14400, 2502, 2512.0, 2501, 2510.0), // 4H A peak at idx=3 (close=2510.0)
    bar(h4Start + 4 * 14400, 2510.0, 2513.5, 2503.0, 2504.0), // 4H 2-candle Turtle Soup wick sweep!
    bar(h4Start + 5 * 14400, 2494.0, 2505.0, 2493.0, 2496.0),
    bar(h4Start + 6 * 14400, 2496.0, 2499.0, 2486.0, 2488.0), // Confirms 4H swingLen=3 pivot (confirmIdx=6)
    bar(h4Start + 7 * 14400, 2488.0, 2511.2, 2487.0, 2490.0), // Retests refined 2510.80 & drops!
    bar(h4Start + 8 * 14400, 2490.0, 2491.0, 2475.0, 2478.0),
  ];

  // Build realistic 15m series aligned with 4H bars 3..8:
  // During 4H bar 3-4, 15m forms an unused A-level WITHOUT 2nd TS at 2510.80 inside the 4H A zone [2510..2513.5].
  // Price drops to 2488 while 4H confirms (at h4Start + 7*14400), then rallies back up in 4H bar 7 to tap 2510.80!
  const ltf15m: Candle[] = [
    bar(h4Start + 3 * 14400 + 0 * 900, 2498, 2502, 2497, 2501),
    bar(h4Start + 3 * 14400 + 1 * 900, 2501, 2506, 2500, 2505),
    bar(h4Start + 3 * 14400 + 2 * 900, 2505, 2509.5, 2504, 2508.5),
    bar(h4Start + 3 * 14400 + 3 * 900, 2508.5, 2511.4, 2507.5, 2510.8), // 15m A peak at 2510.80 (NO 2nd TS!)
    bar(h4Start + 4 * 14400 + 0 * 900, 2510.8, 2511.1, 2506.0, 2506.5),
    bar(h4Start + 4 * 14400 + 1 * 900, 2506.5, 2507.0, 2501.0, 2502.0), // Confirms 15m A pivot (swingLength=2)
    bar(h4Start + 5 * 14400 + 0 * 900, 2502.0, 2503.0, 2496.0, 2497.0),
    bar(h4Start + 6 * 14400 + 0 * 900, 2497.0, 2498.0, 2488.0, 2489.0), // External low at 2488 -> 50% EQ ~ 2499.7
    bar(h4Start + 7 * 14400 + 0 * 900, 2489.0, 2495.0, 2488.5, 2494.5), // 4H A+TS now confirmed & active!
    bar(h4Start + 7 * 14400 + 1 * 900, 2494.5, 2499.0, 2494.0, 2498.5),
    bar(h4Start + 7 * 14400 + 2 * 900, 2498.5, 2503.5, 2498.0, 2503.0),
    bar(h4Start + 7 * 14400 + 3 * 900, 2503.0, 2507.5, 2502.5, 2507.0),
    bar(h4Start + 7 * 14400 + 4 * 900, 2507.0, 2509.8, 2506.5, 2509.2),
    bar(h4Start + 7 * 14400 + 5 * 900, 2509.2, 2511.2, 2505.0, 2505.5), // Taps refined 15m A at 2510.80 -> SELL LIMIT! (High 2511.2 < SL 2512.30)
    bar(h4Start + 7 * 14400 + 6 * 900, 2505.5, 2506.0, 2499.0, 2500.0),
    bar(h4Start + 7 * 14400 + 7 * 900, 2500.0, 2501.0, 2492.0, 2493.0),
    bar(h4Start + 8 * 14400 + 0 * 900, 2493.0, 2494.0, 2486.0, 2487.0), // Smashes structural TP!
    bar(h4Start + 8 * 14400 + 1 * 900, 2487.0, 2488.0, 2482.0, 2484.0),
    bar(h4Start + 8 * 14400 + 2 * 900, 2484.0, 2486.0, 2480.0, 2482.0),
    bar(h4Start + 8 * 14400 + 3 * 900, 2482.0, 2485.0, 2479.0, 2481.0),
  ];

  const entryRes = calcAuraEntryConfirmations({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: ltf15m,
    htfCandlesByTf: { '4H': htf4H },
    higherTimeframes: ['4H'],
    options: {
      entryMode: 'hybrid',
      swingLength: 2,
      slPips: 30,
      refinedSlPips: 15, // 15 pips on SAXO:XAUUSD = $1.50!
      targetRR: 0,
      minRR: 2.0,
      require50Filter: true,
      enforceTurtleSoupAV: true,
      maxSignals: 0,
    },
  });

  const refinedSell = entryRes.signals.find(
    (s) => s.side === 'sell' && s.entryType === 'limit' && s.isRefined && s.keyLevelLabel === 'A'
  );
  assert.ok(refinedSell, 'Hybrid mode must emit pin-point Limit Sell on refined 15m A level inside 4H A+TS');
  assert.equal(refinedSell.refinedForTf, '4H');
  assert.equal(refinedSell.entryPrice, 2510.8);
  assert.equal(refinedSell.slPrice, 2512.3, '15 pips SL on SAXO:XAUUSD ($0.10/pip) must equal entry + $1.50');
  assert.equal(refinedSell.slPips, 15);
  assert.ok(refinedSell.tpPrice < refinedSell.entryPrice - 3.0, 'Structural TP must be at least 2R below entry');

  // Strictly Zero-Lookahead Invariant: truncating right at the entry bar yields identical signal
  const prefixRes = calcAuraEntryConfirmations({
    symbol: 'SAXO:XAUUSD',
    activeTimeframe: '15m',
    activeCandles: ltf15m.slice(0, refinedSell.idx + 1),
    htfCandlesByTf: { '4H': htf4H },
    higherTimeframes: ['4H'],
    options: {
      entryMode: 'hybrid',
      swingLength: 2,
      slPips: 30,
      refinedSlPips: 15,
      targetRR: 0,
      minRR: 2.0,
      require50Filter: true,
      enforceTurtleSoupAV: true,
      maxSignals: 0,
    },
  });
  const prefixSig = prefixRes.signals.find((s) => s.idx === refinedSell.idx);
  assert.ok(prefixSig, 'Signal must appear causally with zero future bars');
  assert.equal(prefixSig.entryPrice, refinedSell.entryPrice);
  assert.equal(prefixSig.slPrice, refinedSell.slPrice);

  // Full Strategy Tester execution & optimization on SAXO:XAUUSD
  const auraStrat = BUILT_IN_STRATEGIES.find((s) => s.id === AURA_MSNR_STRATEGY_ID);
  assert.ok(auraStrat, 'Aura Forex MSNR must be registered in BUILT_IN_STRATEGIES');
  const bt = runAutomatedStrategy({
    strategy: auraStrat,
    symbol: 'SAXO:XAUUSD',
    timeframe: '15m',
    candles: ltf15m,
    startingBalance: 10000,
    friction: getDefaultFriction('SAXO:XAUUSD'),
    paramOverrides: { swingLength: 2, refinedSlPips: 15, slPips: 30, targetRR: 0 },
    htfCandlesByTf: { '4H': htf4H },
    higherTimeframes: ['4H'],
  });
  assert.equal(bt.error, undefined);
  assert.ok(bt.result.trades.length >= 1, 'Strategy Tester must execute the refined SAXO:XAUUSD trade');
  assert.ok(
    bt.result.trades.some((t) => t.exitReason === 'tp' && t.pnlUsd > 0),
    'Refined 4H->15m A trade must hit structural TP with positive USD PnL'
  );

  const optRows = optimizeStrategyParams({
    strategy: auraStrat,
    symbol: 'SAXO:XAUUSD',
    timeframe: '15m',
    candles: ltf15m,
    startingBalance: 10000,
    friction: getDefaultFriction('SAXO:XAUUSD'),
    htfCandlesByTf: { '4H': htf4H },
    higherTimeframes: ['4H'],
  });
  assert.ok(optRows.length > 0, 'Optimizer must evaluate Aura MSNR pip-SL grid cleanly');
});


