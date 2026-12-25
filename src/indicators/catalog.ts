import { IndicatorInstance, IndicatorType } from '../data/types';

export interface IndicatorCatalogItem {
  type: IndicatorType;
  name: string;
  shortName: string;
  category: 'Smart Money & Sessions';
  pane: 'overlay' | 'subpane';
  description: string;
  defaultParams: Record<string, number | string | boolean>;
  defaultColors: Record<string, string>;
}

/**
 * Alchemist ISC 1.0 Indicator Library.
 * Contains only the two requested book-faithful indicators:
 *   1. MSNR Key Level Marker (all 7 current-TF body levels)
 *   2. Alchemist Entry Points (strict full-book 4-pillar confluence)
 */
export const INDICATOR_CATALOG: IndicatorCatalogItem[] = [
  {
    type: 'msnr_key_levels',
    name: 'MSNR Key Level Marker (7 Levels)',
    shortName: 'MSNR Key Levels',
    category: 'Smart Money & Sessions',
    pane: 'overlay',
    description:
      'Marks all 7 MSNR body-based key levels on the active timeframe: Resistance, Support, RBS, SBR, OCL, Quasimodo (QM), and Sweep + Engulfing Strong OB.',
    defaultParams: {
      swingLength: 4,
      maxLevels: 18,
      showSR: true,
      showFlip: true,
      showOcl: true,
      showQm: true,
      showStrongOb: true,
      showMitigated: false,
    },
    defaultColors: {
      resistance: '#F23645',
      support: '#089981',
      flip: '#29B6F6',
      ocl: '#AB47BC',
      qm: '#FBC02D',
      ob: '#2962FF',
    },
  },
  {
    type: 'alchemist_entries',
    name: 'Alchemist Entry Points (ISC 1.0 Strict)',
    shortName: 'Alchemist Entries',
    category: 'Smart Money & Sessions',
    pane: 'overlay',
    description:
      'Strict full-book ISC 1.0 entries: SMC × LIT (LS → BO → Inducement) + MSNR POI + ICT Asia/Killzone + Quarterly Theory (AMDX/XAMD) + SMT Divergence.',
    defaultParams: {
      swingLength: 3,
      minRR: 2.0,
      asiaStartUtc: 0,
      asiaEndUtc: 5,
      qtUtcOffset: -4,
      requireInducement: true,
      requireAsiaKillzone: true,
      requireQuarterlyTheory: true,
      requireSmt: true,
      refineFromHtf: true,
    },
    defaultColors: {
      buy: '#089981',
      sell: '#F23645',
      sl: '#F23645',
      tp: '#26A69A',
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
