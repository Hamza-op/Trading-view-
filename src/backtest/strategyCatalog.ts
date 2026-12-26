import type { StrategyDefinition } from '../data/types';

export const ALCHEMIST_STRATEGY_ID = 'alchemist_isc_1_0';

export const ALCHEMIST_STRATEGY_DEFAULT_CODE = `// Alchemist ISC 1.0 — Optimized All-Session Engine (Combo B)
// 1. MSNR Valid & Unused Key Levels (R, S, RBS, SBR, OCL, QM, Strong OB)
// 2. SMC × LIT (LS -> BO -> Inducement sweep <=24b -> first fresh valid POI tap)
// 3. EMA 50/200 Order-Flow Bias + Discount/Premium <=65% + Pin/Engulf Confirm
// 4. 50% Partial @ 1.2R + SL->BE(+0.05R) | Target 3.0R (or 0=ERL)
// Validated on real Oct–Nov–Dec 2026 Gold (XAUUSD) & Tech 100 (USTEC) LTF data.`;

export const BUILT_IN_STRATEGIES: StrategyDefinition[] = [
  {
    id: ALCHEMIST_STRATEGY_ID,
    name: 'Alchemist ISC 1.0 — Optimized All-Session',
    description:
      'Only active strategy: runs the exact Alchemist ISC 1.0 indicator engine with EMA 50/200 bias, Discount/Premium zone, Pin/Engulf confirmation, and 50% partial @ 1.2R + BE.',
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
