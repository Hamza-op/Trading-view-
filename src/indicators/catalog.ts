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
    name: 'MSNR Key Level Marker (Top-Down)',
    shortName: 'MSNR Key Levels',
    category: 'Smart Money & Sessions',
    pane: 'overlay',
    description:
      'Exact-cent top-down Malaysian SNR calibrated on real market data: marks 1 clean swing on 4H/1D, 1–2 swings on 1H alongside exact 4H key levels, and strictly refines inside HTF key levels on 15m/5m (zero mid-range noise).',
    defaultParams: {
      sensitivityPreset: 'auto',
      swingLength: 0, // 0 = Auto optimal per timeframe (1D:2, 4H:3, 1H:3, 15m:3, 5m/1m:5)
      maxLevels: 12,
      opacity: 75,
      focusMode: 'topdown',
      showHtfPoiZones: true,
      showTurtleSoup: false,
      turtleSoupRequireMss: true,
      showSR: true,
      showFlip: true,
      showGap: true,
      showOcl: true,
      showQm: true,
      showStrongOb: false,
      showUnfresh: false,
      showMiss: true,
      showPriceTag: true,
      showTimeframeTag: true,
      showStoryline: true,
      mtfMode: 'auto',
      mtf1H: true,
      mtf4H: true,
      mtf1D: false,
      mtf1W: false,
      mtf1M: false,
      mtfMaxPerTf: 6,
    },
    defaultColors: {
      resistance: '#F23645',
      support: '#089981',
      flip: '#29B6F6',
      gap: '#FF9800',
      ocl: '#AB47BC',
      qm: '#FBC02D',
      ob: '#2962FF',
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
  {
    type: 'smc_inducement',
    name: 'SMC Inducement (IDM) & Structure',
    shortName: 'Inducement (IDM)',
    category: 'Smart Money & Sessions',
    pane: 'overlay',
    description:
      'Zero-lookahead mechanical SMC Inducement detector: marks the true valid pullback liquidity trap (ignoring inside bars), confirms swing structure only after IDM sweep, and plots BOS, CHoCH, Sweeps (×), and Strong/Weak levels.',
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
      showLabels: true,
    },
    defaultColors: {
      idm: '#F59E0B',
      bullish: '#089981',
      bearish: '#F23645',
      sweep: '#94A3B8',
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
