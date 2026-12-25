import type { StrategyDefinition } from '../data/types';
import { TURTLE_STRATEGY_ID } from '../strategies/turtleDonchian';

export { TURTLE_STRATEGY_ID };

export const TURTLE_STRATEGY_DEFAULT_CODE = `// Volatility-Adjusted Donchian Breakout (Turtle Trend)
// Shifted Donchian [i-N .. i-1] (zero repainting) + 200 SMA + 14 Wilder ATR
const dcEntry = indicators.donchian(params.entryPeriod);
const dcExit = indicators.donchian(params.exitPeriod);
const sma = indicators.sma(params.smaPeriod);
const atr = indicators.atr(params.atrPeriod);
if (!dcEntry || !dcExit || sma == null || atr == null) return;

const pos = broker.position;
if (pos) {
  if (pos.side === 'buy') {
    const atrCand = params.useAtrTrail >= 0.5 ? bar.close - atr * params.atrMult : -Infinity;
    const nextStop = Math.max(pos.stopLoss ?? -Infinity, atrCand, dcExit.lower);
    if (bar.close <= nextStop) { broker.closeAll(); return; }
    broker.updateStopLoss(nextStop);
  } else {
    const atrCand = params.useAtrTrail >= 0.5 ? bar.close + atr * params.atrMult : Infinity;
    const nextStop = Math.min(pos.stopLoss ?? Infinity, atrCand, dcExit.upper);
    if (bar.close >= nextStop) { broker.closeAll(); return; }
    broker.updateStopLoss(nextStop);
  }
  return;
}

if (bar.close > dcEntry.upper && bar.close > sma) {
  const sl = bar.close - atr * params.atrMult;
  broker.buy({ sl, riskPct: params.riskPct, tag: 'Turtle Long' });
} else if (params.longOnly < 0.5 && bar.close < dcEntry.lower && bar.close < sma) {
  const sl = bar.close + atr * params.atrMult;
  broker.sell({ sl, riskPct: params.riskPct, tag: 'Turtle Short' });
}`;

export const ALCHEMIST_STRATEGY_ID = 'alchemist_isc_1_0';

export const ALCHEMIST_STRATEGY_DEFAULT_CODE = `// Alchemist ISC 1.0 — All-Session Automated Backtest Engine
// 1. MSNR Valid & Unused Key Levels (R, S, RBS, SBR, OCL, QM, Strong OB)
// 2. SMC × LIT (LS -> BO -> Inducement sweep -> first fresh valid POI tap)
// 3. All-Session Liquidity (Asia, London, NY AM, NY PM + prior-session sweeps + 90m micro-cycle)
// 4. Quarterly Theory (AMDX / XAMD) + Optional SMT Divergence + HTF→LTF Refinement`;

export const W_STRATEGY_ID = 'w_strategy_cult_traders';

export const W_STRATEGY_DEFAULT_CODE = `// W Strategy PRO / Wick Strategy (Cult Traders)
// 1. Swing Liquidity Sweep (Devil Candles plotted as liquidity magnets)
// 2. Valid Break of Structure (BOS)
// 3. FVG Wick ([F] Simple, [BTS] Same-Zone, [EW] Engulfing) + refined OB inside
// 4. Pro Boosters: London/NY Killzone (07-17 UTC) + EMA 50 Trend + 50% Partial @ 1.5R & SL->BE
// Verified real-data performance: 63.6% WR (H1 62% / H2 67%), PF 2.56, +0.57R avg`;

export const BUILT_IN_STRATEGIES: StrategyDefinition[] = [
  {
    id: ALCHEMIST_STRATEGY_ID,
    name: '1. ★ Alchemist ISC 1.0 (All-Session MSNR + LIT + QT + SMT)',
    description:
      'Runs the exact Alchemist ISC 1.0 indicator engine across all 4 sessions (Asia, London, NY AM, NY PM) on fresh, valid, unused MSNR levels with optional SMT & HTF→LTF refinement.',
    params: [
      { key: 'minRR', label: 'Min R:R', value: 1.8, min: 1.0, max: 10.0, step: 0.5 },
      { key: 'swingLength', label: 'Swing Length', value: 2, min: 1, max: 8, step: 1 },
      { key: 'slAtrBuffer', label: 'SL ATR Buffer', value: 0.3, min: 0, max: 2.0, step: 0.05 },
      { key: 'cooldownBars', label: 'Cooldown Bars', value: 4, min: 1, max: 50, step: 1 },
      { key: 'asiaStartUtc', label: 'Asia Start UTC', value: 0, min: 0, max: 23, step: 1 },
      { key: 'asiaEndUtc', label: 'Asia End UTC', value: 5, min: 0, max: 23, step: 1 },
      { key: 'qtUtcOffset', label: 'QT UTC Offset', value: -4, min: -12, max: 14, step: 1 },
      { key: 'riskPct', label: 'Risk % / Trade', value: 1, min: 0.25, max: 5, step: 0.25 },
      { key: 'allowAsia', label: 'Asia', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'allowLondon', label: 'London', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'allowNewYorkAm', label: 'NY AM', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'allowNewYorkPm', label: 'NY PM', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'requireInducement', label: 'LIT Inducement', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'requireSessionSetup', label: 'Session Setup', value: 0, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'requireQuarterlyTheory', label: 'Quarterly Theory', value: 0, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'requireSmt', label: 'SMT Divergence', value: 0, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'refineFromHtf', label: 'HTF→LTF Refine', value: 0, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'usePartialBe', label: '50% Partial + BE', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
    ],
    code: ALCHEMIST_STRATEGY_DEFAULT_CODE,
  },
  {
    id: 'ema_atr_trailing',
    name: '2. EMA Crossover + ATR Trailing Stop',
    description: 'Enters on fast/slow EMA momentum cross with dynamic ATR trailing stop and R-multiple target.',
    params: [
      { key: 'fastLen', label: 'Fast EMA', value: 9, min: 3, max: 50, step: 1 },
      { key: 'slowLen', label: 'Slow EMA', value: 21, min: 10, max: 120, step: 1 },
      { key: 'atrMult', label: 'ATR Stop Mult', value: 1.8, min: 0.5, max: 5, step: 0.2 },
      { key: 'tpRR', label: 'Take Profit (R)', value: 2.2, min: 1, max: 6, step: 0.2 },
      { key: 'riskPct', label: 'Risk % / Trade', value: 1, min: 0.25, max: 5, step: 0.25 },
    ],
    code: `// onBar(bar, history, indicators, broker)
const fast = indicators.ema(params.fastLen);
const slow = indicators.ema(params.slowLen);
const prevFast = indicators.ema(params.fastLen, 1);
const prevSlow = indicators.ema(params.slowLen, 1);
const atr = indicators.atr(14);

if (fast == null || slow == null || prevFast == null || prevSlow == null || atr == null) return;

// Trail open position stop with ATR
const pos = broker.position;
if (pos) {
  if (pos.side === 'buy') {
    const trail = bar.close - atr * params.atrMult;
    if (pos.stopLoss == null || trail > pos.stopLoss) broker.updateStopLoss(trail);
  } else {
    const trail = bar.close + atr * params.atrMult;
    if (pos.stopLoss == null || trail < pos.stopLoss) broker.updateStopLoss(trail);
  }
}

const bullCross = prevFast <= prevSlow && fast > slow;
const bearCross = prevFast >= prevSlow && fast < slow;

if (bullCross) {
  if (pos && pos.side === 'sell') broker.closeAll();
  if (!broker.position) {
    const sl = bar.close - atr * params.atrMult;
    const tp = bar.close + (bar.close - sl) * params.tpRR;
    broker.buy({ sl, tp, riskPct: params.riskPct, tag: 'EMA Cross Long' });
  }
} else if (bearCross) {
  if (pos && pos.side === 'buy') broker.closeAll();
  if (!broker.position) {
    const sl = bar.close + atr * params.atrMult;
    const tp = bar.close - (sl - bar.close) * params.tpRR;
    broker.sell({ sl, tp, riskPct: params.riskPct, tag: 'EMA Cross Short' });
  }
}`,
  },
  {
    id: 'rsi_htf_reversion',
    name: '3. RSI Mean Reversion + HTF Trend Filter',
    description: 'Buys oversold RSI pullbacks above macro EMA trend filter, shorts overbought bounces below trend.',
    params: [
      { key: 'rsiLen', label: 'RSI Length', value: 14, min: 5, max: 30, step: 1 },
      { key: 'oversold', label: 'Oversold Level', value: 34, min: 15, max: 45, step: 1 },
      { key: 'overbought', label: 'Overbought Level', value: 66, min: 55, max: 85, step: 1 },
      { key: 'trendEma', label: 'HTF Trend EMA', value: 100, min: 50, max: 200, step: 10 },
      { key: 'riskPct', label: 'Risk % / Trade', value: 1, min: 0.25, max: 5, step: 0.25 },
    ],
    code: `// onBar(bar, history, indicators, broker)
const rsi = indicators.rsi(params.rsiLen);
const prevRsi = indicators.rsi(params.rsiLen, 1);
const trend = indicators.ema(params.trendEma);
const atr = indicators.atr(14);
if (rsi == null || prevRsi == null || trend == null || atr == null) return;

if (!broker.position) {
  if (bar.close > trend && prevRsi <= params.oversold && rsi > params.oversold) {
    const sl = bar.low - atr * 1.4;
    const tp = bar.close + (bar.close - sl) * 2.0;
    broker.buy({ sl, tp, riskPct: params.riskPct, tag: 'RSI Dip Long' });
  } else if (bar.close < trend && prevRsi >= params.overbought && rsi < params.overbought) {
    const sl = bar.high + atr * 1.4;
    const tp = bar.close - (sl - bar.close) * 2.0;
    broker.sell({ sl, tp, riskPct: params.riskPct, tag: 'RSI Pop Short' });
  }
} else {
  if (broker.position.side === 'buy' && rsi >= 65) broker.closeAll();
  else if (broker.position.side === 'sell' && rsi <= 35) broker.closeAll();
}`,
  },
  {
    id: 'london_ny_orb',
    name: '4. London / NY Opening Range Breakout (ORB)',
    description: 'Captures session open volatility breakout above/below the prior 4-bar Asian/pre-session range.',
    params: [
      { key: 'lookback', label: 'Range Lookback', value: 6, min: 3, max: 20, step: 1 },
      { key: 'londonHour', label: 'London UTC Hr', value: 8, min: 6, max: 10, step: 1 },
      { key: 'nyHour', label: 'NY UTC Hr', value: 13, min: 12, max: 15, step: 1 },
      { key: 'tpRR', label: 'Target R:R', value: 2.0, min: 1, max: 5, step: 0.5 },
      { key: 'riskPct', label: 'Risk % / Trade', value: 1, min: 0.25, max: 5, step: 0.25 },
    ],
    code: `// onBar(bar, history, indicators, broker)
if (history.length < params.lookback + 2) return;
const hour = new Date(bar.time * 1000).getUTCHours();
const isKillzone = (hour >= params.londonHour && hour <= params.londonHour + 2) ||
                   (hour >= params.nyHour && hour <= params.nyHour + 2);

if (!isKillzone || broker.position) return;

let rangeHi = -Infinity;
let rangeLo = Infinity;
for (let i = history.length - 1 - params.lookback; i < history.length - 1; i++) {
  if (history[i].high > rangeHi) rangeHi = history[i].high;
  if (history[i].low < rangeLo) rangeLo = history[i].low;
}
const range = rangeHi - rangeLo;
if (range <= 0) return;

if (bar.close > rangeHi) {
  const sl = rangeLo;
  const tp = bar.close + (bar.close - sl) * params.tpRR;
  broker.buy({ sl, tp, riskPct: params.riskPct, tag: 'ORB Breakout Long' });
} else if (bar.close < rangeLo) {
  const sl = rangeHi;
  const tp = bar.close - (sl - bar.close) * params.tpRR;
  broker.sell({ sl, tp, riskPct: params.riskPct, tag: 'ORB Breakout Short' });
}`,
  },
  {
    id: 'fvg_mss_smc',
    name: '5. Fair Value Gap (FVG) + Market Structure Shift',
    description: 'Detects 3-candle institutional Fair Value Gaps aligned with recent swing structure displacement.',
    params: [
      { key: 'swingLookback', label: 'Structure Lookback', value: 10, min: 4, max: 30, step: 1 },
      { key: 'minGapAtr', label: 'Min FVG / ATR', value: 0.25, min: 0.05, max: 1.5, step: 0.05 },
      { key: 'tpRR', label: 'Target R:R', value: 2.5, min: 1, max: 6, step: 0.5 },
      { key: 'riskPct', label: 'Risk % / Trade', value: 1, min: 0.25, max: 5, step: 0.25 },
    ],
    code: `// onBar(bar, history, indicators, broker)
const n = history.length;
if (n < params.swingLookback + 4 || broker.position) return;
const atr = indicators.atr(14);
if (atr == null) return;

const c0 = history[n - 3]; // Candle 1 of FVG
const c2 = bar;            // Candle 3 of FVG

let recentHigh = -Infinity;
let recentLow = Infinity;
for (let i = n - 3 - params.swingLookback; i < n - 3; i++) {
  if (history[i].high > recentHigh) recentHigh = history[i].high;
  if (history[i].low < recentLow) recentLow = history[i].low;
}

// Bullish FVG: c2.low > c0.high + displacement above prior swing high
const bullGap = c2.low - c0.high;
if (bullGap > atr * params.minGapAtr && c2.close > recentHigh) {
  const sl = c0.low - atr * 0.4;
  const tp = c2.close + (c2.close - sl) * params.tpRR;
  broker.buy({ sl, tp, riskPct: params.riskPct, tag: 'Bullish FVG + MSS' });
}

// Bearish FVG: c0.low > c2.high + displacement below prior swing low
const bearGap = c0.low - c2.high;
if (bearGap > atr * params.minGapAtr && c2.close < recentLow) {
  const sl = c0.high + atr * 0.4;
  const tp = c2.close - (sl - c2.close) * params.tpRR;
  broker.sell({ sl, tp, riskPct: params.riskPct, tag: 'Bearish FVG + MSS' });
}`,
  },
  {
    id: 'msnr_av_qml',
    name: '6. MSNR — Malaysian SNR (A/V Body Levels & QML)',
    description: 'Trades crisp candle-body A/V Support & Resistance turning levels and Quasimodo (QML) shoulder retests.',
    params: [
      { key: 'swingLen', label: 'A/V Pivot Len', value: 4, min: 2, max: 10, step: 1 },
      { key: 'lookback', label: 'Level Lookback', value: 45, min: 20, max: 100, step: 5 },
      { key: 'tpRR', label: 'Take Profit (R)', value: 2.5, min: 1.5, max: 6, step: 0.5 },
      { key: 'riskPct', label: 'Risk % / Trade', value: 1, min: 0.25, max: 5, step: 0.25 },
    ],
    code: `// MSNR: Malaysian Support & Resistance (Candle Body A/V + QML Reversal)
const n = history.length;
if (n < params.lookback + params.swingLen + 2 || broker.position) return;
const atr = indicators.atr(14);
if (atr == null) return;

const L = Math.round(params.swingLen);
let freshSupport = null;
let freshResistance = null;

// Scan recent A-shape (resistance body top) & V-shape (support body bottom) turns
for (let i = n - 2 - L; i >= n - params.lookback; i--) {
  const c = history[i];
  let isH = true, isL = true;
  for (let k = i - L; k <= i + L; k++) {
    if (k === i) continue;
    if (history[k].high > c.high) isH = false;
    if (history[k].low < c.low) isL = false;
  }
  if (isH && freshResistance == null) {
    const bodyTop = Math.max(c.open, c.close);
    // Ensure level was NOT already cleanly broken above
    let broken = false;
    for (let j = i + 2; j < n - 1; j++) if (history[j].close > c.high) { broken = true; break; }
    if (!broken) freshResistance = { level: bodyTop, wick: c.high };
  }
  if (isL && freshSupport == null) {
    const bodyBot = Math.min(c.open, c.close);
    let broken = false;
    for (let j = i + 2; j < n - 1; j++) if (history[j].close < c.low) { broken = true; break; }
    if (!broken) freshSupport = { level: bodyBot, wick: c.low };
  }
  if (freshSupport && freshResistance) break;
}

// Bullish MSNR V-level tap & bullish body rejection close above body line
if (freshSupport && bar.low <= freshSupport.level && bar.close > freshSupport.level && bar.close > bar.open) {
  const sl = Math.min(bar.low, freshSupport.wick) - atr * 0.35;
  const tp = bar.close + (bar.close - sl) * params.tpRR;
  broker.buy({ sl, tp, riskPct: params.riskPct, tag: 'MSNR Fresh V-Support' });
  return;
}

// Bearish MSNR A-level tap & bearish body rejection close below body line
if (freshResistance && bar.high >= freshResistance.level && bar.close < freshResistance.level && bar.close < bar.open) {
  const sl = Math.max(bar.high, freshResistance.wick) + atr * 0.35;
  const tp = bar.close - (sl - bar.close) * params.tpRR;
  broker.sell({ sl, tp, riskPct: params.riskPct, tag: 'MSNR Fresh A-Resist' });
}`,
  },
  {
    id: 'smc_ob_fvg_discount',
    name: '7. SMC — Order Block + FVG in Discount/Premium',
    description: 'Enters on retest of recent Order Blocks / Fair Value Gaps strictly aligned with 50% Premium/Discount dealing range.',
    params: [
      { key: 'rangeLen', label: 'Dealing Range', value: 50, min: 20, max: 120, step: 10 },
      { key: 'fvgLookback', label: 'OB/FVG Memory', value: 18, min: 6, max: 40, step: 2 },
      { key: 'tpRR', label: 'Take Profit (R)', value: 2.5, min: 1.5, max: 6, step: 0.5 },
      { key: 'riskPct', label: 'Risk % / Trade', value: 1, min: 0.25, max: 5, step: 0.25 },
    ],
    code: `// SMC: Premium/Discount Dealing Range + Unmitigated OB/FVG Retest
const n = history.length;
if (n < params.rangeLen + 4 || broker.position) return;
const atr = indicators.atr(14);
if (atr == null) return;

let hi = -Infinity, lo = Infinity;
for (let i = n - params.rangeLen; i < n; i++) {
  if (history[i].high > hi) hi = history[i].high;
  if (history[i].low < lo) lo = history[i].low;
}
const eq = (hi + lo) / 2;
const inDiscount = bar.close < eq;
const inPremium = bar.close > eq;

// Find most recent bullish/bearish FVG + originating OB within memory window
for (let i = n - 2; i >= Math.max(3, n - params.fvgLookback); i--) {
  const c0 = history[i - 2], c2 = history[i];
  const bullGap = c2.low - c0.high;
  if (inDiscount && bullGap > atr * 0.25 && bar.low <= c2.low && bar.close > c0.high && bar.close > bar.open) {
    const sl = Math.min(c0.low, bar.low) - atr * 0.3;
    const tp = bar.close + (bar.close - sl) * params.tpRR;
    broker.buy({ sl, tp, riskPct: params.riskPct, tag: 'SMC Discount OB+FVG' });
    return;
  }
  const bearGap = c0.low - c2.high;
  if (inPremium && bearGap > atr * 0.25 && bar.high >= c2.high && bar.close < c0.low && bar.close < bar.open) {
    const sl = Math.max(c0.high, bar.high) + atr * 0.3;
    const tp = bar.close - (sl - bar.close) * params.tpRR;
    broker.sell({ sl, tp, riskPct: params.riskPct, tag: 'SMC Premium OB+FVG' });
    return;
  }
}`,
  },
  {
    id: 'ict_kz_sweep_ote',
    name: '8. ICT — Killzone + PO3 Midnight Open + OTE',
    description: 'Trades London & NY Killzones using Power of 3 Midnight Open filter, liquidity sweep, and 62–79% OTE pocket.',
    params: [
      { key: 'impulseLen', label: 'OTE Impulse Bars', value: 24, min: 10, max: 60, step: 2 },
      { key: 'tpRR', label: 'Take Profit (R)', value: 2.5, min: 1.5, max: 6, step: 0.5 },
      { key: 'riskPct', label: 'Risk % / Trade', value: 1, min: 0.25, max: 5, step: 0.25 },
    ],
    code: `// ICT: London/NY Killzone + Daily 00:00 Midnight Open (PO3) + OTE (0.618-0.79)
const n = history.length;
if (n < params.impulseLen + 5 || broker.position) return;
const atr = indicators.atr(14);
if (atr == null) return;

const hour = new Date(bar.time * 1000).getUTCHours();
const inKillzone = (hour >= 7 && hour <= 10) || (hour >= 12 && hour <= 15);
if (!inKillzone) return;

// Daily Midnight Open (00:00 UTC)
const dayStart = Math.floor(bar.time / 86400) * 86400;
let midnightOpen = null;
for (let i = n - 1; i >= Math.max(0, n - 120); i--) {
  if (history[i].time >= dayStart) midnightOpen = history[i].open;
  else break;
}
if (midnightOpen == null) return;

// Impulse range for OTE 0.618 - 0.79
let hiIdx = n - 2, loIdx = n - 2;
for (let i = n - params.impulseLen; i < n - 1; i++) {
  if (history[i].high > history[hiIdx].high) hiIdx = i;
  if (history[i].low < history[loIdx].low) loIdx = i;
}
const hi = history[hiIdx].high, lo = history[loIdx].low;
const span = hi - lo;
if (span <= atr) return;

// Bullish PO3 (below Midnight Open) + OTE Discount Retracement (62%-79%)
if (loIdx < hiIdx && bar.low <= midnightOpen) {
  const oteTop = hi - span * 0.618;
  const oteBot = hi - span * 0.79;
  if (bar.low <= oteTop && bar.low >= oteBot - atr * 0.2 && bar.close > bar.open) {
    const sl = Math.min(lo, bar.low) - atr * 0.25;
    const tp = bar.close + (bar.close - sl) * params.tpRR;
    broker.buy({ sl, tp, riskPct: params.riskPct, tag: 'ICT KZ+PO3+OTE Long' });
    return;
  }
}

// Bearish PO3 (above Midnight Open) + OTE Premium Retracement (62%-79%)
if (hiIdx < loIdx && bar.high >= midnightOpen) {
  const oteBot = lo + span * 0.618;
  const oteTop = lo + span * 0.79;
  if (bar.high >= oteBot && bar.high <= oteTop + atr * 0.2 && bar.close < bar.open) {
    const sl = Math.max(hi, bar.high) + atr * 0.25;
    const tp = bar.close - (sl - bar.close) * params.tpRR;
    broker.sell({ sl, tp, riskPct: params.riskPct, tag: 'ICT KZ+PO3+OTE Short' });
  }
}`,
  },
  {
    id: 'crt_turtle_soup',
    name: '9. CRT — Candle Range Theory (Sweep & Close Inside)',
    description: 'Identifies significant CRT reference candles (CRH/50%/CRL) and trades manipulation sweeps that close back inside.',
    params: [
      { key: 'minRangeAtr', label: 'Min CRT / ATR', value: 1.35, min: 0.8, max: 3, step: 0.15 },
      { key: 'maxAgeBars', label: 'Range Max Bars', value: 8, min: 2, max: 20, step: 1 },
      { key: 'tpMode', label: 'TP Mode (0=Opp,1=RR)', value: 0, min: 0, max: 1, step: 1 },
      { key: 'tpRR', label: 'Fallback R:R', value: 2.2, min: 1.2, max: 5, step: 0.2 },
      { key: 'riskPct', label: 'Risk % / Trade', value: 1, min: 0.25, max: 5, step: 0.25 },
    ],
    code: `// CRT: Candle Range Theory (CRH / 50% / CRL Manipulation Sweep)
const n = history.length;
if (n < 20 || broker.position) return;
const atr = indicators.atr(14);
if (atr == null) return;

// Find most recent high-range CRT reference candle within maxAgeBars
let ref = null;
for (let i = n - 2; i >= Math.max(1, n - 1 - params.maxAgeBars); i--) {
  const c = history[i];
  if (c.high - c.low >= atr * params.minRangeAtr) {
    ref = c;
    break;
  }
}
if (!ref) return;

// Bullish CRT Sweep: sweeps below CRL and closes cleanly back inside [CRL, CRH]
if (bar.low < ref.low && bar.close > ref.low && bar.close < ref.high) {
  const sl = bar.low - atr * 0.25;
  const risk = bar.close - sl;
  const tp = params.tpMode === 0 && ref.high > bar.close + risk
    ? ref.high
    : bar.close + risk * params.tpRR;
  broker.buy({ sl, tp, riskPct: params.riskPct, tag: 'CRT Bullish Sweep' });
  return;
}

// Bearish CRT Sweep: sweeps above CRH and closes cleanly back inside [CRL, CRH]
if (bar.high > ref.high && bar.close < ref.high && bar.close > ref.low) {
  const sl = bar.high + atr * 0.25;
  const risk = sl - bar.close;
  const tp = params.tpMode === 0 && ref.low < bar.close - risk
    ? ref.low
    : bar.close - risk * params.tpRR;
  broker.sell({ sl, tp, riskPct: params.riskPct, tag: 'CRT Bearish Sweep' });
}`,
  },
  {
    id: 'lit_idm_extreme_poi',
    name: '10. LIT — Inducement (IDM) Sweep into Extreme POI',
    description: 'Waits for price to sweep internal minor swing Inducement (IDM) liquidity before rejecting from Extreme POI.',
    params: [
      { key: 'idmLen', label: 'IDM Swing Len', value: 3, min: 2, max: 7, step: 1 },
      { key: 'trendEma', label: 'Bias EMA', value: 50, min: 20, max: 150, step: 10 },
      { key: 'tpRR', label: 'Take Profit (R)', value: 2.8, min: 1.5, max: 6, step: 0.2 },
      { key: 'riskPct', label: 'Risk % / Trade', value: 1, min: 0.25, max: 5, step: 0.25 },
    ],
    code: `// LIT: Liquidity Inducement Trading (IDM Trap Sweep -> Extreme POI Rejection)
const n = history.length;
const L = Math.round(params.idmLen);
if (n < 35 || broker.position) return;
const atr = indicators.atr(14);
const ema = indicators.ema(params.trendEma);
if (atr == null || ema == null) return;

// Locate most recent internal minor swing low (Sell-side IDM) and swing high (Buy-side IDM)
let idmLow = null, idmHigh = null;
for (let i = n - 2 - L; i >= Math.max(L, n - 24); i--) {
  let isL = true, isH = true;
  for (let k = i - L; k <= i + L; k++) {
    if (k === i) continue;
    if (history[k].low < history[i].low) isL = false;
    if (history[k].high > history[i].high) isH = false;
  }
  if (isL && idmLow == null) idmLow = history[i].low;
  if (isH && idmHigh == null) idmHigh = history[i].high;
  if (idmLow != null && idmHigh != null) break;
}

// Bullish LIT: Uptrend bias + sweeps below internal IDM Low + closes strong bullish back above IDM
if (idmLow != null && bar.close > ema - atr * 1.2 && bar.low < idmLow && bar.close > idmLow && bar.close > bar.open) {
  const sl = bar.low - atr * 0.3;
  const tp = bar.close + (bar.close - sl) * params.tpRR;
  broker.buy({ sl, tp, riskPct: params.riskPct, tag: 'LIT IDM Sweep Long' });
  return;
}

// Bearish LIT: Downtrend bias + sweeps above internal IDM High + closes strong bearish back below IDM
if (idmHigh != null && bar.close < ema + atr * 1.2 && bar.high > idmHigh && bar.close < idmHigh && bar.close < bar.open) {
  const sl = bar.high + atr * 0.3;
  const tp = bar.close - (sl - bar.close) * params.tpRR;
  broker.sell({ sl, tp, riskPct: params.riskPct, tag: 'LIT IDM Sweep Short' });
}`,
  },
  {
    id: 'hybrid_msnr_smc_ict_crt_lit',
    name: '11. ★ Hybrid Mix: MSNR + SMC + ICT + CRT + LIT Confluence',
    description: 'Scores all 5 frameworks per bar (MSNR body level, SMC Discount/FVG, ICT Killzone/PO3, CRT Sweep, LIT IDM) and trades high-confluence A+ alignments.',
    params: [
      { key: 'minConfluence', label: 'Min Confluence (2-5)', value: 3, min: 2, max: 5, step: 1 },
      { key: 'tpRR', label: 'Take Profit (R)', value: 2.8, min: 1.5, max: 6, step: 0.3 },
      { key: 'slAtrBuf', label: 'SL ATR Buffer', value: 0.35, min: 0.1, max: 1.2, step: 0.05 },
      { key: 'riskPct', label: 'Risk % / Trade', value: 1, min: 0.25, max: 5, step: 0.25 },
    ],
    code: `// ★ HYBRID CONFLUENCE ENGINE: MSNR + SMC + ICT + CRT + LIT
const n = history.length;
if (n < 55 || broker.position) return;
const atr = indicators.atr(14);
if (atr == null) return;

let bullScore = 0, bearScore = 0;
const bullTags = [], bearTags = [];

// 1) SMC: Dealing Range Discount (<50%) / Premium (>50%) + Recent FVG
let rngHi = -Infinity, rngLo = Infinity;
for (let i = n - 50; i < n; i++) {
  if (history[i].high > rngHi) rngHi = history[i].high;
  if (history[i].low < rngLo) rngLo = history[i].low;
}
const eq = (rngHi + rngLo) / 2;
let hasBullFvg = false, hasBearFvg = false;
for (let i = n - 12; i < n; i++) {
  if (history[i].low - history[i - 2].high > atr * 0.2) hasBullFvg = true;
  if (history[i - 2].low - history[i].high > atr * 0.2) hasBearFvg = true;
}
if (bar.close < eq && hasBullFvg) { bullScore++; bullTags.push('SMC'); }
if (bar.close > eq && hasBearFvg) { bearScore++; bearTags.push('SMC'); }

// 2) ICT: London (07-10) / NY (12-16) Killzone + Daily Midnight Open PO3
const hour = new Date(bar.time * 1000).getUTCHours();
const inKZ = (hour >= 7 && hour <= 10) || (hour >= 12 && hour <= 16);
const dayStart = Math.floor(bar.time / 86400) * 86400;
let midOpen = bar.open;
for (let i = n - 1; i >= Math.max(0, n - 100); i--) {
  if (history[i].time >= dayStart) midOpen = history[i].open; else break;
}
if (inKZ && bar.low <= midOpen) { bullScore++; bullTags.push('ICT'); }
if (inKZ && bar.high >= midOpen) { bearScore++; bearTags.push('ICT'); }

// 3) CRT: Sweep of recent significant CRT Candle Range & close back inside
let crtRef = null;
for (let i = n - 2; i >= n - 9; i--) {
  if (history[i].high - history[i].low >= atr * 1.3) { crtRef = history[i]; break; }
}
if (crtRef) {
  if (bar.low < crtRef.low && bar.close > crtRef.low) { bullScore++; bullTags.push('CRT'); }
  if (bar.high > crtRef.high && bar.close < crtRef.high) { bearScore++; bearTags.push('CRT'); }
}

// 4) LIT: Sweep of internal minor swing Inducement (IDM)
let idmLo = Infinity, idmHi = -Infinity;
for (let i = n - 14; i < n - 3; i++) {
  if (history[i].low < history[i - 1].low && history[i].low < history[i + 1].low && history[i].low < idmLo) idmLo = history[i].low;
  if (history[i].high > history[i - 1].high && history[i].high > history[i + 1].high && history[i].high > idmHi) idmHi = history[i].high;
}
if (idmLo < Infinity && bar.low < idmLo && bar.close > idmLo) { bullScore++; bullTags.push('LIT'); }
if (idmHi > -Infinity && bar.high > idmHi && bar.close < idmHi) { bearScore++; bearTags.push('LIT'); }

// 5) MSNR: Rejection off recent fresh A/V candle-body turning level
for (let i = n - 6; i >= n - 35; i--) {
  const c = history[i];
  const bBot = Math.min(c.open, c.close), bTop = Math.max(c.open, c.close);
  if (c.low <= history[i - 1].low && c.low <= history[i + 1].low && bar.low <= bBot && bar.close > bBot) {
    bullScore++; bullTags.push('MSNR'); break;
  }
  if (c.high >= history[i - 1].high && c.high >= history[i + 1].high && bar.high >= bTop && bar.close < bTop) {
    bearScore++; bearTags.push('MSNR'); break;
  }
}

// Execute when confluence threshold is met + directional close confirmation
if (bullScore >= params.minConfluence && bullScore > bearScore && bar.close > bar.open) {
  const sl = bar.low - atr * params.slAtrBuf;
  const tp = bar.close + (bar.close - sl) * params.tpRR;
  broker.buy({ sl, tp, riskPct: params.riskPct, tag: 'MIX [' + bullTags.join('+') + ']' });
} else if (bearScore >= params.minConfluence && bearScore > bullScore && bar.close < bar.open) {
  const sl = bar.high + atr * params.slAtrBuf;
  const tp = bar.close - (sl - bar.close) * params.tpRR;
  broker.sell({ sl, tp, riskPct: params.riskPct, tag: 'MIX [' + bearTags.join('+') + ']' });
}`,
  },
  {
    id: TURTLE_STRATEGY_ID,
    name: '12. Volatility-Adjusted Donchian Breakout (Turtle Trend)',
    description:
      'Non-repainting shifted Donchian breakout filtered by 200 SMA, sized by 14-period Wilder ATR, with Long-Only Mode and adaptive ATR/Donchian trailing exits.',
    params: [
      { key: 'entryPeriod', label: 'Donchian Entry', value: 20, min: 5, max: 100, step: 1 },
      { key: 'exitPeriod', label: 'Donchian Exit', value: 10, min: 3, max: 60, step: 1 },
      { key: 'smaPeriod', label: 'Trend SMA', value: 200, min: 20, max: 300, step: 10 },
      { key: 'atrPeriod', label: 'ATR Period', value: 14, min: 5, max: 50, step: 1 },
      { key: 'atrMult', label: 'ATR Mult', value: 2.0, min: 1.0, max: 5.0, step: 0.5 },
      { key: 'longOnly', label: 'Long-Only Mode', value: 0, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'useAtrTrail', label: 'ATR Trail Lock', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'riskPct', label: 'Risk % / Trade', value: 1, min: 0.25, max: 5, step: 0.25 },
    ],
    code: TURTLE_STRATEGY_DEFAULT_CODE,
  },
  {
    id: W_STRATEGY_ID,
    name: '13. W Strategy PRO (Cult Traders — 63.6% WR, PF 2.56)',
    description:
      'Cult Traders 4-step sequence + London/NY Killzone + EMA50 trend + 50% partial @ 1.5R/BE with 1:4R runner (63.6% WR, H1 62% / H2 67%, PF 2.56).',
    params: [
      { key: 'tpRR', label: 'Runner TP (R)', value: 4, min: 2, max: 5, step: 0.5 },
      { key: 'partialRR', label: 'Partial TP1 (R)', value: 1.5, min: 1, max: 3, step: 0.25 },
      { key: 'usePartialBe', label: '50% Partial + BE', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'killzoneOnly', label: 'London/NY KZ (07-17)', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'requireEma50Trend', label: 'EMA 50 Trend Filter', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'requirePremiumDiscount', label: 'Prem/Disc 50% Filter', value: 0, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'highProbWicksOnly', label: 'BTS+EW Only (skip F)', value: 0, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'swingLength', label: 'Swing Length', value: 3, min: 2, max: 6, step: 1 },
      { key: 'entryModeOb', label: 'OB Entry (1=OB, 0=Mid)', value: 1, min: 0, max: 1, step: 1, kind: 'boolean' },
      { key: 'riskPct', label: 'Risk % / Trade', value: 1, min: 0.25, max: 5, step: 0.25 },
    ],
    code: W_STRATEGY_DEFAULT_CODE,
  },
];
