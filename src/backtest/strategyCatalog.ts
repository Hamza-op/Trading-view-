import type { StrategyDefinition } from '../data/types';

export const AURA_MSNR_STRATEGY_ID = 'aura_forex_msnr';
export const ALCHEMIST_STRATEGY_ID = 'alchemist_isc_1_0';

export const AURA_MSNR_STRATEGY_DEFAULT_CODE = `// Aura Forex 12-Lecture MSNR — HTF→LTF Refine & Fixed Pip SL (SAXO Ready)
// 1. HTF Anchor ("First Trick"): 4H/1D A/V with mandatory 2/3-candle Turtle Soup + RBS/SBR/OCL/QML/0.5 CE
// 2. Step-Down Refine (4H→1H→30m→15m→5m): ANY matching unused LTF level (A/V/RBS/SBR/OCL/QML/CE)
//    Direction-aligned (Buy <= HTF, Sell >= HTF); QML never refined; 50% Premium/Discount filter
// 3. Entry: Hybrid (Limit on Refined LTF/QML · 3-Step Tap→Rej/Eng→Body MSS on Unrefined HTF)
// 4. Risk: Exact Pips SL (15p Refined / 30p Standard on SAXO:XAUUSD) · TP = Structural Liquidity / Key Level`;

export const ALCHEMIST_STRATEGY_DEFAULT_CODE = `// Alchemist ISC 1.0 — Optimized All-Session Engine (Combo B)
// 1. MSNR Valid & Unused Key Levels (R, S, RBS, SBR, OCL, QM, Strong OB)
// 2. SMC × LIT (LS -> BO -> Inducement sweep <=24b -> first fresh valid POI tap)
// 3. EMA 50/200 Order-Flow Bias + Discount/Premium <=65% + Pin/Engulf Confirm
// 4. 50% Partial @ 1.2R + SL->BE(+0.05R) | Target 3.0R (or 0=ERL)
// Validated on real Oct–Nov–Dec 2026 Gold (XAUUSD) & Tech 100 (USTEC) LTF data.`;

export const BUILT_IN_STRATEGIES: StrategyDefinition[] = [
  {
    id: AURA_MSNR_STRATEGY_ID,
    name: 'Aura Forex MSNR — Refine & Pips SL (SAXO)',
    description:
      'Exact Aura Forex 12-lecture strategy: HTF A/V+Turtle Soup refined down to any matching unused LTF level (A/V/RBS/SBR/OCL/QML/CE) with Limit Touch or 3-Step Body-MSS entry, exact pip SL (15p refined / 30p std), and structural liquidity TP.',
    params: [
      { key: 'slPips', label: 'Std SL (Pips)', value: 30, min: 5, max: 100, step: 5 },
      { key: 'refinedSlPips', label: 'Refined SL (Pips)', value: 15, min: 0, max: 80, step: 5 },
      { key: 'targetRR', label: 'Target R:R (0=Liq)', value: 0, min: 0, max: 15.0, step: 0.5 },
      { key: 'minRR', label: 'Min R:R', value: 2.0, min: 1.0, max: 10.0, step: 0.5 },
      { key: 'entryModeCode', label: 'Entry Mode', value: 0, min: 0, max: 2, step: 1 },
      { key: 'swingLength', label: 'Swing Length', value: 3, min: 2, max: 6, step: 1 },
      { key: 'cooldownBars', label: 'Cooldown Bars', value: 3, min: 1, max: 30, step: 1 },
      { key: 'partialRR', label: 'Partial TP (R)', value: 1.5, min: 0.5, max: 5.0, step: 0.1 },
      { key: 'riskPct', label: 'Risk % / Trade', value: 1, min: 0.25, max: 5, step: 0.25 },
      { key: 'require50Filter', label: '50% P/D Filter', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'enforceTurtleSoupAV', label: 'HTF A/V Turtle Soup', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'requireRefinedOnly', label: 'Refined LTF Only', value: 0, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'usePartialBe', label: '50% Partial + BE', value: 0, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'allowAsia', label: 'Asia', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'allowLondon', label: 'London', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'allowNewYorkAm', label: 'NY AM', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'allowNewYorkPm', label: 'NY PM', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
    ],
    code: AURA_MSNR_STRATEGY_DEFAULT_CODE,
  },
  {
    id: ALCHEMIST_STRATEGY_ID,
    name: 'Alchemist ISC 1.0 — Optimized All-Session',
    description:
      'Runs the exact Alchemist ISC 1.0 indicator engine with EMA 50/200 bias, Discount/Premium zone, Pin/Engulf confirmation, and 50% partial @ 1.2R + BE.',
    params: [
      { key: 'targetRR', label: 'Target R:R (0=ERL)', value: 3.0, min: 0, max: 10.0, step: 0.2 },
      { key: 'minRR', label: 'Min R:R', value: 1.8, min: 1.0, max: 10.0, step: 0.2 },
      { key: 'swingLength', label: 'Swing Length', value: 2, min: 1, max: 8, step: 1 },
      { key: 'slAtrBuffer', label: 'SL ATR Buffer', value: 0.35, min: 0, max: 2.0, step: 0.05 },
      { key: 'minRiskAtr', label: 'Min SL (ATR)', value: 0.8, min: 0, max: 3.0, step: 0.1 },
      { key: 'maxRiskAtr', label: 'Max SL (ATR)', value: 3.5, min: 1.0, max: 10.0, step: 0.5 },
      { key: 'discountMax', label: 'Discount/Prem %', value: 65, min: 30, max: 100, step: 5 },
      { key: 'partialRR', label: 'Partial TP (R)', value: 1.2, min: 0.5, max: 5.0, step: 0.1 },
      { key: 'cooldownBars', label: 'Cooldown Bars', value: 4, min: 1, max: 50, step: 1 },
      { key: 'asiaStartUtc', label: 'Asia Start UTC', value: 0, min: 0, max: 23, step: 1 },
      { key: 'asiaEndUtc', label: 'Asia End UTC', value: 5, min: 0, max: 23, step: 1 },
      { key: 'qtUtcOffset', label: 'QT UTC Offset', value: -4, min: -12, max: 14, step: 1 },
      { key: 'riskPct', label: 'Risk % / Trade', value: 1, min: 0.25, max: 5, step: 0.25 },
      { key: 'allowAsia', label: 'Asia', value: 0, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'allowLondon', label: 'London', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'allowNewYorkAm', label: 'NY AM', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'allowNewYorkPm', label: 'NY PM', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'requireTrendBias', label: 'EMA 50/200 Bias', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'requireRejectionConfirm', label: 'Pin/Engulf Confirm', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'requireInducement', label: 'LIT Inducement', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'requireSessionSetup', label: 'Session Setup', value: 0, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'requireQuarterlyTheory', label: 'Quarterly Theory', value: 0, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'requireSmt', label: 'SMT Divergence', value: 0, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'refineFromHtf', label: 'HTF→LTF Refine', value: 0, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'avoidHvnChop', label: 'Avoid HVN Chop', value: 0, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'usePartialBe', label: '50% Partial + BE', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
    ],
    code: ALCHEMIST_STRATEGY_DEFAULT_CODE,
  },
];
