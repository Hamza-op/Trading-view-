import { Candle, SymbolId, Timeframe } from '../../data/types';
import { INSTRUMENTS, pipsToPrice, priceToPips } from '../../data/instruments';
import { calcATR } from '../calculations';
import {
  AuraKeyLevel,
  ExternalSwingLeg,
  calcAuraCausalKeyLevelHistory,
  computeExternalSwingLeg,
} from './auraMsnr';

function roundPrice(symbol: SymbolId, price: number): number {
  const dec = INSTRUMENTS[symbol]?.decimals ?? 2;
  const f = 10 ** dec;
  return Math.round(price * f) / f;
}

export type AuraEntryMode = 'hybrid' | 'limit_refined' | 'confirm_3step';

export interface AuraEntryConfirmationSignal {
  id: string;
  side: 'buy' | 'sell';
  entryType: 'limit' | 'confirm';
  idx: number;
  time: number;
  entryPrice: number;
  slPrice: number;
  tpPrice: number;
  slPips: number;
  rr: number;
  keyLevelPrice: number;
  keyLevelLabel: string;
  keyLevelTf: Timeframe;
  isRefined: boolean;
  refinedForTf?: Timeframe;
  candlePattern: 'LIMIT' | 'REJ' | 'ENG';
  mssLevel: number;
  badge: string;
  label: string;
}

export interface AuraEntryConfirmResult {
  externalLeg: ExternalSwingLeg | null;
  signals: AuraEntryConfirmationSignal[];
}

export interface AuraEntryConfirmOptions {
  /**
   * Aura Forex Entry Mode:
   *  - 'hybrid' (default, L8/L10/L11): Pin-point Limit Touch on refined LTF levels & QML; 3-Step Confirm on unrefined HTF levels
   *  - 'limit_refined' (L1/L3/L10/L11): Direct Limit Touch on refined LTF (or HTF fallback) unused Aura levels
   *  - 'confirm_3step' (L2/L3/L6/L8): Fresh Tap -> Rejection/Engulfing -> Body-to-Body MSS
   */
  entryMode?: AuraEntryMode;
  swingLength?: number;
  /** Standard / Unrefined SL in pips (Lectures 1/2/3/11: 30 pips default on Gold/SAXO) */
  slPips?: number;
  /** Refined LTF Limit SL in pips (Lectures 7/11: 10–20 pips; default 15; 0 = use slPips) */
  refinedSlPips?: number;
  /** Target R:R (0 = Structural Liquidity / Opposing Swing & Key Level TP per L2/L4/L11/L12; >0 = Fixed R:R) */
  targetRR?: number;
  /** Minimum R:R required when using Structural Liquidity TP (default 2.0) */
  minRR?: number;
  /** Lecture 6/10 50% External-Leg Premium / Discount filter (Buy < 50%, Sell > 50%). Default true. */
  require50Filter?: boolean;
  /** Lecture 1/3/7 Mandatory Turtle Soup on HTF A/V anchors (LTF refinements NEVER need a 2nd TS). Default true. */
  enforceTurtleSoupAV?: boolean;
  /** Only take Limit entries when refined on LTF or QML (skip unrefined HTF direct touch). Default false. */
  requireRefinedOnly?: boolean;
  /** Minimum bars between consecutive signals (default 3) */
  cooldownBars?: number;
  /** Optional Killzone session filters (America/New_York DST-aware; all true by default) */
  allowAsia?: boolean;
  allowLondon?: boolean;
  allowNewYorkAm?: boolean;
  allowNewYorkPm?: boolean;
  /** Max signals to keep (default 6 for chart overlay; pass 0 for unlimited full-history backtests) */
  maxSignals?: number;
}

const TF_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '3m': 180,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1H': 3600,
  '4H': 14400,
  '1D': 86400,
  '1W': 604800,
  '1M': 2592000,
};

const TF_RANK: Record<Timeframe, number> = {
  '1m': 0,
  '3m': 1,
  '5m': 2,
  '15m': 3,
  '30m': 4,
  '1H': 5,
  '4H': 6,
  '1D': 7,
  '1W': 8,
  '1M': 9,
};

function bodyTop(c: Candle): number {
  return Math.max(c.open, c.close);
}

function bodyBot(c: Candle): number {
  return Math.min(c.open, c.close);
}

const NY_HOUR_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour12: false,
  hour: '2-digit',
  minute: '2-digit',
});

function isBarInAllowedSession(
  unixSec: number,
  allowAsia: boolean,
  allowLondon: boolean,
  allowNewYorkAm: boolean,
  allowNewYorkPm: boolean
): boolean {
  if (allowAsia && allowLondon && allowNewYorkAm && allowNewYorkPm) return true;
  if (!allowAsia && !allowLondon && !allowNewYorkAm && !allowNewYorkPm) return false;

  const parts = NY_HOUR_FMT.formatToParts(new Date(unixSec * 1000));
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const mins = h * 60 + m;

  // NY Killzones / Sessions (America/New_York local time):
  // Asia: 19:00–01:59 | London: 02:00–07:59 | NY AM: 08:00–12:29 | NY PM: 12:30–18:59
  if (mins >= 19 * 60 || mins < 2 * 60) return allowAsia;
  if (mins >= 2 * 60 && mins < 8 * 60) return allowLondon;
  if (mins >= 8 * 60 && mins < 12 * 60 + 30) return allowNewYorkAm;
  return allowNewYorkPm;
}

interface ActiveAuraLevel {
  id: string;
  side: 'bull' | 'bear';
  price: number;
  invalidationPrice: number;
  label: string;
  timeframe: Timeframe;
  tfRank: number;
  auraScore: number;
  noRefine: boolean;
  isHtfAnchor: boolean;
  isRefined: boolean;
  refinedForTf?: Timeframe;
  anchorId?: string;
  knownAtTime: number;
  knownAtIdx: number;
  consumed: boolean;
  hasRefinementChild: boolean;
}

interface PendingConfirmSetup {
  levelId: string;
  anchorId?: string;
  side: 'bull' | 'bear';
  keyLevelPrice: number;
  invalidationPrice: number;
  keyLevelLabel: string;
  keyLevelTf: Timeframe;
  isRefined: boolean;
  refinedForTf?: Timeframe;
  tapIdx: number;
  sweepExt: number;
  stage: 'tapped' | 'pattern';
  patternIdx: number;
  patternKind: 'REJ' | 'ENG' | null;
  mssTrigger: number;
}

/**
 * Finds Aura Forex's causal structural Take Profit (Lectures 2, 3, 4, 11, 12):
 *   - Targets the nearest opposing causal swing high/low OR active opposing HTF key level
 *     that offers at least `minRR` (capped at `12R` so extreme ancient swings don't stall fills).
 *   - Falls back cleanly to `max(3.0, minRR)` R when price is in open range with no swing ahead.
 */
function findCausalStructuralTp(
  candles: Candle[],
  idx: number,
  side: 'buy' | 'sell',
  entryPrice: number,
  risk: number,
  minRR: number,
  activeLevels: ActiveAuraLevel[]
): number {
  const minDist = risk * Math.max(1.2, minRR);
  const maxDist = risk * 12.0;
  let bestTarget: number | null = null;
  let bestDist = Infinity;

  const consider = (px: number) => {
    const d = side === 'buy' ? px - entryPrice : entryPrice - px;
    if (d >= minDist && d <= maxDist && d < bestDist) {
      bestDist = d;
      bestTarget = px;
    }
  };

  // 1. Opposing unused HTF / active key levels (Lecture 3 & 4 Key-Level-to-Key-Level storyline)
  const oppSide: 'bull' | 'bear' = side === 'buy' ? 'bear' : 'bull';
  for (const lv of activeLevels) {
    if (lv.consumed || lv.side !== oppSide) continue;
    consider(lv.price);
  }

  // 2. Causal recent structural swing highs/lows (Lecture 2 & 12 first opposing swing liquidity)
  const lookStart = Math.max(2, idx - 90);
  const lookEnd = idx - 2;
  for (let j = lookStart; j <= lookEnd; j++) {
    if (side === 'buy') {
      const h = candles[j].high;
      if (
        h >= candles[j - 1].high &&
        h >= candles[j - 2].high &&
        h >= candles[j + 1].high &&
        h >= candles[j + 2].high
      ) {
        consider(h);
      }
    } else {
      const l = candles[j].low;
      if (
        l <= candles[j - 1].low &&
        l <= candles[j - 2].low &&
        l <= candles[j + 1].low &&
        l <= candles[j + 2].low
      ) {
        consider(l);
      }
    }
  }

  if (bestTarget != null) return bestTarget;
  const fallbackR = Math.max(3.0, minRR);
  return side === 'buy' ? entryPrice + risk * fallbackR : entryPrice - risk * fallbackR;
}

/**
 * Unified Aura Forex 12-Lecture Refine + Entry + Pip-SL Engine (100% Zero Lookahead):
 *   - Used identically by BOTH the `Aura Entry + 50% Fib` chart indicator AND the Strategy Tester!
 *   - Step 1 (HTF Anchor — "First Trick"): Detects HTF A/V with mandatory Turtle Soup, plus RBS/SBR,
 *     OCL (+OB/FVG), unmitigated QML, and 0.5 CE strictly causally after HTF candle close.
 *   - Step 2 (HTF -> LTF Refining): Any matching unused LTF level (A, V without 2nd TS, RBS, SBR,
 *     OCL, QML, 0.5 CE) inside/near an active HTF anchor refines it (preferring Buy <= HTF, Sell >= HTF;
 *     never refining QML).
 *   - Step 3 (Execution + Exact Pips SL):
 *       * `hybrid` (default): Pin-point Limit Touch on refined LTF levels & QML (`refinedSlPips`, default 15 pips);
 *         3-Step Confirmation (Tap -> Rej/Eng -> Body-to-Body MSS) on unrefined HTF levels (`slPips`, default 30 pips).
 *       * `limit_refined`: Direct Limit Touch on refined (or HTF fallback) levels with exact pip SL.
 *       * `confirm_3step`: Tap -> Rejection/Engulfing -> Body-to-Body MSS on every level.
 *   - Step 4 (Take Profit): Structural opposing liquidity/key-level target (`targetRR = 0`) or fixed R:R (`targetRR > 0`).
 */
export function calcAuraEntryConfirmations(input: {
  symbol: SymbolId;
  activeTimeframe: Timeframe;
  activeCandles: Candle[];
  htfCandlesByTf: Partial<Record<Timeframe, Candle[]>>;
  higherTimeframes: Timeframe[];
  options: AuraEntryConfirmOptions;
}): AuraEntryConfirmResult {
  const { symbol, activeTimeframe, activeCandles, htfCandlesByTf, higherTimeframes, options } =
    input;
  const n = activeCandles.length;
  if (n < 10) return { externalLeg: null, signals: [] };

  const entryMode: AuraEntryMode = options.entryMode ?? 'hybrid';
  const swLen = Math.max(2, Math.min(6, Math.round(options.swingLength ?? 3)));
  const slPipsBase = Math.max(5, Math.min(150, Number(options.slPips ?? 30)));
  const refinedSlPipsRaw = Number(options.refinedSlPips ?? 15);
  const refinedSlPips =
    Number.isFinite(refinedSlPipsRaw) && refinedSlPipsRaw > 0
      ? Math.max(5, Math.min(120, refinedSlPipsRaw))
      : slPipsBase;
  const targetRR = Math.max(0, Math.min(20, Number(options.targetRR ?? 0)));
  const minRR = Math.max(1.0, Math.min(10, Number(options.minRR ?? 2.0)));
  const require50 = options.require50Filter !== false;
  const enforceTurtleSoupAV = options.enforceTurtleSoupAV !== false;
  const requireRefinedOnly = options.requireRefinedOnly === true;
  const cooldownBars = Math.max(1, Math.min(30, Math.round(options.cooldownBars ?? 3)));
  const allowAsia = options.allowAsia !== false;
  const allowLondon = options.allowLondon !== false;
  const allowNewYorkAm = options.allowNewYorkAm !== false;
  const allowNewYorkPm = options.allowNewYorkPm !== false;
  const maxSignals =
    options.maxSignals === 0 || options.maxSignals === Infinity
      ? Infinity
      : Math.max(1, Math.min(500, Math.round(options.maxSignals ?? 6)));

  const externalLeg = computeExternalSwingLeg(activeCandles, swLen);
  const activeRank = TF_RANK[activeTimeframe] ?? 0;

  const atrArr = calcATR(activeCandles, Math.min(14, Math.max(2, n - 2)));
  const lastAtr = atrArr[n - 1];
  const lastClose = activeCandles[n - 1].close;
  const fallbackAtr =
    lastAtr != null && Number.isFinite(lastAtr) && lastAtr > 0
      ? lastAtr
      : Math.max(Math.abs(lastClose) * 0.001, 1e-6);

  const stdSlDist = Math.max(pipsToPrice(slPipsBase, symbol), fallbackAtr * 0.15);
  const refSlDist = Math.max(pipsToPrice(refinedSlPips, symbol), fallbackAtr * 0.1);
  const wickBuf = pipsToPrice(2, symbol);

  // 1. Collect strictly causal HTF anchors (higher than activeTimeframe)
  const uniqueHigherTfs = Array.from(new Set(higherTimeframes))
    .filter((tf) => (TF_RANK[tf] ?? 0) > activeRank)
    .sort((a, b) => (TF_RANK[b] ?? 0) - (TF_RANK[a] ?? 0));

  const lastActiveTime = activeCandles[n - 1].time;
  const pendingHtfLevels: ActiveAuraLevel[] = [];

  for (const htf of uniqueHigherTfs) {
    const rawHtf = htfCandlesByTf[htf];
    if (!rawHtf || rawHtf.length < 6) continue;

    // Trim strictly to candles that started at/before the active series ends
    const trimmedHtf = rawHtf.filter((c) => c.time <= lastActiveTime);
    if (trimmedHtf.length < 6) continue;

    const htfRank = TF_RANK[htf] ?? 0;
    const htfSec = TF_SECONDS[htf] ?? 3600;
    // HTF anchor (4H/1D/1W/1M or highest loaded TF) enforces "first trick" (A/V + Turtle Soup)
    // Intermediate HTF below a higher anchor (e.g. 1H below 4H) also detects full causal candidates
    const htfCandidates = calcAuraCausalKeyLevelHistory(trimmedHtf, htf, {
      swingLength: 0,
      enforceTurtleSoupAV,
      enforceLiquidityInvalidation: false,
      showAV: true,
      showOcl: true,
      showFlip: true,
      showQml: true,
      showCe05: true,
    });

    for (const lv of htfCandidates) {
      pendingHtfLevels.push({
        id: lv.id,
        side: lv.side,
        price: lv.price,
        invalidationPrice: lv.invalidationPrice,
        label: lv.label,
        timeframe: htf,
        tfRank: htfRank,
        auraScore: lv.auraScore,
        noRefine: Boolean(lv.noRefine),
        isHtfAnchor: true,
        isRefined: false,
        knownAtTime: lv.confirmTime + htfSec, // Strictly after HTF confirming bar closes!
        knownAtIdx: 0,
        consumed: false,
        hasRefinementChild: false,
      });
    }
  }

  pendingHtfLevels.sort((a, b) => a.knownAtTime - b.knownAtTime || b.tfRank - a.tfRank);
  const hasHtfContext = pendingHtfLevels.length > 0;

  // 2. Collect strictly causal active-TF candidates
  //    - When HTF anchors exist, active TF is the LTF refinement layer -> ANY matching unused level
  //      (A, V without a 2nd TS, RBS, SBR, OCL, QML, 0.5 CE) is eligible!
  //    - When NO HTF anchors exist (single-TF mode), enforce full single-TF Aura rules (`enforceTurtleSoupAV`).
  const activeCandidates: AuraKeyLevel[] = calcAuraCausalKeyLevelHistory(
    activeCandles,
    activeTimeframe,
    {
      swingLength: swLen,
      enforceTurtleSoupAV: hasHtfContext ? false : enforceTurtleSoupAV,
      enforceLiquidityInvalidation: false,
      showAV: true,
      showOcl: true,
      showFlip: true,
      showQml: true,
      showCe05: true,
    }
  );

  const pendingLtfLevels: ActiveAuraLevel[] = activeCandidates.map((lv) => ({
    id: lv.id,
    side: lv.side,
    price: lv.price,
    invalidationPrice: lv.invalidationPrice,
    label: lv.label,
    timeframe: activeTimeframe,
    tfRank: activeRank,
    auraScore: lv.auraScore,
    noRefine: Boolean(lv.noRefine),
    isHtfAnchor: false,
    isRefined: false,
    knownAtTime: lv.confirmTime,
    knownAtIdx: lv.confirmIdx + 1, // Knowable strictly on bar AFTER confirmIdx closes!
    consumed: false,
    hasRefinementChild: false,
  }));

  pendingLtfLevels.sort((a, b) => a.knownAtIdx - b.knownAtIdx || b.auraScore - a.auraScore);

  const activeHtfAnchors: ActiveAuraLevel[] = [];
  const activeTradeLevels: ActiveAuraLevel[] = [];
  const untouchedLtfPool: ActiveAuraLevel[] = [];
  const pendingConfirms: PendingConfirmSetup[] = [];
  const consumedAnchorLegs = new Set<string>();
  const signals: AuraEntryConfirmationSignal[] = [];

  let htfPtr = 0;
  let ltfPtr = 0;
  let lastSignalIdx = -999;

  // Running causal 50% external leg tracker (rolling 60-bar structural leg up to bar i)
  const pdWindow = 60;

  const tryAttachLtfRefinement = (
    ltfLv: ActiveAuraLevel,
    barAtr: number,
    refPrice: number
  ): ActiveAuraLevel | null => {
    const maxBand = Math.max(barAtr * 3.0, Math.abs(refPrice) * 0.0018);
    const slightTol = Math.max(barAtr * 0.35, Math.abs(refPrice) * 0.00025);

    let bestAnchor: ActiveAuraLevel | null = null;
    let bestAnchorRank = -1;
    let bestDirectional = false;
    let bestDist = Infinity;

    for (const anchor of activeHtfAnchors) {
      if (anchor.consumed || anchor.noRefine || consumedAnchorLegs.has(anchor.id)) continue;
      if (anchor.side !== ltfLv.side) continue;
      if (anchor.tfRank <= ltfLv.tfRank) continue;

      const zoneTop = Math.max(anchor.price, anchor.invalidationPrice);
      const zoneBot = Math.min(anchor.price, anchor.invalidationPrice);
      if (ltfLv.price < zoneBot - maxBand || ltfLv.price > zoneTop + maxBand) continue;

      const directional =
        ltfLv.side === 'bull'
          ? ltfLv.price <= anchor.price + slightTol
          : ltfLv.price >= anchor.price - slightTol;
      const dist = Math.abs(ltfLv.price - anchor.price);

      const isBetter =
        !bestAnchor ||
        anchor.tfRank > bestAnchorRank ||
        (anchor.tfRank === bestAnchorRank && directional !== bestDirectional && directional) ||
        (anchor.tfRank === bestAnchorRank && directional === bestDirectional && dist < bestDist);

      if (isBetter) {
        bestAnchor = anchor;
        bestAnchorRank = anchor.tfRank;
        bestDirectional = directional;
        bestDist = dist;
      }
    }

    if (!bestAnchor) return null;

    // If an earlier LTF refinement already attached to this anchor, only replace if this one is better
    const existingIdx = activeTradeLevels.findIndex(
      (x) => !x.consumed && x.isRefined && x.anchorId === bestAnchor!.id
    );
    if (existingIdx >= 0) {
      const prev = activeTradeLevels[existingIdx];
      const prevDir =
        prev.side === 'bull'
          ? prev.price <= bestAnchor.price + slightTol
          : prev.price >= bestAnchor.price - slightTol;
      const betterThanPrev =
        (bestDirectional && !prevDir) ||
        (bestDirectional === prevDir && ltfLv.auraScore > prev.auraScore + 8) ||
        (bestDirectional === prevDir &&
          Math.abs(ltfLv.auraScore - prev.auraScore) <= 8 &&
          bestDist < Math.abs(prev.price - bestAnchor.price));
      if (!betterThanPrev) return null;
      prev.consumed = true;
    }

    bestAnchor.hasRefinementChild = true;
    return {
      ...ltfLv,
      isRefined: true,
      refinedForTf: bestAnchor.timeframe,
      anchorId: bestAnchor.id,
    };
  };

  // Single strictly-causal bar-by-bar simulation across activeCandles
  for (let i = 2; i < n; i++) {
    const bar = activeCandles[i];
    const prevBar = activeCandles[i - 1];
    const barAtr =
      atrArr[i] != null && Number.isFinite(atrArr[i]!) && atrArr[i]! > 0
        ? atrArr[i]!
        : fallbackAtr;

    // A. Activate newly closed HTF anchors (strictly causal: knownAtTime <= bar.time)
    while (htfPtr < pendingHtfLevels.length && pendingHtfLevels[htfPtr].knownAtTime <= bar.time) {
      const htfLv = pendingHtfLevels[htfPtr++];
      // Only keep anchors sitting on the valid reaction side of prevBar.close
      const onValidSide =
        htfLv.side === 'bull' ? prevBar.close > htfLv.price : prevBar.close < htfLv.price;
      if (onValidSide) {
        activeHtfAnchors.push(htfLv);
        activeTradeLevels.push(htfLv);

        // Immediately attach any already-confirmed, still-untouched LTF level formed inside this HTF pivot!
        if (!htfLv.noRefine) {
          for (const ltfCand of untouchedLtfPool) {
            if (ltfCand.consumed || ltfCand.side !== htfLv.side) continue;
            const refined = tryAttachLtfRefinement(ltfCand, barAtr, bar.open);
            if (refined) {
              activeTradeLevels.push(refined);
            }
          }
        }
      }
    }

    // B. Activate newly closed active-TF levels (strictly causal: knownAtIdx <= i)
    while (ltfPtr < pendingLtfLevels.length && pendingLtfLevels[ltfPtr].knownAtIdx <= i) {
      const ltfLv = pendingLtfLevels[ltfPtr++];
      const onValidSide =
        ltfLv.side === 'bull' ? prevBar.close > ltfLv.price : prevBar.close < ltfLv.price;
      if (!onValidSide) continue;

      if (hasHtfContext) {
        // Keep in untouched LTF pool so when its parent HTF anchor closes later, it refines immediately!
        untouchedLtfPool.push(ltfLv);
        // Also try refining any already-active HTF anchor right away
        const refined = tryAttachLtfRefinement(ltfLv, barAtr, bar.open);
        if (refined) {
          activeTradeLevels.push(refined);
        }
      } else {
        // Single-TF mode (no HTF loaded): trade active TF's own Aura levels cleanly
        activeTradeLevels.push(ltfLv);
      }
    }

    // Mark untouchedLtfPool entries consumed the moment bar `i` taps them (strictly unused only!)
    for (const ltfCand of untouchedLtfPool) {
      if (ltfCand.consumed) continue;
      if (ltfCand.side === 'bull' ? bar.low <= ltfCand.price : bar.high >= ltfCand.price) {
        ltfCand.consumed = true;
      }
    }

    // Keep active pools bounded for speed on long datasets (drop old consumed levels)
    if (i % 64 === 0) {
      for (let k = activeTradeLevels.length - 1; k >= 0; k--) {
        if (activeTradeLevels[k].consumed) activeTradeLevels.splice(k, 1);
      }
      for (let k = activeHtfAnchors.length - 1; k >= 0; k--) {
        if (activeHtfAnchors[k].consumed || consumedAnchorLegs.has(activeHtfAnchors[k].id)) {
          activeHtfAnchors.splice(k, 1);
        }
      }
      for (let k = untouchedLtfPool.length - 1; k >= 0; k--) {
        if (untouchedLtfPool[k].consumed) untouchedLtfPool.splice(k, 1);
      }
    }

    // Compute causal 50% equilibrium up to bar i-1 (so signal on bar i never uses bar i close for P/D!)
    let eq50: number | null = null;
    if (require50 && i >= 12) {
      const wStart = Math.max(0, i - pdWindow);
      let hi = -Infinity;
      let lo = Infinity;
      for (let k = wStart; k < i; k++) {
        if (activeCandles[k].high > hi) hi = activeCandles[k].high;
        if (activeCandles[k].low < lo) lo = activeCandles[k].low;
      }
      if (hi > lo) eq50 = (hi + lo) * 0.5;
    }

    const sessionOk = isBarInAllowedSession(
      bar.time,
      allowAsia,
      allowLondon,
      allowNewYorkAm,
      allowNewYorkPm
    );

    // C. Advance any active 3-Step Confirmation setups strictly causally on bar `i`
    for (let s = pendingConfirms.length - 1; s >= 0; s--) {
      const st = pendingConfirms[s];
      if (st.anchorId && consumedAnchorLegs.has(st.anchorId)) {
        pendingConfirms.splice(s, 1);
        continue;
      }

      if (st.side === 'bull') {
        st.sweepExt = Math.min(st.sweepExt, bar.low);
        if (bar.close < st.invalidationPrice) {
          pendingConfirms.splice(s, 1);
          continue;
        }
      } else {
        st.sweepExt = Math.max(st.sweepExt, bar.high);
        if (bar.close > st.invalidationPrice) {
          pendingConfirms.splice(s, 1);
          continue;
        }
      }

      if (st.stage === 'tapped') {
        if (i > st.tapIdx + 2) {
          pendingConfirms.splice(s, 1);
          continue;
        }
        const bSize = Math.abs(bar.close - bar.open);
        let pat: 'REJ' | 'ENG' | null = null;
        if (st.side === 'bull') {
          const isEng = bar.close > bar.open && bar.close > prevBar.high;
          const lowerWick = bodyBot(bar) - bar.low;
          const isRej =
            lowerWick > bSize && bar.close >= st.keyLevelPrice && lowerWick >= barAtr * 0.25;
          if (isEng) pat = 'ENG';
          else if (isRej) pat = 'REJ';
        } else {
          const isEng = bar.close < bar.open && bar.close < prevBar.low;
          const upperWick = bar.high - bodyTop(bar);
          const isRej =
            upperWick > bSize && bar.close <= st.keyLevelPrice && upperWick >= barAtr * 0.25;
          if (isEng) pat = 'ENG';
          else if (isRej) pat = 'REJ';
        }

        if (pat) {
          // Lock causal Body-to-Body MSS trigger (Line Chart close extremum of last 6 bars)
          const backFrom = Math.max(0, i - 6);
          let swingBody = st.side === 'bull' ? -Infinity : Infinity;
          for (let k = backFrom; k <= i; k++) {
            const bc = activeCandles[k].close;
            if (st.side === 'bull') swingBody = Math.max(swingBody, bc);
            else swingBody = Math.min(swingBody, bc);
          }
          st.stage = 'pattern';
          st.patternIdx = i;
          st.patternKind = pat;
          st.mssTrigger = swingBody;
        }
      } else if (st.stage === 'pattern') {
        if (i > st.patternIdx + 6) {
          pendingConfirms.splice(s, 1);
          continue;
        }
        const brokeMss =
          st.side === 'bull' ? bar.close > st.mssTrigger : bar.close < st.mssTrigger;
        if (!brokeMss) continue;

        pendingConfirms.splice(s, 1);
        if (!sessionOk || i - lastSignalIdx < cooldownBars) continue;

        const side: 'buy' | 'sell' = st.side === 'bull' ? 'buy' : 'sell';
        const entryPrice = roundPrice(symbol, bar.close);
        const sweepDist = Math.abs(entryPrice - st.sweepExt) + wickBuf;
        // Skip chased MSS candles that already ran > 1.6x SL pips past the sweep extreme
        if (sweepDist > stdSlDist * 1.6) continue;

        const slDist = Math.max(stdSlDist, sweepDist);
        const slPrice = roundPrice(symbol, side === 'buy' ? entryPrice - slDist : entryPrice + slDist);
        const risk = Math.abs(entryPrice - slPrice);
        if (risk <= 0) continue;

        const tpPrice = roundPrice(
          symbol,
          targetRR > 0
            ? side === 'buy'
              ? entryPrice + risk * targetRR
              : entryPrice - risk * targetRR
            : findCausalStructuralTp(activeCandles, i, side, entryPrice, risk, minRR, activeTradeLevels)
        );
        const actualRR = Number((Math.abs(tpPrice - entryPrice) / risk).toFixed(2));
        const actualSlPips = Number(priceToPips(risk, symbol).toFixed(1));
        const tfTag = st.isRefined && st.refinedForTf ? `${st.refinedForTf}→${st.keyLevelTf}` : st.keyLevelTf;

        if (st.anchorId) consumedAnchorLegs.add(st.anchorId);
        lastSignalIdx = i;

        signals.push({
          id: `AURA_CONF_${side}_${i}`,
          side,
          entryType: 'confirm',
          idx: i,
          time: bar.time,
          entryPrice,
          slPrice,
          tpPrice,
          slPips: actualSlPips,
          rr: actualRR,
          keyLevelPrice: st.keyLevelPrice,
          keyLevelLabel: st.keyLevelLabel,
          keyLevelTf: st.keyLevelTf,
          isRefined: st.isRefined,
          refinedForTf: st.refinedForTf,
          candlePattern: st.patternKind ?? 'REJ',
          mssLevel: st.mssTrigger,
          badge: `${side === 'buy' ? 'BUY' : 'SELL'} ${tfTag} ${st.keyLevelLabel} (${st.patternKind}+MSS · ${Math.round(actualSlPips)}p)`,
          label: `${side === 'buy' ? 'BUY' : 'SELL'} ${tfTag} ${st.keyLevelLabel} (${st.patternKind}+MSS)`,
        });
      }
    }

    // D. Check fresh unused key-level taps on bar `i` (prioritize refined LTF levels first!)
    //    Sort candidates tapped on this bar: refined LTF > QML > highest auraScore
    const tappedNow: ActiveAuraLevel[] = [];
    for (const lv of activeTradeLevels) {
      if (lv.consumed) continue;
      if (lv.anchorId && consumedAnchorLegs.has(lv.anchorId)) {
        lv.consumed = true;
        continue;
      }
      if (lv.isHtfAnchor && consumedAnchorLegs.has(lv.id)) {
        lv.consumed = true;
        continue;
      }

      const tapped = lv.side === 'bull' ? bar.low <= lv.price : bar.high >= lv.price;
      if (!tapped) continue;

      // Immediately consume on first fresh tap (strictly unused only — trade once!)
      lv.consumed = true;
      tappedNow.push(lv);
    }

    if (tappedNow.length === 0) continue;

    tappedNow.sort((a, b) => {
      if (a.isRefined !== b.isRefined) return a.isRefined ? -1 : 1;
      if (a.noRefine !== b.noRefine) return a.noRefine ? -1 : 1;
      return b.auraScore - a.auraScore;
    });

    for (const lv of tappedNow) {
      // If this HTF anchor already has a matching LTF refinement child, let the LTF refinement handle the entry!
      if (lv.isHtfAnchor && lv.hasRefinementChild) continue;
      if (lv.anchorId && consumedAnchorLegs.has(lv.anchorId)) continue;
      if (lv.isHtfAnchor && consumedAnchorLegs.has(lv.id)) continue;

      // Lecture 6 & 10: 50% External-Leg Premium / Discount filter
      if (require50 && eq50 != null) {
        if (lv.side === 'bull' && lv.price > eq50) continue;
        if (lv.side === 'bear' && lv.price < eq50) continue;
      }

      const canDirectLimit =
        entryMode === 'limit_refined'
          ? !requireRefinedOnly || lv.isRefined || lv.noRefine || !hasHtfContext
          : entryMode === 'hybrid'
            ? lv.isRefined || lv.noRefine || !hasHtfContext
            : false;

      if (canDirectLimit) {
        if (!sessionOk || i - lastSignalIdx < cooldownBars) continue;

        const side: 'buy' | 'sell' = lv.side === 'bull' ? 'buy' : 'sell';
        const slDist = lv.isRefined ? refSlDist : stdSlDist;

        // Gap guard: do not take a dead fill if candle opened already way past our level/SL
        if (side === 'buy' && bar.open < lv.price - slDist * 0.4) continue;
        if (side === 'sell' && bar.open > lv.price + slDist * 0.4) continue;

        const rawEntry = side === 'buy' ? Math.min(lv.price, bar.open) : Math.max(lv.price, bar.open);
        const entryPrice = roundPrice(symbol, rawEntry);
        const slPrice = roundPrice(symbol, side === 'buy' ? entryPrice - slDist : entryPrice + slDist);
        const risk = Math.abs(entryPrice - slPrice);
        if (risk <= 0) continue;

        const tpPrice = roundPrice(
          symbol,
          targetRR > 0
            ? side === 'buy'
              ? entryPrice + risk * targetRR
              : entryPrice - risk * targetRR
            : findCausalStructuralTp(activeCandles, i, side, entryPrice, risk, minRR, activeTradeLevels)
        );
        const actualRR = Number((Math.abs(tpPrice - entryPrice) / risk).toFixed(2));
        const actualSlPips = Number(priceToPips(risk, symbol).toFixed(1));
        const tfTag = lv.isRefined && lv.refinedForTf ? `${lv.refinedForTf}→${lv.timeframe}` : lv.timeframe;

        // Lecture 7: One trade per leg — consume parent HTF anchor leg too
        if (lv.anchorId) consumedAnchorLegs.add(lv.anchorId);
        if (lv.isHtfAnchor) consumedAnchorLegs.add(lv.id);
        lastSignalIdx = i;

        signals.push({
          id: `AURA_LIM_${side}_${i}`,
          side,
          entryType: 'limit',
          idx: i,
          time: bar.time,
          entryPrice,
          slPrice,
          tpPrice,
          slPips: actualSlPips,
          rr: actualRR,
          keyLevelPrice: lv.price,
          keyLevelLabel: lv.label,
          keyLevelTf: lv.timeframe,
          isRefined: lv.isRefined,
          refinedForTf: lv.refinedForTf,
          candlePattern: 'LIMIT',
          mssLevel: lv.price,
          badge: `${side === 'buy' ? 'BUY' : 'SELL'} ${tfTag} ${lv.label} (LIM ${Math.round(actualSlPips)}p)`,
          label: `${side === 'buy' ? 'BUY' : 'SELL'} ${tfTag} ${lv.label} (${Math.round(actualSlPips)}p SL)`,
        });
      } else {
        // Queue for 3-Step Confirmation (Tap -> Rej/Eng -> Body-to-Body MSS)
        // Check if tap bar `i` itself already printed a Rejection or Engulfing candle!
        const setup: PendingConfirmSetup = {
          levelId: lv.id,
          anchorId: lv.anchorId ?? (lv.isHtfAnchor ? lv.id : undefined),
          side: lv.side,
          keyLevelPrice: lv.price,
          invalidationPrice: lv.invalidationPrice,
          keyLevelLabel: lv.label,
          keyLevelTf: lv.timeframe,
          isRefined: lv.isRefined,
          refinedForTf: lv.refinedForTf,
          tapIdx: i,
          sweepExt: lv.side === 'bull' ? bar.low : bar.high,
          stage: 'tapped',
          patternIdx: -1,
          patternKind: null,
          mssTrigger: lv.price,
        };

        // Evaluate bar `i` itself for immediate Rejection / Engulfing
        const bSize = Math.abs(bar.close - bar.open);
        let pat: 'REJ' | 'ENG' | null = null;
        if (lv.side === 'bull') {
          const isEng = bar.close > bar.open && bar.close > prevBar.high;
          const lowerWick = bodyBot(bar) - bar.low;
          const isRej = lowerWick > bSize && bar.close >= lv.price && lowerWick >= barAtr * 0.25;
          if (isEng) pat = 'ENG';
          else if (isRej) pat = 'REJ';
        } else {
          const isEng = bar.close < bar.open && bar.close < prevBar.low;
          const upperWick = bar.high - bodyTop(bar);
          const isRej = upperWick > bSize && bar.close <= lv.price && upperWick >= barAtr * 0.25;
          if (isEng) pat = 'ENG';
          else if (isRej) pat = 'REJ';
        }
        if (pat) {
          const backFrom = Math.max(0, i - 6);
          let swingBody = lv.side === 'bull' ? -Infinity : Infinity;
          for (let k = backFrom; k <= i; k++) {
            const bc = activeCandles[k].close;
            if (lv.side === 'bull') swingBody = Math.max(swingBody, bc);
            else swingBody = Math.min(swingBody, bc);
          }
          setup.stage = 'pattern';
          setup.patternIdx = i;
          setup.patternKind = pat;
          setup.mssTrigger = swingBody;
        }
        pendingConfirms.push(setup);
      }
    }
  }

  return {
    externalLeg,
    signals:
      Number.isFinite(maxSignals) && signals.length > maxSignals
        ? signals.slice(signals.length - maxSignals)
        : signals,
  };
}
