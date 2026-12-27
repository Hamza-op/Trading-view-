import { Candle, SymbolId, Timeframe } from '../../data/types';
import { calcATR, calcEMA } from '../calculations';
import { calcMsnrKeyLevels, MsnrKeyLevel, MsnrKeyLevelKind } from './msnrKeyLevels';
import { calcVolumeProfileAtBar, classifyPriceContext } from './volumeProfileNodes';
import { wasmCalcAlchemistEntries } from '../../engine/rustDataEngine';

export type AlchemistSession = 'ASIA' | 'LONDON' | 'NY_AM' | 'NY_PM';

export type AlchemistSessionPlay =
  | 'asia_sweep'
  | 'asia_fibo'
  | 'session_sweep'
  | 'micro_cycle'
  | 'all_session';

export function getSessionForUtcHour(utcHour: number): AlchemistSession {
  const h = ((utcHour % 24) + 24) % 24;
  if (h < 6) return 'ASIA';
  if (h < 12) return 'LONDON';
  if (h < 18) return 'NY_AM';
  return 'NY_PM';
}

function shortSessionLabel(session: AlchemistSession): string {
  switch (session) {
    case 'ASIA':
      return 'ASIA';
    case 'LONDON':
      return 'LDN';
    case 'NY_AM':
      return 'NY AM';
    case 'NY_PM':
      return 'NY PM';
  }
}

/**
 * Parent Higher-Timeframe mapping per Alchemist ISC 1.0 p. 16 ("Entry time frime"):
 *   D1 POI -> H4 / H1
 *   H4 POI -> M15 / M5
 *   H1 POI -> M5 / M1
 *   M15 POI -> M1
 */
export function getParentHtf(tf: Timeframe): Timeframe | null {
  switch (tf) {
    case '1m':
      return '15m';
    case '3m':
    case '5m':
      return '1H';
    case '15m':
    case '30m':
      return '4H';
    case '1H':
    case '4H':
      return '1D';
    case '1D':
    case '1W':
    case '1M':
      return null;
  }
}

export interface HtfPoiContext {
  timeframe: Timeframe;
  candles: Candle[];
}

export interface SmtPairConfig {
  twin: SymbolId;
  inverse: boolean;
  fallbackTwin?: SymbolId;
  fallbackInverse?: boolean;
}

/**
 * Correlated SMT Divergence pairs mapped to instruments available in the app.
 */
export function getSmtTwinConfig(symbol: SymbolId): SmtPairConfig | null {
  switch (symbol) {
    case 'OANDA:XAUUSD':
      return { twin: 'XAGUSD', inverse: false };
    case 'XAGUSD':
      return { twin: 'OANDA:XAUUSD', inverse: false };
    case 'USDCAD':
      return { twin: 'USDCHF', inverse: false };
    case 'USDCHF':
      return { twin: 'USDCAD', inverse: false };
    case 'EURUSD':
      return {
        twin: 'USDCHF',
        inverse: true,
        fallbackTwin: 'NZDUSD',
        fallbackInverse: false,
      };
    case 'NZDUSD':
      return { twin: 'EURUSD', inverse: false };
    case 'EURGBP':
      return { twin: 'EURUSD', inverse: false };
    case 'USDJPY':
      return { twin: 'USDCHF', inverse: false };
    case 'USTEC':
      return { twin: 'US500', inverse: false };
    case 'US500':
      return { twin: 'US30', inverse: false };
    case 'US30':
      return { twin: 'USTEC', inverse: false };
    case 'DE30':
      return { twin: 'UK100', inverse: false };
    case 'UK100':
      return { twin: 'DE30', inverse: false };
    case 'SPY':
      return { twin: 'VOO', inverse: false };
    case 'VOO':
      return { twin: 'DIA', inverse: false };
    case 'DIA':
      return { twin: 'SPY', inverse: false };
    case 'SAXO:XAUUSD':
      return { twin: 'SAXO:XAGUSD', inverse: false };
    case 'SAXO:XAGUSD':
      return { twin: 'SAXO:XAUUSD', inverse: false };
    case 'SAXO:USDCAD':
      return { twin: 'SAXO:USDCHF', inverse: false };
    case 'SAXO:USDCHF':
      return { twin: 'SAXO:USDCAD', inverse: false };
    case 'SAXO:EURUSD':
      return {
        twin: 'SAXO:GBPUSD',
        inverse: false,
        fallbackTwin: 'SAXO:USDCHF',
        fallbackInverse: true,
      };
    case 'SAXO:GBPUSD':
      return {
        twin: 'SAXO:EURUSD',
        inverse: false,
        fallbackTwin: 'SAXO:USDCHF',
        fallbackInverse: true,
      };
    case 'SAXO:AUDUSD':
      return { twin: 'SAXO:NZDUSD', inverse: false };
    case 'SAXO:NZDUSD':
      return { twin: 'SAXO:AUDUSD', inverse: false };
    case 'SAXO:EURGBP':
      return { twin: 'SAXO:EURUSD', inverse: false };
    case 'SAXO:USDJPY':
      return { twin: 'SAXO:USDCHF', inverse: false };
    case 'SAXO:NAS100':
      return { twin: 'SAXO:US500', inverse: false };
    case 'SAXO:US500':
      return { twin: 'SAXO:US30', inverse: false };
    case 'SAXO:US30':
      return { twin: 'SAXO:NAS100', inverse: false };
    case 'SAXO:DE40':
      return { twin: 'SAXO:UK100', inverse: false };
    case 'SAXO:UK100':
      return { twin: 'SAXO:DE40', inverse: false };
    default:
      return null;
  }
}

export interface SmtContext {
  twinSymbol: SymbolId;
  inverse: boolean;
  candles: Candle[];
}

export interface AlchemistEntrySignal {
  id: string;
  idx: number;
  time: number;
  side: 'buy' | 'sell';
  entryPrice: number;
  slPrice: number;
  tpPrice: number; // External Range Liquidity (ERL $) target
  rr: number;
  poiKind: MsnrKeyLevelKind;
  poiPrice: number;
  htfRefinedFrom?: Timeframe;
  hasInducement: boolean;
  session: AlchemistSession;
  sessionPlay: AlchemistSessionPlay;
  asiaPlay: 'asia_sweep' | 'asia_fibo' | 'killzone' | null;
  qtQuarter: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  qtModel: 'AMDX' | 'XAMD_REV' | 'AMDX_REV';
  hasSmt: boolean;
  smtTwinSymbol?: SymbolId;
  badge: string; // e.g. 'BUY · NY AM · 4H→15m OCL · Q3 · SMT · 1:4.2R'
}

export interface AlchemistEntriesResult {
  signals: AlchemistEntrySignal[];
  statusNote?: string;
}

export interface AlchemistEntriesOptions {
  symbol: SymbolId;
  timeframe?: Timeframe;
  swingLength?: number;
  minRR?: number;
  slAtrBuffer?: number;
  cooldownBars?: number;
  allowAsia?: boolean;
  allowLondon?: boolean;
  allowNewYorkAm?: boolean;
  allowNewYorkPm?: boolean;
  asiaStartUtc?: number;
  asiaEndUtc?: number;
  qtUtcOffset?: number;
  requireInducement?: boolean;
  /** Enforces session liquidity sweep / Asia Fibo / micro-cycle alignment (replaces legacy requireAsiaKillzone). */
  requireSessionSetup?: boolean;
  /** Legacy alias for requireSessionSetup. */
  requireAsiaKillzone?: boolean;
  requireQuarterlyTheory?: boolean;
  requireSmt?: boolean;
  refineFromHtf?: boolean;
  /** Enforces EMA 50/200 order-flow bias + POI on trend side (Combo B). */
  requireTrendBias?: boolean;
  /** Enforces Pin-Bar or Engulfing displacement confirmation within tapWindowBars (Combo B). */
  requireRejectionConfirm?: boolean;
  /** Bars after initial POI tap to wait for confirmation candle (default 2 when requireRejectionConfirm is true, else 0). */
  tapWindowBars?: number;
  /** Maximum retracement fraction inside leg for BUY discount / SELL premium (accepts 0..1 or 1..100%). */
  discountMax?: number;
  /** Minimum SL distance in ATR multiples to avoid spread stop-outs. */
  minRiskAtr?: number;
  /** Maximum SL distance in ATR multiples to skip overextended setups. */
  maxRiskAtr?: number;
  /** Optional causal Volume Profile filter: skips entries inside HVN / POC balance chop zones (default false). */
  avoidHvnChop?: boolean;
  /** Fixed take-profit R multiple (0 = ERL leg high/low target). */
  targetRR?: number;
  showSessionTag?: boolean;
  smtContext?: SmtContext | null;
  htfContext?: HtfPoiContext | null;
}

function shortPoiLabel(kind: MsnrKeyLevelKind): string {
  switch (kind) {
    case 'QM_BULL':
    case 'QM_BEAR':
      return 'QM';
    case 'GAP_BULL':
    case 'GAP_BEAR':
      return 'GAP';
    case 'OB_BULL':
    case 'OB_BEAR':
      return 'OB';
    case 'OCL_BULL':
    case 'OCL_BEAR':
      return 'OCL';
    case 'RBS':
      return 'RBS';
    case 'SBR':
      return 'SBR';
    case 'R':
      return 'R';
    case 'S':
      return 'S';
  }
}

function isUtcHourInRange(hour: number, startHour: number, endHour: number): boolean {
  const s = ((Math.floor(startHour) % 24) + 24) % 24;
  const e = ((Math.floor(endHour) % 24) + 24) % 24;
  if (s === e) return false;
  if (s < e) return hour >= s && hour < e;
  return hour >= s || hour < e;
}

function getQtInfo(tsSec: number, utcOffsetHours: number): {
  localDay: number;
  quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  quarterNum: 1 | 2 | 3 | 4;
  microNum: 1 | 2 | 3 | 4;
} {
  const localSec = tsSec + utcOffsetHours * 3600;
  const localDay = Math.floor(localSec / 86400);
  const secInDay = ((localSec % 86400) + 86400) % 86400;
  const hour = secInDay / 3600;
  const quarterNum = (Math.floor(hour / 6) + 1) as 1 | 2 | 3 | 4;
  const secInQuarter = secInDay % 21600;
  const microNum = (Math.floor(secInQuarter / 5400) + 1) as 1 | 2 | 3 | 4;
  return {
    localDay,
    quarter: `Q${quarterNum}` as 'Q1' | 'Q2' | 'Q3' | 'Q4',
    quarterNum,
    microNum,
  };
}

function findNearestIndex(bars: Candle[], ts: number, maxTolSec: number): number {
  if (bars.length === 0) return -1;
  let lo = 0;
  let hi = bars.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (bars[mid].time === ts) return mid;
    if (bars[mid].time < ts) lo = mid + 1;
    else hi = mid - 1;
  }
  const candA = lo < bars.length ? lo : -1;
  const candB = hi >= 0 ? hi : -1;
  let best = -1;
  let bestDiff = Infinity;
  for (const c of [candA, candB]) {
    if (c < 0) continue;
    const diff = Math.abs(bars[c].time - ts);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = c;
    }
  }
  return bestDiff <= maxTolSec ? best : -1;
}

function getTwinExtreme(
  bars: Candle[],
  ts: number,
  maxTolSec: number,
  mode: 'high' | 'low'
): number | null {
  const idx = findNearestIndex(bars, ts, maxTolSec);
  if (idx < 0) return null;
  let ext = mode === 'high' ? bars[idx].high : bars[idx].low;
  for (const d of [-1, 1]) {
    const k = idx + d;
    if (k < 0 || k >= bars.length) continue;
    if (Math.abs(bars[k].time - ts) > maxTolSec * 1.5) continue;
    if (mode === 'high' && bars[k].high > ext) ext = bars[k].high;
    if (mode === 'low' && bars[k].low < ext) ext = bars[k].low;
  }
  return ext;
}

/**
 * Strictly causal, **All-Session** Alchemist ISC 1.0 Entry Points engine.
 * Evaluates across ASIA, LONDON, NY_AM, and NY_PM (each toggleable):
 *   1. SMC × LIT × MSNR (LS -> BO -> Inducement sweep -> FIRST fresh valid MSNR POI tap)
 *   2. Session Liquidity Setup (Asia sweep/Fibo, prior-session High/Low sweep, or 90m micro-cycle)
 *   3. Quarterly Theory (Daily Q2/Q3 AMDX, 3-quarter XAMD/AMDX reversals, or 90m micro q2/q3 in Asia/NY PM)
 *   4. SMT Divergence against correlated twin asset
 */
export function calcAlchemistEntries(
  candles: Candle[],
  options: AlchemistEntriesOptions
): AlchemistEntriesResult {
  const n = candles.length;
  if (n < 16) return { signals: [] };

  const swingLen = Math.max(1, Math.min(8, Math.round(options.swingLength ?? 3)));
  const minRR = Math.max(1.0, Math.min(20.0, Number(options.minRR ?? 2.0)));
  const slAtrBuffer = Math.max(0, Math.min(2.0, Number(options.slAtrBuffer ?? 0.15)));
  const cooldownBars = Math.max(1, Math.min(50, Math.round(options.cooldownBars ?? 5)));
  const allowAsia = options.allowAsia !== false;
  const allowLondon = options.allowLondon !== false;
  const allowNewYorkAm = options.allowNewYorkAm !== false;
  const allowNewYorkPm = options.allowNewYorkPm !== false;
  const asiaStartUtc = Number(options.asiaStartUtc ?? 0);
  const asiaEndUtc = Number(options.asiaEndUtc ?? 5);
  const qtUtcOffset = Number(options.qtUtcOffset ?? -4);
  const requireInducement = options.requireInducement !== false;
  const requireSessionSetup =
    options.requireSessionSetup !== undefined
      ? Boolean(options.requireSessionSetup)
      : options.requireAsiaKillzone !== false;
  const requireQuarterlyTheory = options.requireQuarterlyTheory !== false;
  const requireSmt = options.requireSmt !== false;
  const refineFromHtf = options.refineFromHtf !== false;
  const requireTrendBias = Boolean(options.requireTrendBias);
  const requireRejectionConfirm = Boolean(options.requireRejectionConfirm);
  const tapWindowBars = Math.max(
    0,
    Math.min(6, Math.round(options.tapWindowBars ?? (requireRejectionConfirm ? 2 : 0)))
  );
  const rawDisc = Number(options.discountMax ?? 1.0);
  const discountMax = Math.max(
    0.2,
    Math.min(1.0, rawDisc > 1 ? rawDisc / 100 : rawDisc)
  );
  const minRiskAtr = Math.max(0, Math.min(5.0, Number(options.minRiskAtr ?? 0)));
  const maxRiskAtr = Math.max(1.0, Math.min(99.0, Number(options.maxRiskAtr ?? 99)));
  const avoidHvnChop = Boolean(options.avoidHvnChop);
  const targetRR = Math.max(0, Math.min(20.0, Number(options.targetRR ?? 0)));
  const showSessionTag = options.showSessionTag !== false;
  const smtContext = options.smtContext ?? null;
  const htfContext = options.htfContext ?? null;
  const activeTimeframe = options.timeframe;

  const vpCacheByBar = new Map<number, ReturnType<typeof calcVolumeProfileAtBar>>();
  const isBlockedByHvnChop = (barIdx: number, entryPrice: number, atrVal: number): boolean => {
    if (!avoidHvnChop) return false;
    let vp = vpCacheByBar.get(barIdx);
    if (vp === undefined) {
      vp = calcVolumeProfileAtBar(candles, barIdx, { mode: 'rolling', lookbackBars: 120, bins: 64 });
      vpCacheByBar.set(barIdx, vp);
    }
    if (!vp) return false;
    return classifyPriceContext(entryPrice, vp, atrVal).context === 'HVN_CHOP';
  };

  const isSessionAllowed = (session: AlchemistSession): boolean => {
    switch (session) {
      case 'ASIA':
        return allowAsia;
      case 'LONDON':
        return allowLondon;
      case 'NY_AM':
        return allowNewYorkAm;
      case 'NY_PM':
        return allowNewYorkPm;
    }
  };

  if (requireSmt) {
    const twinCfg = getSmtTwinConfig(options.symbol);
    if (!twinCfg) {
      return {
        signals: [],
        statusNote: `No SMT twin mapped for ${options.symbol}`,
      };
    }
    if (!smtContext || smtContext.candles.length < 10) {
      return {
        signals: [],
        statusNote: `Waiting for SMT twin (${twinCfg.twin}) data`,
      };
    }
  }

  const wasmSignals = wasmCalcAlchemistEntries(candles, {
    swingLen,
    minRR,
    targetRR,
    slAtrBuffer,
    minRiskAtr,
    maxRiskAtr,
    discountMax,
    cooldownBars,
    tapWindowBars,
    asiaStartUtc,
    asiaEndUtc,
    qtUtcOffset,
    allowAsia,
    allowLondon,
    allowNewYorkAm,
    allowNewYorkPm,
    requireInducement,
    requireSessionSetup,
    requireQuarterlyTheory,
    requireSmt,
    refineFromHtf,
    requireTrendBias,
    requireRejectionConfirm,
    avoidHvnChop,
    showSessionTag,
    timeframe: activeTimeframe,
    smtCandles: smtContext?.candles ?? null,
    smtInverse: Boolean(smtContext?.inverse),
    smtTwinSymbol: smtContext?.twinSymbol,
    htfCandles: htfContext?.candles ?? null,
    htfTimeframe: htfContext?.timeframe,
  });
  if (wasmSignals) {
    return { signals: wasmSignals as AlchemistEntrySignal[] };
  }

  let barStepSec = 900;
  if (n >= 2) {
    const diffs: number[] = [];
    for (let i = Math.max(1, n - 12); i < n; i++) {
      const d = candles[i].time - candles[i - 1].time;
      if (d > 0) diffs.push(d);
    }
    if (diffs.length > 0) {
      diffs.sort((a, b) => a - b);
      barStepSec = diffs[Math.floor(diffs.length / 2)];
    }
  }
  const smtTolSec = Math.max(60, barStepSec);

  const atrArr = calcATR(candles, Math.min(14, Math.max(2, n - 2)));
  let avgRange = 0;
  const rStart = Math.max(0, n - 60);
  for (let i = rStart; i < n; i++) avgRange += Math.max(0, candles[i].high - candles[i].low);
  avgRange = Math.max(avgRange / Math.max(1, n - rStart), 1e-9);
  const getAtr = (idx: number): number => {
    const v = atrArr[idx];
    return v != null && Number.isFinite(v) && v > 0 ? v : avgRange;
  };

  // Precompute all MSNR levels including historical lifecycle so bar `i` evaluates fresh causal taps only
  const msnrLevels: MsnrKeyLevel[] = calcMsnrKeyLevels(candles, {
    swingLength: Math.max(2, swingLen),
    maxLevels: 80,
    showSR: true,
    showFlip: true,
    showOcl: true,
    showQm: true,
    showStrongOb: true,
    includeHistorical: true,
  });
  const lvlByConfirmIdx = new Map<number, MsnrKeyLevel[]>();
  for (const lv of msnrLevels) {
    const arr = lvlByConfirmIdx.get(lv.confirmIdx);
    if (arr) arr.push(lv);
    else lvlByConfirmIdx.set(lv.confirmIdx, [lv]);
  }
  const closes = requireTrendBias ? candles.map((b) => b.close) : [];
  const ema50 = requireTrendBias ? calcEMA(closes, Math.min(50, Math.max(5, Math.floor(n / 3)))) : [];
  const ema200 = requireTrendBias && n >= 205 ? calcEMA(closes, 200) : [];

  // Parent HTF MSNR levels for HTF -> LTF refinement (book p. 16)
  const hasHtfContext = Boolean(htfContext && htfContext.candles.length >= 10);
  const htfLevels: MsnrKeyLevel[] = hasHtfContext
    ? calcMsnrKeyLevels(htfContext!.candles, {
        swingLength: Math.max(2, swingLen),
        maxLevels: 40,
        showSR: true,
        showFlip: true,
        showOcl: true,
        showQm: true,
        showStrongOb: true,
        includeHistorical: true,
      })
    : [];
  let htfAvgAtr = 0;
  if (hasHtfContext) {
    const hCandles = htfContext!.candles;
    const hAtrArr = calcATR(hCandles, Math.min(14, Math.max(2, hCandles.length - 2)));
    const valid = hAtrArr.filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
    if (valid.length > 0) {
      htfAvgAtr = valid[valid.length - 1];
    } else {
      for (const hc of hCandles) htfAvgAtr += Math.max(0, hc.high - hc.low);
      htfAvgAtr = Math.max(htfAvgAtr / Math.max(1, hCandles.length), 1e-9);
    }
  }

  const checkHtfRefinement = (
    side: 'buy' | 'sell',
    poiPrice: number,
    curTime: number
  ): Timeframe | undefined => {
    if (!hasHtfContext || !htfContext) return undefined;
    const tol = htfAvgAtr * 1.25;
    const hCandles = htfContext.candles;
    const sideDir = side === 'buy' ? 'bull' : 'bear';
    const matched = htfLevels.some((lv) => {
      if (lv.side !== sideDir) return false;
      if (lv.confirmTime > curTime) return false;
      if (lv.invalidated && lv.invalidatedIdx != null) {
        const invTime = hCandles[lv.invalidatedIdx]?.time;
        if (invTime != null && invTime < curTime) return false;
      }
      return Math.abs(lv.price - poiPrice) <= tol;
    });
    return matched ? htfContext.timeframe : undefined;
  };

  interface AsiaRangeState {
    high: number;
    low: number;
    hasBars: boolean;
    sweptHigh: boolean;
    sweptLow: boolean;
    brokeHigh: boolean;
    brokeLow: boolean;
  }
  const asiaByDay = new Map<number, AsiaRangeState>();

  // Track rolling session highs/lows so EVERY session (ASIA, LONDON, NY_AM, NY_PM) tracks prior-session liquidity sweeps
  let curSessionKey = '';
  let curSessHigh = -Infinity;
  let curSessLow = Infinity;
  let prevSessHigh: number | null = null;
  let prevSessLow: number | null = null;
  let sweptPrevSessHigh = false;
  let sweptPrevSessLow = false;

  const quarterStats = new Map<string, { open: number; close: number; dir: 'bull' | 'bear' }>();

  interface Swing {
    idx: number;
    confirmIdx: number;
    time: number;
    price: number;
    isHigh: boolean;
  }
  const swingHighs: Swing[] = [];
  const swingLows: Swing[] = [];

  let bullBoIdx = -1;
  let bullLegLow: number | null = null;
  let bullLegHigh: number | null = null;
  let bullIdm: Swing | null = null;
  let bullIdmSweptIdx = -1;

  let bearBoIdx = -1;
  let bearLegHigh: number | null = null;
  let bearLegLow: number | null = null;
  let bearIdm: Swing | null = null;
  let bearIdmSweptIdx = -1;

  const activeLvls: MsnrKeyLevel[] = [];
  const recentBullTaps = new Map<string, { poi: MsnrKeyLevel; tapIdx: number; tapExtreme: number }>();
  const recentBearTaps = new Map<string, { poi: MsnrKeyLevel; tapIdx: number; tapExtreme: number }>();
  const usedPoiIds = new Set<string>();
  const lastSignalIdxBySide = { buy: -999, sell: -999 };
  const signals: AlchemistEntrySignal[] = [];

  const checkSmt = (side: 'buy' | 'sell', curIdx: number, curTime: number): boolean => {
    if (!smtContext || smtContext.candles.length < 10) return false;
    const twins = smtContext.candles;
    const list = side === 'buy' ? swingLows : swingHighs;

    let p2Idx = curIdx;
    let p2Price = side === 'buy' ? candles[curIdx].low : candles[curIdx].high;
    const winStart = Math.max(0, curIdx - 3);
    for (let k = winStart; k < curIdx; k++) {
      if (side === 'buy' && candles[k].low < p2Price) {
        p2Price = candles[k].low;
        p2Idx = k;
      } else if (side === 'sell' && candles[k].high > p2Price) {
        p2Price = candles[k].high;
        p2Idx = k;
      }
    }
    const p2Time = p2Idx === curIdx ? curTime : candles[p2Idx].time;

    const candidates = list.filter((s) => p2Idx - s.idx <= 80 && s.idx < p2Idx);
    if (candidates.length === 0) return false;

    for (let s = candidates.length - 1; s >= Math.max(0, candidates.length - 4); s--) {
      const sw = candidates[s];
      if (p2Idx - sw.idx < 2) continue;
      const p1Time = sw.time;
      const p1Price = sw.price;

      if (!smtContext.inverse) {
        const mode = side === 'buy' ? 'low' : 'high';
        const t1 = getTwinExtreme(twins, p1Time, smtTolSec, mode);
        const t2 = getTwinExtreme(twins, p2Time, smtTolSec, mode);
        if (t1 == null || t2 == null) continue;
        if (
          side === 'buy' &&
          ((p2Price < p1Price && t2 > t1) || (p2Price > p1Price && t2 < t1))
        ) {
          return true;
        }
        if (
          side === 'sell' &&
          ((p2Price > p1Price && t2 < t1) || (p2Price < p1Price && t2 > t1))
        ) {
          return true;
        }
      } else {
        const mode = side === 'buy' ? 'high' : 'low';
        const t1 = getTwinExtreme(twins, p1Time, smtTolSec, mode);
        const t2 = getTwinExtreme(twins, p2Time, smtTolSec, mode);
        if (t1 == null || t2 == null) continue;
        if (
          side === 'buy' &&
          ((p2Price < p1Price && t2 < t1) || (p2Price > p1Price && t2 > t1))
        ) {
          return true;
        }
        if (
          side === 'sell' &&
          ((p2Price > p1Price && t2 > t1) || (p2Price < p1Price && t2 < t1))
        ) {
          return true;
        }
      }
    }
    return false;
  };

  const getQtApproval = (
    ts: number,
    side: 'buy' | 'sell',
    session: AlchemistSession
  ): { ok: boolean; quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4'; model: 'AMDX' | 'XAMD_REV' | 'AMDX_REV' } => {
    const qt = getQtInfo(ts, qtUtcOffset);
    const oppositeDir = side === 'buy' ? 'bear' : 'bull';

    // XAMD 3-quarter exhaustion reversal (prior Q4, Q1, Q2 all opposite -> reverse in Q3)
    if (qt.quarterNum === 3) {
      const q4Prev = quarterStats.get(`${qt.localDay - 1}:4`);
      const q1 = quarterStats.get(`${qt.localDay}:1`);
      const q2 = quarterStats.get(`${qt.localDay}:2`);
      if (q4Prev?.dir === oppositeDir && q1?.dir === oppositeDir && q2?.dir === oppositeDir) {
        return { ok: true, quarter: qt.quarter, model: 'XAMD_REV' };
      }
    }

    // AMDX 3-quarter exhaustion reversal (Q1, Q2, Q3 all opposite -> reverse in Q4)
    if (qt.quarterNum === 4) {
      const q1 = quarterStats.get(`${qt.localDay}:1`);
      const q2 = quarterStats.get(`${qt.localDay}:2`);
      const q3 = quarterStats.get(`${qt.localDay}:3`);
      if (q1?.dir === oppositeDir && q2?.dir === oppositeDir && q3?.dir === oppositeDir) {
        return { ok: true, quarter: qt.quarter, model: 'AMDX_REV' };
      }
    }

    // Classic AMDX: Daily Q2 (Manipulation) or Q3 (Distribution)
    if (qt.quarterNum === 2 || qt.quarterNum === 3) {
      return { ok: true, quarter: qt.quarter, model: 'AMDX' };
    }

    // All-session micro-cycle support (book p. 35): in ASIA / NY_PM allow 90-min q2/q3 windows
    if ((session === 'ASIA' || session === 'NY_PM') && (qt.microNum === 2 || qt.microNum === 3)) {
      return { ok: true, quarter: qt.quarter, model: 'AMDX' };
    }

    return { ok: false, quarter: qt.quarter, model: 'AMDX' };
  };

  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const newLvls = lvlByConfirmIdx.get(i);
    if (newLvls) {
      for (const lv of newLvls) activeLvls.push(lv);
    }
    const utcDay = Math.floor(c.time / 86400);
    const utcHour = (((c.time % 86400) + 86400) % 86400) / 3600;
    const session = getSessionForUtcHour(utcHour);

    // 0. Roll over previous completed session High/Low
    const sessKey = `${utcDay}:${session}`;
    if (sessKey !== curSessionKey) {
      if (curSessionKey !== '' && curSessHigh > -Infinity && curSessLow < Infinity) {
        prevSessHigh = curSessHigh;
        prevSessLow = curSessLow;
      }
      curSessionKey = sessKey;
      curSessHigh = c.high;
      curSessLow = c.low;
      sweptPrevSessHigh = false;
      sweptPrevSessLow = false;
    } else {
      if (c.high > curSessHigh) curSessHigh = c.high;
      if (c.low < curSessLow) curSessLow = c.low;
    }
    if (prevSessHigh != null && c.high > prevSessHigh) sweptPrevSessHigh = true;
    if (prevSessLow != null && c.low < prevSessLow) sweptPrevSessLow = true;

    // 1. Update Quarterly Theory running stats (strictly causal)
    const qtCur = getQtInfo(c.time, qtUtcOffset);
    const qKey = `${qtCur.localDay}:${qtCur.quarterNum}`;
    const existingQ = quarterStats.get(qKey);
    if (!existingQ) {
      quarterStats.set(qKey, {
        open: c.open,
        close: c.close,
        dir: c.close >= c.open ? 'bull' : 'bear',
      });
    } else {
      existingQ.close = c.close;
      existingQ.dir = existingQ.close >= existingQ.open ? 'bull' : 'bear';
    }

    // 2. Update Asia Range state for today
    let asia = asiaByDay.get(utcDay);
    if (!asia) {
      asia = {
        high: -Infinity,
        low: Infinity,
        hasBars: false,
        sweptHigh: false,
        sweptLow: false,
        brokeHigh: false,
        brokeLow: false,
      };
      asiaByDay.set(utcDay, asia);
    }
    if (isUtcHourInRange(utcHour, asiaStartUtc, asiaEndUtc)) {
      if (c.high > asia.high) asia.high = c.high;
      if (c.low < asia.low) asia.low = c.low;
      asia.hasBars = true;
    } else if (asia.hasBars) {
      if (c.high > asia.high) asia.sweptHigh = true;
      if (c.low < asia.low) asia.sweptLow = true;
      if (c.close > asia.high) asia.brokeHigh = true;
      if (c.close < asia.low) asia.brokeLow = true;
    }

    // 3. Confirm swing pivot at idx = i - swingLen (zero lookahead)
    const pIdx = i - swingLen;
    if (pIdx >= swingLen) {
      const pBar = candles[pIdx];
      let isH = true;
      let isL = true;
      for (let k = pIdx - swingLen; k <= pIdx + swingLen; k++) {
        if (k === pIdx) continue;
        if (k < pIdx ? candles[k].high > pBar.high : candles[k].high >= pBar.high) isH = false;
        if (k < pIdx ? candles[k].low < pBar.low : candles[k].low <= pBar.low) isL = false;
      }
      if (isH) {
        const sw: Swing = {
          idx: pIdx,
          confirmIdx: i,
          time: pBar.time,
          price: pBar.high,
          isHigh: true,
        };
        swingHighs.push(sw);
        if (bearBoIdx >= 0 && pIdx > bearBoIdx && (bearLegHigh == null || sw.price < bearLegHigh)) {
          bearIdm = sw;
        }
      }
      if (isL) {
        const sw: Swing = {
          idx: pIdx,
          confirmIdx: i,
          time: pBar.time,
          price: pBar.low,
          isHigh: false,
        };
        swingLows.push(sw);
        if (bullBoIdx >= 0 && pIdx > bullBoIdx && (bullLegLow == null || sw.price > bullLegLow)) {
          bullIdm = sw;
        }
      }
    }

    // 4. Detect Bullish / Bearish BO (Break of Structure)
    const lastSH = swingHighs.length > 0 ? swingHighs[swingHighs.length - 1] : null;
    const lastSL = swingLows.length > 0 ? swingLows[swingLows.length - 1] : null;

    if (lastSH && lastSH.idx < i && c.close > lastSH.price && bullBoIdx < lastSH.confirmIdx) {
      let originLow = Infinity;
      if (lastSL && lastSL.idx < i) {
        originLow = lastSL.price;
      } else {
        for (let k = Math.max(0, lastSH.idx); k <= i; k++) {
          if (candles[k].low < originLow) originLow = candles[k].low;
        }
      }
      bullBoIdx = i;
      bullLegLow = originLow;
      bullLegHigh = c.high;
      bullIdm = null;
      bullIdmSweptIdx = -1;
    } else if (bullBoIdx >= 0 && bullLegHigh != null && c.high > bullLegHigh) {
      bullLegHigh = c.high;
    }

    if (lastSL && lastSL.idx < i && c.close < lastSL.price && bearBoIdx < lastSL.confirmIdx) {
      let originHigh = -Infinity;
      if (lastSH && lastSH.idx < i) {
        originHigh = lastSH.price;
      } else {
        for (let k = Math.max(0, lastSL.idx); k <= i; k++) {
          if (candles[k].high > originHigh) originHigh = candles[k].high;
        }
      }
      bearBoIdx = i;
      bearLegHigh = originHigh;
      bearLegLow = c.low;
      bearIdm = null;
      bearIdmSweptIdx = -1;
    } else if (bearBoIdx >= 0 && bearLegLow != null && c.low < bearLegLow) {
      bearLegLow = c.low;
    }

    if (bullIdm && c.low < bullIdm.price && bullIdmSweptIdx < bullIdm.confirmIdx) {
      bullIdmSweptIdx = i;
    }
    if (bearIdm && c.high > bearIdm.price && bearIdmSweptIdx < bearIdm.confirmIdx) {
      bearIdmSweptIdx = i;
    }

    if (i < swingLen * 2 + 4) continue;
    const atrVal = getAtr(i);
    const tapTol = atrVal * 0.15;

    for (let k = activeLvls.length - 1; k >= 0; k--) {
      const lv = activeLvls[k];
      if (
        usedPoiIds.has(lv.id) ||
        (lv.invalidatedIdx != null && lv.invalidatedIdx <= i) ||
        (lv.firstTapIdx != null && lv.firstTapIdx < i)
      ) {
        activeLvls.splice(k, 1);
        continue;
      }
      if (lv.side === 'bull' && c.low <= lv.zoneTop + tapTol && c.close >= lv.invalidationPrice) {
        if (!recentBullTaps.has(lv.id)) {
          recentBullTaps.set(lv.id, { poi: lv, tapIdx: i, tapExtreme: c.low });
        }
      }
      if (lv.side === 'bear' && c.high >= lv.zoneBottom - tapTol && c.close <= lv.invalidationPrice) {
        if (!recentBearTaps.has(lv.id)) {
          recentBearTaps.set(lv.id, { poi: lv, tapIdx: i, tapExtreme: c.high });
        }
      }
    }

    for (const [id, t] of recentBullTaps) {
      if (i - t.tapIdx > tapWindowBars || c.close < t.poi.invalidationPrice) {
        recentBullTaps.delete(id);
      } else {
        t.tapExtreme = Math.min(t.tapExtreme, c.low);
      }
    }
    for (const [id, t] of recentBearTaps) {
      if (i - t.tapIdx > tapWindowBars || c.close > t.poi.invalidationPrice) {
        recentBearTaps.delete(id);
      } else {
        t.tapExtreme = Math.max(t.tapExtreme, c.high);
      }
    }

    if (!isSessionAllowed(session)) continue;

    // Helper: All-session liquidity play check
    const evalSessionPlay = (
      side: 'buy' | 'sell',
      poiPrice: number,
      qtModel: 'AMDX' | 'XAMD_REV' | 'AMDX_REV'
    ): AlchemistSessionPlay | null => {
      if (!requireSessionSetup) return 'all_session';

      // Asia sweep / Asia 0.33-0.50 Fibo (available after Asia range forms)
      if (asia && asia.hasBars && asia.high > asia.low && !isUtcHourInRange(utcHour, asiaStartUtc, asiaEndUtc)) {
        if (side === 'buy' && asia.sweptLow) return 'asia_sweep';
        if (side === 'sell' && asia.sweptHigh) return 'asia_sweep';
        const range = asia.high - asia.low;
        if (side === 'buy' && asia.brokeHigh) {
          const retrace = (poiPrice - asia.low) / range;
          if (retrace >= 0.3 && retrace <= 0.55) return 'asia_fibo';
        }
        if (side === 'sell' && asia.brokeLow) {
          const retrace = (asia.high - poiPrice) / range;
          if (retrace >= 0.3 && retrace <= 0.55) return 'asia_fibo';
        }
      }

      // Prior-session High/Low sweep (works across ASIA, LONDON, NY_AM, and NY_PM)
      if (side === 'buy' && sweptPrevSessLow) return 'session_sweep';
      if (side === 'sell' && sweptPrevSessHigh) return 'session_sweep';

      // In ASIA or NY_PM, allow valid 90-min micro-cycle q2/q3 or AMDX exhaustion reversal
      if (session === 'ASIA' || session === 'NY_PM') {
        if (qtModel === 'AMDX_REV' || qtCur.microNum === 2 || qtCur.microNum === 3) {
          return 'micro_cycle';
        }
      }

      return null;
    };

    const formatBadge = (
      sideLabel: 'BUY' | 'SELL',
      poi: MsnrKeyLevel,
      htfRefinedFrom: Timeframe | undefined,
      qtQuarter: 'Q1' | 'Q2' | 'Q3' | 'Q4',
      hasSmt: boolean,
      rr: number
    ): string => {
      const poiTag = htfRefinedFrom
        ? `${htfRefinedFrom}→${activeTimeframe ?? ''} ${shortPoiLabel(poi.kind)}`.replace('→ ', ' ')
        : shortPoiLabel(poi.kind);
      const parts: string[] = [sideLabel];
      if (showSessionTag) parts.push(shortSessionLabel(session));
      parts.push(poiTag);
      if (requireQuarterlyTheory) parts.push(qtQuarter);
      if (hasSmt) parts.push('SMT');
      parts.push(`1:${rr.toFixed(1)}R`);
      return parts.join(' · ');
    };

    const prevBar = candles[i - 1];
    const cRng = Math.max(1e-9, c.high - c.low);
    const cBody = Math.abs(c.close - c.open);
    const emaF = requireTrendBias ? ema50[i] : null;
    const emaS = requireTrendBias ? ema200[i] : null;
    const effectiveMinRR = targetRR > 0 ? Math.min(minRR, targetRR) : minRR;

    const checkTrendBias = (side: 'buy' | 'sell', poiPrice: number): boolean => {
      if (!requireTrendBias) return true;
      if (emaF == null) return false;
      if (emaS == null) {
        return side === 'buy'
          ? c.close > emaF && poiPrice >= emaF - atrVal
          : c.close < emaF && poiPrice <= emaF + atrVal;
      }
      return side === 'buy'
        ? emaF > emaS && c.close > emaS && poiPrice >= emaS - atrVal
        : emaF < emaS && c.close < emaS && poiPrice <= emaS + atrVal;
    };

    const checkRejection = (side: 'buy' | 'sell', poiPrice: number): boolean => {
      if (!requireRejectionConfirm) {
        return side === 'buy'
          ? c.close > c.open || c.close >= poiPrice
          : c.close < c.open || c.close <= poiPrice;
      }
      if (side === 'buy') {
        const isPin =
          (Math.min(c.open, c.close) - c.low) / cRng >= 0.45 && c.close >= c.open;
        const isEng =
          c.close > c.open &&
          c.close > Math.max(prevBar.open, prevBar.close) &&
          cBody >= atrVal * 0.3;
        return isPin || isEng;
      }
      const isPin =
        (c.high - Math.max(c.open, c.close)) / cRng >= 0.45 && c.close <= c.open;
      const isEng =
        c.close < c.open &&
        c.close < Math.min(prevBar.open, prevBar.close) &&
        cBody >= atrVal * 0.3;
      return isPin || isEng;
    };

    // ------------------------------------------------------------------------
    // Evaluate BUY Entry (first fresh valid tap of unused MSNR POI only!)
    // ------------------------------------------------------------------------
    if (
      bullBoIdx >= 0 &&
      bullLegLow != null &&
      bullLegHigh != null &&
      i - lastSignalIdxBySide.buy >= cooldownBars
    ) {
      const legRange = bullLegHigh - bullLegLow;
      for (const [tapId, tap] of recentBullTaps) {
        const poi = tap.poi;
        if (usedPoiIds.has(tapId)) continue;
        if (poi.price < bullLegLow - atrVal * 0.5 || poi.price >= bullLegHigh) continue;
        if (discountMax < 1 && legRange > 0 && (poi.price - bullLegLow) / legRange > discountMax) {
          continue;
        }

        const hasIdm =
          bullIdm != null &&
          bullIdm.price > poi.price &&
          bullIdmSweptIdx >= 0 &&
          i - bullIdmSweptIdx <= 24;
        if (requireInducement && !hasIdm) continue;
        if (!checkTrendBias('buy', poi.price)) continue;
        if (!checkRejection('buy', poi.price)) continue;

        const qtRes = getQtApproval(c.time, 'buy', session);
        if (requireQuarterlyTheory && !qtRes.ok) continue;

        const sessionPlay = evalSessionPlay('buy', poi.price, qtRes.model);
        if (requireSessionSetup && !sessionPlay) continue;

        const hasSmt = checkSmt('buy', i, c.time);
        if (requireSmt && !hasSmt) continue;

        const htfRefinedFrom = checkHtfRefinement('buy', poi.price, c.time);
        if (refineFromHtf && hasHtfContext && !htfRefinedFrom) continue;

        const entryPrice = c.close;
        if (isBlockedByHvnChop(i, entryPrice, atrVal)) continue;
        const rawSl = Math.min(poi.invalidationPrice, tap.tapExtreme) - atrVal * slAtrBuffer;
        const slPrice = minRiskAtr > 0 ? Math.min(rawSl, entryPrice - atrVal * minRiskAtr) : rawSl;
        const risk = entryPrice - slPrice;
        if (risk <= 0 || risk > atrVal * maxRiskAtr) continue;

        const tpPrice =
          targetRR > 0
            ? entryPrice + risk * targetRR
            : asia && asia.hasBars && sessionPlay === 'asia_sweep' && asia.high > entryPrice
            ? Math.max(bullLegHigh, asia.high)
            : bullLegHigh;
        const reward = tpPrice - entryPrice;
        if (reward <= 0) continue;
        const rr = reward / risk;
        if (rr < effectiveMinRR) continue;

        const asiaPlay: 'asia_sweep' | 'asia_fibo' | 'killzone' | null =
          sessionPlay === 'asia_sweep'
            ? 'asia_sweep'
            : sessionPlay === 'asia_fibo'
            ? 'asia_fibo'
            : 'killzone';

        signals.push({
          id: `ALCH_BUY_${i}_${poi.id}`,
          idx: i,
          time: c.time,
          side: 'buy',
          entryPrice,
          slPrice,
          tpPrice,
          rr,
          poiKind: poi.kind,
          poiPrice: poi.price,
          htfRefinedFrom,
          hasInducement: hasIdm,
          session,
          sessionPlay: sessionPlay ?? 'all_session',
          asiaPlay,
          qtQuarter: qtRes.quarter,
          qtModel: qtRes.model,
          hasSmt,
          smtTwinSymbol: hasSmt ? smtContext?.twinSymbol : undefined,
          badge: formatBadge('BUY', poi, htfRefinedFrom, qtRes.quarter, hasSmt, rr),
        });
        usedPoiIds.add(tapId);
        recentBullTaps.delete(tapId);
        lastSignalIdxBySide.buy = i;
        break;
      }
    }

    // ------------------------------------------------------------------------
    // Evaluate SELL Entry (first fresh valid tap of unused MSNR POI only!)
    // ------------------------------------------------------------------------
    if (
      bearBoIdx >= 0 &&
      bearLegHigh != null &&
      bearLegLow != null &&
      i - lastSignalIdxBySide.sell >= cooldownBars
    ) {
      const legRange = bearLegHigh - bearLegLow;
      for (const [tapId, tap] of recentBearTaps) {
        const poi = tap.poi;
        if (usedPoiIds.has(tapId)) continue;
        if (poi.price > bearLegHigh + atrVal * 0.5 || poi.price <= bearLegLow) continue;
        if (discountMax < 1 && legRange > 0 && (bearLegHigh - poi.price) / legRange > discountMax) {
          continue;
        }

        const hasIdm =
          bearIdm != null &&
          bearIdm.price < poi.price &&
          bearIdmSweptIdx >= 0 &&
          i - bearIdmSweptIdx <= 24;
        if (requireInducement && !hasIdm) continue;
        if (!checkTrendBias('sell', poi.price)) continue;
        if (!checkRejection('sell', poi.price)) continue;

        const qtRes = getQtApproval(c.time, 'sell', session);
        if (requireQuarterlyTheory && !qtRes.ok) continue;

        const sessionPlay = evalSessionPlay('sell', poi.price, qtRes.model);
        if (requireSessionSetup && !sessionPlay) continue;

        const hasSmt = checkSmt('sell', i, c.time);
        if (requireSmt && !hasSmt) continue;

        const htfRefinedFrom = checkHtfRefinement('sell', poi.price, c.time);
        if (refineFromHtf && hasHtfContext && !htfRefinedFrom) continue;

        const entryPrice = c.close;
        if (isBlockedByHvnChop(i, entryPrice, atrVal)) continue;
        const rawSl = Math.max(poi.invalidationPrice, tap.tapExtreme) + atrVal * slAtrBuffer;
        const slPrice = minRiskAtr > 0 ? Math.max(rawSl, entryPrice + atrVal * minRiskAtr) : rawSl;
        const risk = slPrice - entryPrice;
        if (risk <= 0 || risk > atrVal * maxRiskAtr) continue;

        const tpPrice =
          targetRR > 0
            ? entryPrice - risk * targetRR
            : asia && asia.hasBars && sessionPlay === 'asia_sweep' && asia.low < entryPrice
            ? Math.min(bearLegLow, asia.low)
            : bearLegLow;
        const reward = entryPrice - tpPrice;
        if (reward <= 0) continue;
        const rr = reward / risk;
        if (rr < effectiveMinRR) continue;

        const asiaPlay: 'asia_sweep' | 'asia_fibo' | 'killzone' | null =
          sessionPlay === 'asia_sweep'
            ? 'asia_sweep'
            : sessionPlay === 'asia_fibo'
            ? 'asia_fibo'
            : 'killzone';

        signals.push({
          id: `ALCH_SELL_${i}_${poi.id}`,
          idx: i,
          time: c.time,
          side: 'sell',
          entryPrice,
          slPrice,
          tpPrice,
          rr,
          poiKind: poi.kind,
          poiPrice: poi.price,
          htfRefinedFrom,
          hasInducement: hasIdm,
          session,
          sessionPlay: sessionPlay ?? 'all_session',
          asiaPlay,
          qtQuarter: qtRes.quarter,
          qtModel: qtRes.model,
          hasSmt,
          smtTwinSymbol: hasSmt ? smtContext?.twinSymbol : undefined,
          badge: formatBadge('SELL', poi, htfRefinedFrom, qtRes.quarter, hasSmt, rr),
        });
        usedPoiIds.add(tapId);
        recentBearTaps.delete(tapId);
        lastSignalIdxBySide.sell = i;
        break;
      }
    }
  }

  return { signals };
}
