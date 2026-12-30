import { Candle, SymbolId, Timeframe } from '../../data/types';
import { calcATR } from '../calculations';
import {
  ExternalSwingLeg,
  calcAuraSingleTfKeyLevels,
  computeExternalSwingLeg,
} from './auraMsnr';
import { syncHtfCandlesWithLtf } from './msnrKeyLevels';

export interface AuraEntryConfirmationSignal {
  id: string;
  side: 'buy' | 'sell';
  idx: number;
  time: number;
  entryPrice: number;
  slPrice: number;
  tpPrice: number;
  keyLevelPrice: number;
  keyLevelLabel: string;
  keyLevelTf: Timeframe;
  candlePattern: 'REJ' | 'ENG'; // Rejection candle (wick > body) or True Engulfing
  mssLevel: number; // Exact line-chart body close broken for Body-to-Body MSS
  label: string;
}

export interface AuraEntryConfirmResult {
  externalLeg: ExternalSwingLeg | null;
  signals: AuraEntryConfirmationSignal[];
}

export interface AuraEntryConfirmOptions {
  swingLength?: number;
  require50Filter?: boolean;
  maxSignals?: number;
}

function bodyTop(c: Candle): number {
  return Math.max(c.open, c.close);
}

function bodyBot(c: Candle): number {
  return Math.min(c.open, c.close);
}

/**
 * Lecture 2 & 8 Aura Forex 3-Step Entry Confirmation + External Leg 50% Fib Engine (zero lookahead):
 *   Step 1: Price taps an unused Aura Key Level on the correct side of 50% (Discount for Buy, Premium for Sell)
 *   Step 2: Rejection Candle (wick > body) OR True Engulfing Candle prints on/after tap
 *   Step 3: Body-to-Body MSS (candle body closes strictly past the swing body on the Line Chart — NEVER wick-to-wick!)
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
  if (n < 20) return { externalLeg: null, signals: [] };

  const swLen = Math.max(2, Math.min(6, Math.round(options.swingLength ?? 3)));
  const require50 = options.require50Filter !== false;
  const maxSignals = Math.max(1, Math.min(8, Math.round(options.maxSignals ?? 4)));
  const externalLeg = computeExternalSwingLeg(activeCandles, swLen);

  const atrArr = calcATR(activeCandles, Math.min(14, Math.max(2, n - 2)));
  const lastAtr = atrArr[n - 1];
  const lastClose = activeCandles[n - 1].close;
  const safeAtr =
    lastAtr != null && Number.isFinite(lastAtr) && lastAtr > 0
      ? lastAtr
      : Math.max(Math.abs(lastClose) * 0.001, 1e-6);

  // Build historical key-level candidate pool from prefix windows (strictly causal)
  // Collect HTF + active key levels from a recent causal lookback
  const lookback = Math.min(80, n - 12);
  const scanStart = Math.max(10, n - lookback);
  const signals: AuraEntryConfirmationSignal[] = [];

  // Pre-compute HTF key levels at the start of the scan window (causal snapshot)
  const prefixSlice = activeCandles.slice(0, scanStart);
  const levelPool: Array<{
    price: number;
    side: 'bull' | 'bear';
    invalidationPrice: number;
    label: string;
    tf: Timeframe;
    confirmTime: number;
  }> = [];

  for (const htf of higherTimeframes) {
    const rawHtf = htfCandlesByTf[htf];
    if (!rawHtf || rawHtf.length < 6) continue;
    const syncedPrefix = syncHtfCandlesWithLtf(rawHtf, prefixSlice, htf, symbol);
    if (syncedPrefix.length < 6) continue;
    const htfLevels = calcAuraSingleTfKeyLevels(syncedPrefix, htf, {
      swingLength: 0,
      enforceTurtleSoupAV: true,
      enforceLiquidityInvalidation: false,
    });
    for (const lv of htfLevels) {
      levelPool.push({
        price: lv.price,
        side: lv.side,
        invalidationPrice: lv.invalidationPrice,
        label: lv.label,
        tf: htf,
        confirmTime: lv.confirmTime,
      });
    }
  }

  const activePrefixLevels = calcAuraSingleTfKeyLevels(prefixSlice, activeTimeframe, {
    swingLength: swLen,
    enforceTurtleSoupAV: true,
    enforceLiquidityInvalidation: false,
  });
  for (const lv of activePrefixLevels) {
    levelPool.push({
      price: lv.price,
      side: lv.side,
      invalidationPrice: lv.invalidationPrice,
      label: lv.label,
      tf: activeTimeframe,
      confirmTime: lv.confirmTime,
    });
  }

  // Track which levels were already consumed on first tap (trade once!)
  const consumed = new Set<number>();

  for (let i = scanStart; i < n; i++) {
    const bar = activeCandles[i];
    const barAtr = atrArr[i] && Number.isFinite(atrArr[i]!) ? atrArr[i]! : safeAtr;

    for (let li = 0; li < levelPool.length; li++) {
      if (consumed.has(li)) continue;
      const lv = levelPool[li];
      if (bar.time < lv.confirmTime) continue;

      // Step 1: First fresh tap of key level
      const tapped = lv.side === 'bull' ? bar.low <= lv.price : bar.high >= lv.price;
      if (!tapped) continue;
      consumed.add(li);

      // Optional 50% Premium/Discount check using causal local external leg up to bar i
      if (require50) {
        const legNow = computeExternalSwingLeg(activeCandles.slice(0, i + 1), swLen);
        if (legNow) {
          if (lv.side === 'bull' && lv.price > legNow.eq50) continue;
          if (lv.side === 'bear' && lv.price < legNow.eq50) continue;
        }
      }

      // Step 2: Rejection Candle (wick > body) OR True Engulfing Candle within [i, i+2]
      let patternIdx = -1;
      let patternKind: 'REJ' | 'ENG' | null = null;
      const patEnd = Math.min(n - 1, i + 2);
      for (let p = i; p <= patEnd; p++) {
        const c = activeCandles[p];
        const cp = activeCandles[p - 1];
        const bSize = Math.abs(c.close - c.open);
        if (lv.side === 'bull') {
          const isEng = c.close > c.open && c.close > cp.high;
          const lowerWick = bodyBot(c) - c.low;
          const isRej = lowerWick > bSize && c.close >= lv.price && lowerWick >= barAtr * 0.28;
          if (isEng) {
            patternIdx = p;
            patternKind = 'ENG';
            break;
          }
          if (isRej) {
            patternIdx = p;
            patternKind = 'REJ';
            break;
          }
        } else {
          const isEng = c.close < c.open && c.close < cp.low;
          const upperWick = c.high - bodyTop(c);
          const isRej = upperWick > bSize && c.close <= lv.price && upperWick >= barAtr * 0.28;
          if (isEng) {
            patternIdx = p;
            patternKind = 'ENG';
            break;
          }
          if (isRej) {
            patternIdx = p;
            patternKind = 'REJ';
            break;
          }
        }
      }
      if (patternIdx < 0 || !patternKind) continue;

      // Step 3: Body-to-Body MSS (Line-Chart close strictly breaking prior minor swing body!)
      const mssTrigger = (() => {
        const backFrom = Math.max(0, patternIdx - 6);
        let swingBody = lv.side === 'bull' ? -Infinity : Infinity;
        for (let k = backFrom; k <= patternIdx; k++) {
          const bc = activeCandles[k].close;
          if (lv.side === 'bull') swingBody = Math.max(swingBody, bc);
          else swingBody = Math.min(swingBody, bc);
        }
        return swingBody;
      })();

      let mssIdx = -1;
      let sweepExt = lv.side === 'bull' ? bar.low : bar.high;
      const mssEnd = Math.min(n - 1, patternIdx + 6);
      for (let m = patternIdx + 1; m <= mssEnd; m++) {
        const cm = activeCandles[m];
        if (lv.side === 'bull') {
          sweepExt = Math.min(sweepExt, cm.low);
          if (cm.close < lv.invalidationPrice) break;
          if (cm.close > mssTrigger) {
            mssIdx = m;
            break;
          }
        } else {
          sweepExt = Math.max(sweepExt, cm.high);
          if (cm.close > lv.invalidationPrice) break;
          if (cm.close < mssTrigger) {
            mssIdx = m;
            break;
          }
        }
      }
      if (mssIdx < 0) continue;

      // Avoid duplicate signals clustered within 4 bars
      if (signals.some((s) => Math.abs(s.idx - mssIdx) <= 4 && s.side === (lv.side === 'bull' ? 'buy' : 'sell'))) {
        continue;
      }

      const entryBar = activeCandles[mssIdx];
      const slBuf = barAtr * 0.25;
      const slPrice = lv.side === 'bull' ? sweepExt - slBuf : sweepExt + slBuf;
      const risk = Math.max(Math.abs(entryBar.close - slPrice), barAtr * 0.4);
      const tpPrice = lv.side === 'bull' ? entryBar.close + risk * 2.5 : entryBar.close - risk * 2.5;

      signals.push({
        id: `AURA_${lv.side}_${mssIdx}`,
        side: lv.side === 'bull' ? 'buy' : 'sell',
        idx: mssIdx,
        time: entryBar.time,
        entryPrice: entryBar.close,
        slPrice,
        tpPrice,
        keyLevelPrice: lv.price,
        keyLevelLabel: lv.label,
        keyLevelTf: lv.tf,
        candlePattern: patternKind,
        mssLevel: mssTrigger,
        label: `${lv.side === 'bull' ? 'BUY' : 'SELL'} ${lv.tf} ${lv.label} (${patternKind}+MSS)`,
      });
    }
  }

  return {
    externalLeg,
    signals: signals.length > maxSignals ? signals.slice(signals.length - maxSignals) : signals,
  };
}
