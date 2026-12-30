import { IndicatorInstance, IndicatorType } from '../data/types';

export interface IndicatorCatalogItem {
  type: IndicatorType;
  name: string;
  shortName: string;
  category: 'Smart Money & Sessions' | 'Volume & Auction';
  pane: 'overlay' | 'subpane';
  description: string;
  defaultParams: Record<string, number | string | boolean>;
  defaultColors: Record<string, string>;
}

/**
 * Clean Indicator Library:
 *   1. MSNR Key Level Marker (valid & unused 7 body-based levels only)
 *   2. Alchemist Entry Points (all-session SMC × LIT × MSNR × QT × SMT)
 *   3. Volume Profile — HVN / LVN (Gaussian-KDE zero-lookahead volume nodes & Value Area)
 */
export const INDICATOR_CATALOG: IndicatorCatalogItem[] = [
  {
    type: 'msnr_key_levels',
    name: 'Aura MSNR Key Levels (12-Lecture Engine)',
    shortName: 'MSNR Key Levels',
    category: 'Smart Money & Sessions',
    pane: 'overlay',
    description:
      'Exact Aura Forex 12-lecture unused key levels: A & V (mandatory 2/3-candle Turtle Soup), same-color OCL (+OB/FVG), RBS/SBR (+FVG), unmitigated body-MSS QML, 0.5 CE wick midpoint, 50% Premium/Discount, First & Last wave filter, Skip-1-TF & direction-based refining.',
    defaultParams: {
      sensitivityPreset: 'auto',
      swingLength: 0, // 0 = Auto optimal per TF
      selectionMode: 'first_last', // 'first_last' | 'best_one' | 'all'
      colorMode: 'timeframe', // 'timeframe' (Lecture 4 fixed TF colors) | 'type'
      enforce50Filter: true,
      enforceTurtleSoupAV: true,
      enforceLiquidityInvalidation: true,
      opacity: 80,
      showAV: true,
      showOcl: true,
      showFlip: true,
      showQml: true,
      showCe05: true,
      showPriceTag: true,
      showTimeframeTag: true,
      mtfMode: 'auto',
      mtf15m: false,
      mtf30m: false,
      mtf1H: true,
      mtf4H: true,
      mtf1D: false,
      mtf1W: false,
      mtf1M: false,
    },
    defaultColors: {
      resistance: '#F23645',
      support: '#089981',
      flip: '#29B6F6',
      ocl: '#AB47BC',
      qm: '#FBC02D',
      ce: '#F59E0B',
    },
  },
  {
    type: 'fvg_mtf',
    name: 'FVG & iFVG (MTF — Nephew_Sam_ Style)',
    shortName: 'FVG & iFVG (MTF)',
    category: 'Smart Money & Sessions',
    pane: 'overlay',
    description:
      'Multi-timeframe 3-candle Fair Value Gaps (FVG) + Inversion FVGs (iFVG) with automatic deletion of filled gaps (body-close or wick fill) and optional 50% CE midpoint — confirms OB+FVG OCL, RBS/SBR, and CRT.',
    defaultParams: {
      mtfMode: 'auto',
      fillMode: 'close', // 'close' (Aura Lecture 12) | 'wick' | 'ce'
      minGapAtr: 0.15,
      maxZonesPerTf: 5,
      showIfvg: true,
      showCeMidline: true,
      opacity: 65,
      mtf15m: false,
      mtf30m: false,
      mtf1H: true,
      mtf4H: true,
      mtf1D: false,
    },
    defaultColors: {
      bull: '#089981',
      bear: '#F23645',
      ifvgBull: '#38BDF8',
      ifvgBear: '#F59E0B',
    },
  },
  {
    type: 'ict_killzones_pivots',
    name: 'ICT Killzones + Session Pivots (TFO Style)',
    shortName: 'Killzones + Pivots',
    category: 'Smart Money & Sessions',
    pane: 'overlay',
    description:
      'NY DST-aware Asia, London, NY AM, NY Lunch & NY PM killzone boxes with live Session High/Low liquidity lines, PDH/PDL, PWH/PWL, Daily/Weekly Opens, and Aura Lecture 6 IDR (25%/75%) bias levels.',
    defaultParams: {
      showAsia: true,
      showLondon: true,
      showNyAm: true,
      showNyLunch: false,
      showNyPm: true,
      showSessionHl: true,
      showDailyPivots: true,
      showWeeklyPivots: true,
      showIdr2575: true,
      maxDays: 2,
      opacity: 65,
    },
    defaultColors: {
      asia: '#A855F7',
      london: '#38BDF8',
      nyAm: '#10B981',
      nyLunch: '#94A3B8',
      nyPm: '#F59E0B',
      pivots: '#CBD5E1',
    },
  },
  {
    type: 'aura_liquidity_crt',
    name: 'Aura Liquidity & HTF CRT (Lectures 9 & 12)',
    shortName: 'Liquidity & CRT',
    category: 'Smart Money & Sessions',
    pane: 'overlay',
    description:
      'Marks Aura Forex liquidity pools & HTF Candle Range Theory: same-structure EQH/EQL (★ same color), Stop Hunt Liquidity SH X (sweep + body MSS), IDM Liquidity Voids, and 4H/1D/1W CRT highs/lows with FVG confirmation.',
    defaultParams: {
      swingLength: 3,
      showEqhEql: true,
      showStopHunt: true,
      showIdmVoid: true,
      showHtfCrt: true,
      opacity: 75,
    },
    defaultColors: {
      eqh: '#F23645',
      eql: '#089981',
      stopHunt: '#F59E0B',
      idmVoid: '#A855F7',
      crt: '#38BDF8',
    },
  },
  {
    type: 'smt_divergence',
    name: 'SMT Divergence (Gold ↔ Silver / Twins)',
    shortName: 'SMT Divergence',
    category: 'Smart Money & Sessions',
    pane: 'overlay',
    description:
      'Aura Lecture 4 Smart Money Technique divergence comparing correlated twins (XAUUSD ↔ XAGUSD, EURUSD ↔ GBPUSD, NAS100 ↔ SPX500) to flag protected vs swept swing highs and lows.',
    defaultParams: {
      swingLength: 3,
      lookbackBars: 120,
      maxSignals: 4,
      opacity: 85,
    },
    defaultColors: {
      bull: '#10B981',
      bear: '#F23645',
    },
  },
  {
    type: 'aura_entry_confirm',
    name: 'Aura Entry, Refine & Auto 50% Fib (L1–L12)',
    shortName: 'Aura Entry + 50% Fib',
    category: 'Smart Money & Sessions',
    pane: 'overlay',
    description:
      'Exact Aura Forex entry & 50% Fib engine: refines HTF A/V+Turtle Soup down to any matching unused LTF level (A/V/RBS/SBR/OCL/QML/CE), enters via Limit Touch or 3-Step Confirmation (Tap → Rej/Eng → Body MSS), and sets exact pip SL (15p refined / 30p std) + structural liquidity TP.',
    defaultParams: {
      entryMode: 'hybrid',
      swingLength: 3,
      slPips: 30,
      refinedSlPips: 15,
      targetRR: 0,
      minRR: 2.0,
      require50Filter: true,
      enforceTurtleSoupAV: true,
      requireRefinedOnly: false,
      show50Fib: true,
      showSignals: true,
      showSlTp: true,
      maxSignals: 6,
      opacity: 80,
      mtfMode: 'auto',
    },
    defaultColors: {
      buy: '#10B981',
      sell: '#F23645',
      fib: '#94A3B8',
    },
  },
  {
    type: 'smc_inducement',
    name: 'SMC Inducement (IDM), Structure & OB+FVG',
    shortName: 'SMC (IDM + OB/FVG)',
    category: 'Smart Money & Sessions',
    pane: 'overlay',
    description:
      'Aura-refined zero-lookahead SMC: valid mechanical pullback IDM, body-close BOS/MSS/CHoCH, Sweeps (×), Protected Strong/Weak levels, 50% Premium/Discount equilibrium, and strictly unmitigated Lecture 7 OB+FVG zones.',
    defaultParams: {
      mode: 'mechanical',
      swingLength: 4,
      minPullbackAtr: 0.15,
      bosBreakMode: 'close',
      maxHistory: 4,
      opacity: 75,
      showActiveIdm: true,
      showSweptIdm: true,
      showStructure: true,
      showSweeps: true,
      showProtectedLevel: true,
      showObFvg: true,
      showEquilibrium50: true,
      enforce50Ob: true,
      showLabels: true,
    },
    defaultColors: {
      idm: '#F59E0B',
      bullish: '#089981',
      bearish: '#F23645',
      sweep: '#94A3B8',
    },
  },
  {
    type: 'alchemist_entries',
    name: 'Alchemist Entry Points (All-Session ISC 1.0)',
    shortName: 'Alchemist Entries',
    category: 'Smart Money & Sessions',
    pane: 'overlay',
    description:
      'All-session (Asia, London, NY AM, NY PM) ISC 1.0 entries on first fresh valid MSNR taps: SMC × LIT + Session Sweep/Fibo + Quarterly Theory + SMT Divergence + optional HVN Chop filter.',
    defaultParams: {
      swingLength: 2,
      minRR: 1.8,
      targetRR: 3.0,
      slAtrBuffer: 0.35,
      minRiskAtr: 0.8,
      maxRiskAtr: 3.5,
      discountMax: 65,
      cooldownBars: 4,
      opacity: 80,
      allowAsia: false,
      allowLondon: true,
      allowNewYorkAm: true,
      allowNewYorkPm: true,
      asiaStartUtc: 0,
      asiaEndUtc: 5,
      qtUtcOffset: -4,
      requireTrendBias: true,
      requireRejectionConfirm: true,
      requireInducement: true,
      requireSessionSetup: false,
      requireQuarterlyTheory: false,
      requireSmt: false,
      refineFromHtf: false,
      avoidHvnChop: false,
      showSlTp: true,
      showBadges: true,
      showSessionTag: false,
    },
    defaultColors: {
      buy: '#089981',
      sell: '#F23645',
      sl: '#F23645',
      tp: '#26A69A',
    },
  },
  {
    type: 'volume_profile_nodes',
    name: 'Volume Profile — HVN / LVN & Value Area',
    shortName: 'HVN / LVN Profile',
    category: 'Volume & Auction',
    pane: 'overlay',
    description:
      'Zero-lookahead Gaussian-KDE Volume Profile separating High Volume Nodes (acceptance/magnets), Low Volume Nodes (thin-liquidity rejection/acceleration pockets), POC, and 70% Value Area.',
    defaultParams: {
      mode: 'rolling',
      lookbackBars: 120,
      compositeSessions: 3,
      bins: 64,
      kdeBandwidthAtr: 0.25,
      valueAreaPct: 70,
      maxNodes: 3,
      histogramWidthPct: 18,
      opacity: 65,
      showHistogram: true,
      showKdeCurve: true,
      showHvnZones: true,
      showLvnZones: true,
      showPoc: true,
      showValueArea: true,
      showLabels: true,
    },
    defaultColors: {
      hvn: '#F59E0B',
      lvn: '#38BDF8',
      poc: '#FBBF24',
      va: '#94A3B8',
      histogram: '#64748B',
    },
  },
];

const VALID_INDICATOR_TYPES = new Set<string>(INDICATOR_CATALOG.map((c) => c.type));

export function isValidIndicatorType(type: string): type is IndicatorType {
  return VALID_INDICATOR_TYPES.has(type);
}

export function filterValidIndicators(list: IndicatorInstance[]): IndicatorInstance[] {
  return list.filter((i) => Boolean(i) && typeof i === 'object' && isValidIndicatorType(i.type));
}

export function createIndicatorInstance(type: IndicatorType): IndicatorInstance {
  const item = INDICATOR_CATALOG.find((c) => c.type === type)!;
  return {
    id: `${type}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: item.type,
    name: item.shortName,
    pane: item.pane,
    visible: true,
    params: { ...item.defaultParams },
    colors: { ...item.defaultColors },
  };
}

/**
 * Empty chart by default — users add MSNR Key Levels and/or Alchemist Entries
 * from the Indicators menu.
 */
export const DEFAULT_INDICATORS: IndicatorInstance[] = [];
