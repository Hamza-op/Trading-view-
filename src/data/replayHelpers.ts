import { Candle, ReplayStepSize, SymbolId, Timeframe } from './types';
import { TIMEFRAME_SECONDS } from './instruments';

const NY_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const nyOffsetHourCache = new Map<number, number>();

/**
 * Returns true when an instrument follows the New York 17:00 session rollover
 * (all OANDA Forex, Metals, and Index CFDs on TradingView) rather than 00:00 UTC (Binance Crypto).
 */
export function usesNySessionRollover(symbol?: SymbolId): boolean {
  return symbol != null && symbol !== 'BTCUSD';
}

function getNyOffsetSec(tsSec: number): number {
  const hourKey = Math.floor(tsSec / 3600);
  const cached = nyOffsetHourCache.get(hourKey);
  if (cached !== undefined) return cached;

  const sampleSec = hourKey * 3600;
  const parts = NY_FORMATTER.formatToParts(new Date(sampleSec * 1000));
  let y = 1970;
  let m = 1;
  let d = 1;
  let h = 0;
  let min = 0;
  let s = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.type === 'year') y = Number(p.value);
    else if (p.type === 'month') m = Number(p.value);
    else if (p.type === 'day') d = Number(p.value);
    else if (p.type === 'hour') h = Number(p.value);
    else if (p.type === 'minute') min = Number(p.value);
    else if (p.type === 'second') s = Number(p.value);
  }
  const nyLocalAsUtcSec = Math.floor(Date.UTC(y, m - 1, d, h, min, s) / 1000);
  const offsetSec = nyLocalAsUtcSec - sampleSec;
  if (nyOffsetHourCache.size > 65536) {
    nyOffsetHourCache.clear();
  }
  nyOffsetHourCache.set(hourKey, offsetSec);
  return offsetSec;
}

/**
 * Resolves the NY trading date `(year, month, day)` for a UTC instant where the
 * trading day rolls at 17:00 America/New_York (22:00 UTC EST / 21:00 UTC EDT).
 */
export function getNyTradingDateParts(tsSec: number): { year: number; month: number; day: number } {
  const sec = Math.floor(tsSec);
  const offsetSec = getNyOffsetSec(sec);
  // Adding +7h to NY wall-clock shifts 17:00 NY -> 00:00 of the next calendar day cleanly
  const shifted = new Date((sec + offsetSec + 7 * 3600) * 1000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/**
 * Converts `(year, month, day) 17:00:00 America/New_York` to exact UTC seconds.
 */
export function ny1700ToUtcSec(year: number, month: number, day: number): number {
  const approxUtc = Math.floor(Date.UTC(year, month - 1, day, 22, 0, 0) / 1000);
  const offsetSec = getNyOffsetSec(approxUtc);
  return Math.floor(Date.UTC(year, month - 1, day, 17, 0, 0) / 1000) - offsetSec;
}

/**
 * Computes exact chart bar open timestamp for a given unix timestamp (seconds),
 * timeframe, and instrument.
 * - Crypto (`BTCUSD`) and sub-4H timeframes (`1m`..`1H`): strict UTC alignment.
 * - Non-crypto HTF (`4H`, `1D`, `1W`, `1M`): TradingView OANDA New York 17:00 rollover
 *   (`22:00 UTC` EST / `21:00 UTC` EDT for `4H`; NY trading date `00:00 UTC` for `1D`/`1W`/`1M`).
 */
export function getUtcBucketStart(tsSec: number, tf: Timeframe, symbol?: SymbolId): number {
  const sec = Math.floor(tsSec);
  if (
    usesNySessionRollover(symbol) &&
    (tf === '4H' || tf === '1D' || tf === '1W' || tf === '1M')
  ) {
    const td = getNyTradingDateParts(sec);
    if (tf === '4H') {
      const sessionStart = ny1700ToUtcSec(td.year, td.month, td.day - 1);
      const slot = Math.max(0, Math.min(5, Math.floor((sec - sessionStart) / 14400)));
      return sessionStart + slot * 14400;
    }
    if (tf === '1D') {
      return Math.floor(Date.UTC(td.year, td.month - 1, td.day, 0, 0, 0) / 1000);
    }
    if (tf === '1W') {
      const dayMid = Math.floor(Date.UTC(td.year, td.month - 1, td.day, 0, 0, 0) / 1000);
      const monday = 345600;
      return Math.floor((dayMid - monday) / 604800) * 604800 + monday;
    }
    return Math.floor(Date.UTC(td.year, td.month - 1, 1, 0, 0, 0) / 1000);
  }

  if (tf === '1W') {
    // ISO week starting Monday 00:00:00 UTC (1970-01-01 was Thursday -> +3 days offset)
    return Math.floor((sec + 3 * 86400) / (7 * 86400)) * (7 * 86400) - 3 * 86400;
  }
  if (tf === '1M') {
    const d = new Date(sec * 1000);
    return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0) / 1000);
  }
  const tfSec = TIMEFRAME_SECONDS[tf];
  return Math.floor(sec / tfSec) * tfSec;
}

/**
 * Returns the real UTC execution range `[startTs, endExclusiveTs)` covered by the chart bar
 * labeled `bucketStartSec`. For `1D`/`1W`/`1M` on NY-session symbols, `bucketStartSec` is the
 * midnight UTC label while `startTs` starts at 17:00 NY the evening before.
 */
export function getBucketSessionRange(
  bucketStartSec: number,
  tf: Timeframe,
  symbol?: SymbolId
): { startTs: number; endExclusiveTs: number } {
  const aligned = getUtcBucketStart(bucketStartSec, tf, symbol);
  if (usesNySessionRollover(symbol)) {
    if (tf === '4H') {
      const td = getNyTradingDateParts(aligned);
      const sessionStart = ny1700ToUtcSec(td.year, td.month, td.day - 1);
      const slot = Math.max(0, Math.min(5, Math.floor((aligned - sessionStart) / 14400)));
      const endExclusiveTs =
        slot >= 5 ? ny1700ToUtcSec(td.year, td.month, td.day) : aligned + 14400;
      return { startTs: aligned, endExclusiveTs };
    }
    if (tf === '1D') {
      const d = new Date(aligned * 1000);
      const y = d.getUTCFullYear();
      const m = d.getUTCMonth() + 1;
      const day = d.getUTCDate();
      return {
        startTs: ny1700ToUtcSec(y, m, day - 1),
        endExclusiveTs: ny1700ToUtcSec(y, m, day),
      };
    }
    if (tf === '1W') {
      const d = new Date(aligned * 1000);
      const y = d.getUTCFullYear();
      const m = d.getUTCMonth() + 1;
      const day = d.getUTCDate();
      return {
        startTs: ny1700ToUtcSec(y, m, day - 1),
        endExclusiveTs: ny1700ToUtcSec(y, m, day + 6),
      };
    }
    if (tf === '1M') {
      const d = new Date(aligned * 1000);
      const y = d.getUTCFullYear();
      const m = d.getUTCMonth() + 1;
      return {
        startTs: ny1700ToUtcSec(y, m, 0),
        endExclusiveTs: ny1700ToUtcSec(y, m + 1, 0),
      };
    }
  }

  if (tf === '1W') {
    return { startTs: aligned, endExclusiveTs: aligned + 7 * 86400 };
  }
  if (tf === '1M') {
    const d = new Date(aligned * 1000);
    return {
      startTs: aligned,
      endExclusiveTs: Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0) / 1000),
    };
  }
  return { startTs: aligned, endExclusiveTs: aligned + TIMEFRAME_SECONDS[tf] };
}

/**
 * Computes the chart bar open timestamp of the candle immediately following `bucketStartSec`.
 */
export function getNextUtcBucketStart(
  bucketStartSec: number,
  tf: Timeframe,
  symbol?: SymbolId
): number {
  const aligned = getUtcBucketStart(bucketStartSec, tf, symbol);
  if (usesNySessionRollover(symbol)) {
    if (tf === '4H') {
      return getBucketSessionRange(aligned, tf, symbol).endExclusiveTs;
    }
    if (tf === '1D') {
      return aligned + 86400;
    }
  }
  if (tf === '1W') {
    return aligned + 7 * 86400;
  }
  if (tf === '1M') {
    const d = new Date(aligned * 1000);
    return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0) / 1000);
  }
  return aligned + TIMEFRAME_SECONDS[tf];
}

/**
 * Returns the timestamp (UTC seconds) of the final 1-minute bar inside the candle
 * labeled `bucketStartSec`.
 */
export function getCandleCloseTs(
  bucketStartSec: number,
  tf: Timeframe,
  symbol?: SymbolId
): number {
  return getBucketSessionRange(bucketStartSec, tf, symbol).endExclusiveTs - 60;
}

/**
 * Resolves the effective step timeframe for a given `ReplayStepSize` + chart timeframe.
 */
export function resolveStepTimeframe(stepSize: ReplayStepSize, chartTf: Timeframe): Timeframe {
  return stepSize === 'chart' ? chartTf : stepSize;
}

/**
 * Computes the next replay timestamp when stepping forward from `prevTs`.
 * Aligns cleanly to the final 1-minute bar of the next step bucket so stepping by
 * `Chart TF` completes exactly ONE full candle per step with zero 1-minute stub bleed,
 * and sub-timeframe steps (1m/5m/15m/1H) build developing candles smoothly.
 */
export function computeNextReplayTargetTs(
  prevTs: number,
  stepSize: ReplayStepSize,
  chartTf: Timeframe,
  maxTime: number,
  symbol?: SymbolId
): number {
  const effTf = resolveStepTimeframe(stepSize, chartTf);
  const currentBucket = getUtcBucketStart(prevTs, effTf, symbol);
  const currentBucketEnd = getCandleCloseTs(currentBucket, effTf, symbol);

  // If prevTs is currently mid-bucket (e.g. user just switched from 1m step to 15m Chart TF),
  // finish the current candle cleanly first unless already at/past its close minute.
  let target: number;
  if (prevTs < currentBucketEnd) {
    target = currentBucketEnd;
  } else {
    const nextBucket = getNextUtcBucketStart(currentBucket, effTf, symbol);
    target = getCandleCloseTs(nextBucket, effTf, symbol);
  }

  return Math.min(maxTime, target);
}

/**
 * Computes the target timestamp right after skipping a market closure / weekend gap
 * when the first available 1m bar after the gap is `firstOpenBarTs`.
 */
export function computePostGapTargetTs(
  firstOpenBarTs: number,
  stepSize: ReplayStepSize,
  chartTf: Timeframe,
  maxTime: number,
  symbol?: SymbolId
): number {
  const effTf = resolveStepTimeframe(stepSize, chartTf);
  const openBucket = getUtcBucketStart(firstOpenBarTs, effTf, symbol);
  return Math.min(maxTime, getCandleCloseTs(openBucket, effTf, symbol));
}

/**
 * Aggregates lower-timeframe candles cleanly into `tf` using symbol-aware UTC / NY-17:00 boundaries.
 */
export function aggregateCandlesByTimeframe(
  bars: Candle[],
  tf: Timeframe,
  symbol?: SymbolId
): Candle[] {
  if (bars.length === 0) return [];
  const out: Candle[] = [];
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const bucket = getUtcBucketStart(b.time, tf, symbol);
    const prev = out[out.length - 1];
    if (prev && prev.time === bucket) {
      if (b.high > prev.high) prev.high = b.high;
      if (b.low < prev.low) prev.low = b.low;
      prev.close = b.close;
      prev.volume += b.volume;
    } else {
      out.push({
        time: bucket,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
      });
    }
  }
  return out;
}

function isSortedByTimeAsc(bars: Candle[]): boolean {
  for (let i = 1; i < bars.length; i++) {
    if (bars[i].time < bars[i - 1].time) return false;
  }
  return true;
}

function findCandleIndexOrInsertPos(arr: Candle[], ts: number): { foundIdx: number; insertIdx: number } {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const mt = arr[mid].time;
    if (mt === ts) return { foundIdx: mid, insertIdx: mid };
    if (mt < ts) lo = mid + 1;
    else hi = mid - 1;
  }
  return { foundIdx: -1, insertIdx: lo };
}

/**
 * O(k) pure incremental merger that folds newly stepped 1-minute execution bars
 * onto an existing array of chart candles of timeframe `tf`, preserving exact
 * OHLCV aggregation parity without refetching the full window.
 */
export function mergeExecBarsIntoChartCandles(
  existing: Candle[],
  execBars: Candle[],
  tf: Timeframe,
  symbol?: SymbolId
): Candle[] {
  if (execBars.length === 0) return existing;

  let out: Candle[] | null = null;
  const ensureOut = () => (out ??= existing.slice());

  for (let i = 0; i < execBars.length; i++) {
    const b = execBars[i];
    const bucket = getUtcBucketStart(b.time, tf, symbol);
    const cur = out ?? existing;

    if (cur.length === 0) {
      ensureOut().push({
        time: bucket,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
      });
      continue;
    }

    const lastIdx = cur.length - 1;
    const last = cur[lastIdx];

    if (bucket === last.time) {
      const target = ensureOut();
      target[lastIdx] = {
        time: last.time,
        open: last.open,
        high: Math.max(last.high, b.high),
        low: Math.min(last.low, b.low),
        close: b.close,
        volume: last.volume + b.volume,
      };
    } else if (bucket > last.time) {
      ensureOut().push({
        time: bucket,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
      });
    }
    // Older bars (< last.time) are already reflected in history; ignore safely
  }

  return out ?? existing;
}

function isFlatBar(c: Candle): boolean {
  return c.open === c.high && c.high === c.low && c.low === c.close;
}

/**
 * Merges a live/updated candle into an existing candle of the same timestamp without allowing
 * a degenerate flat scanner tick (`O === H === L === C`) to erase already-observed wicks.
 */
function mergeSameBucketCandle(existing: Candle, incoming: Candle): Candle {
  const nextVol = incoming.volume > 0 ? incoming.volume : existing.volume;
  if (isFlatBar(incoming) && !isFlatBar(existing)) {
    return {
      time: existing.time,
      open: existing.open,
      high: Math.max(existing.high, incoming.high),
      low: Math.min(existing.low, incoming.low),
      close: incoming.close,
      volume: nextVol,
    };
  }
  return {
    time: incoming.time,
    open: incoming.open,
    high: incoming.high,
    low: incoming.low,
    close: incoming.close,
    volume: nextVol,
  };
}

/**
 * Pure real-time tick merger that folds a live forming 1m candle (and optional recent
 * authoritative 1m tail bars) into an existing chart candle array of timeframe `tf`
 * without double-counting volume, dropping finalized minute closes, or losing gap bars.
 */
export function applyLiveCandleTick(
  existing: Candle[],
  liveBar: Candle,
  tf: Timeframe,
  prevLive1m?: { time: number; volume: number } | null,
  recentBars?: Candle[],
  tfCandles?: Partial<Record<Timeframe, Candle>>,
  symbol?: SymbolId
): {
  candles: Candle[];
  changed: boolean;
  reconciledPastBar: boolean;
  nextLive1m: { time: number; volume: number };
} {
  const nextLive1m = { time: liveBar.time, volume: liveBar.volume };
  if (existing.length === 0) {
    return { candles: existing, changed: false, reconciledPastBar: false, nextLive1m };
  }

  // If an authoritative native timeframe bar is supplied (e.g. TradingView OANDA 5m/15m/30m/1H/4H/1D),
  // reconcile the matching/latest bucket directly so mid-candle opens match TradingView 1:1.
  const directTfBar = tf !== '1m' ? tfCandles?.[tf] : undefined;
  if (directTfBar) {
    let work: Candle[] | null = null;
    const ensureWork = () => (work ??= existing.slice());
    let changed = false;
    let reconciledPastBar = false;

    // First fold any finalized recent 1m bars older than directTfBar so intermediate buckets self-heal
    if (recentBars && recentBars.length > 0) {
      const olderMins = recentBars.filter((b) => getUtcBucketStart(b.time, tf, symbol) < directTfBar.time);
      if (olderMins.length > 0) {
        if (!isSortedByTimeAsc(olderMins)) {
          olderMins.sort((a, b) => a.time - b.time);
        }
        const rolled = aggregateCandlesByTimeframe(olderMins, tf, symbol);
        // Track last minute seen per rolled bucket so partial recentBars never clobber a newer close
        const lastMinByBucket = new Map<number, number>();
        for (let i = 0; i < olderMins.length; i++) {
          const m = olderMins[i];
          const bk = getUtcBucketStart(m.time, tf, symbol);
          const prevM = lastMinByBucket.get(bk);
          if (prevM === undefined || m.time > prevM) lastMinByBucket.set(bk, m.time);
        }
        for (let i = 0; i < rolled.length; i++) {
          const rb = rolled[i];
          const arr = work ?? existing;
          const { foundIdx, insertIdx } = findCandleIndexOrInsertPos(arr, rb.time);
          if (foundIdx >= 0) {
            const cur = arr[foundIdx];
            const nextH = Math.max(cur.high, rb.high);
            const nextL = Math.min(cur.low, rb.low);
            const lastMin = lastMinByBucket.get(rb.time);
            const isClosingMin =
              lastMin != null && getUtcBucketStart(lastMin + 60, tf, symbol) > rb.time;
            const nextC = isClosingMin ? rb.close : cur.close;
            if (nextH !== cur.high || nextL !== cur.low || nextC !== cur.close) {
              ensureWork()[foundIdx] = {
                ...cur,
                high: nextH,
                low: nextL,
                close: nextC,
                volume: rb.volume > cur.volume ? rb.volume : cur.volume,
              };
              changed = true;
              if (foundIdx < arr.length - 1) reconciledPastBar = true;
            }
          } else if (rb.time > arr[0].time) {
            ensureWork().splice(insertIdx, 0, rb);
            changed = true;
            reconciledPastBar = true;
          }
        }
      }
    }

    const curAfterRoll = work ?? existing;
    const prevLastIdx = curAfterRoll.length - 1;
    const last = curAfterRoll[prevLastIdx];

    if (directTfBar.time > last.time) {
      ensureWork().push({ ...directTfBar });
      changed = true;
    } else if (directTfBar.time === last.time) {
      const merged = mergeSameBucketCandle(last, directTfBar);
      if (
        last.open !== merged.open ||
        last.high !== merged.high ||
        last.low !== merged.low ||
        last.close !== merged.close ||
        last.volume !== merged.volume
      ) {
        ensureWork()[prevLastIdx] = merged;
        changed = true;
      }
    } else if (prevLastIdx - 1 >= 0 && curAfterRoll[prevLastIdx - 1].time === directTfBar.time) {
      const prevBar = curAfterRoll[prevLastIdx - 1];
      const merged = mergeSameBucketCandle(prevBar, directTfBar);
      if (
        prevBar.open !== merged.open ||
        prevBar.high !== merged.high ||
        prevBar.low !== merged.low ||
        prevBar.close !== merged.close
      ) {
        ensureWork()[prevLastIdx - 1] = merged;
        changed = true;
        reconciledPastBar = true;
      }
    }

    // Also update current bucket from liveBar if liveBar belongs to a newer bucket than directTfBar
    const liveBucket = getUtcBucketStart(liveBar.time, tf, symbol);
    const curFinal = work ?? existing;
    const curLastIdx = curFinal.length - 1;
    const curLast = curFinal[curLastIdx];
    if (liveBucket > curLast.time) {
      ensureWork().push({
        time: liveBucket,
        open: liveBar.open,
        high: liveBar.high,
        low: liveBar.low,
        close: liveBar.close,
        volume: liveBar.volume,
      });
      changed = true;
    } else if (liveBucket === curLast.time && liveBucket > directTfBar.time) {
      const nextHigh = Math.max(curLast.high, liveBar.high);
      const nextLow = Math.min(curLast.low, liveBar.low);
      if (
        nextHigh !== curLast.high ||
        nextLow !== curLast.low ||
        liveBar.close !== curLast.close
      ) {
        ensureWork()[curLastIdx] = {
          ...curLast,
          high: nextHigh,
          low: nextLow,
          close: liveBar.close,
        };
        changed = true;
      }
    }

    const getWork = (): Candle[] | null => work;
    const finalWork = getWork();
    if (!changed || !finalWork) {
      return { candles: existing, changed: false, reconciledPastBar: false, nextLive1m };
    }
    const bounded = finalWork.length >= 5500 ? finalWork.slice(finalWork.length - 5000) : finalWork;
    return { candles: bounded, changed: true, reconciledPastBar, nextLive1m };
  }

  // Reconcile recent authoritative 1m bars (e.g. last 2-12 completed + forming minutes)
  // so low timeframes (1m/3m/5m/15m) finalize closed bars with exact OHLC and auto-heal any gaps.
  if (recentBars && recentBars.length > 0) {
    const sorted = isSortedByTimeAsc(recentBars)
      ? recentBars
      : recentBars.slice().sort((a, b) => a.time - b.time);
    let changed = false;
    let reconciledPastBar = false;
    let curPrevLive1m = prevLive1m ?? null;
    let work: Candle[] | null = null;
    const ensureWork = () => (work ??= existing.slice());
    const getWork = (): Candle[] | null => work;

    if (tf === '1m') {
      for (let i = 0; i < sorted.length; i++) {
        const b = sorted[i];
        const arr = work ?? existing;
        const lastIdx = arr.length - 1;
        const last = arr[lastIdx];
        if (b.time > last.time) {
          ensureWork().push({ ...b });
          changed = true;
        } else {
          // Search near the tail for matching timestamp OR sorted insertion point to heal any gap
          const scanStart = Math.max(0, arr.length - 40);
          let foundIdx = -1;
          let insertIdx = arr.length;
          for (let j = arr.length - 1; j >= scanStart; j--) {
            if (arr[j].time === b.time) {
              foundIdx = j;
              break;
            }
            if (arr[j].time > b.time) {
              insertIdx = j;
            } else {
              break;
            }
          }
          if (foundIdx === -1 && b.time < arr[scanStart].time && b.time > arr[0].time) {
            const bin = findCandleIndexOrInsertPos(arr, b.time);
            foundIdx = bin.foundIdx;
            insertIdx = bin.insertIdx;
          }
          if (foundIdx >= 0) {
            const cur = arr[foundIdx];
            const merged = mergeSameBucketCandle(cur, b);
            if (
              cur.open !== merged.open ||
              cur.high !== merged.high ||
              cur.low !== merged.low ||
              cur.close !== merged.close ||
              cur.volume !== merged.volume
            ) {
              ensureWork()[foundIdx] = merged;
              changed = true;
              if (foundIdx < arr.length - 1) reconciledPastBar = true;
            }
          } else if (b.time > arr[0].time && insertIdx < arr.length) {
            ensureWork().splice(insertIdx, 0, { ...b });
            changed = true;
            reconciledPastBar = true;
          }
        }
      }
      const lastRecent = sorted[sorted.length - 1];
      const finalWork = getWork();
      if (!changed || !finalWork) {
        return {
          candles: existing,
          changed: false,
          reconciledPastBar: false,
          nextLive1m: { time: lastRecent.time, volume: lastRecent.volume },
        };
      }
      const bounded = finalWork.length >= 5500 ? finalWork.slice(finalWork.length - 5000) : finalWork;
      return {
        candles: bounded,
        changed: true,
        reconciledPastBar,
        nextLive1m: { time: lastRecent.time, volume: lastRecent.volume },
      };
    }

    // Higher timeframes (3m, 5m, 15m, 30m, 1H+): fold each recent 1m bar in order so
    // any finalized minute or backfilled gap updates or inserts its bucket cleanly.
    for (let i = 0; i < sorted.length; i++) {
      const b = sorted[i];
      const bucket = getUtcBucketStart(b.time, tf, symbol);
      const arr = work ?? existing;
      const lastIdx = arr.length - 1;
      const last = arr[lastIdx];

      if (bucket > last.time) {
        ensureWork().push({
          time: bucket,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume,
        });
        changed = true;
        if (!curPrevLive1m || b.time >= curPrevLive1m.time) {
          curPrevLive1m = { time: b.time, volume: b.volume };
        }
      } else if (bucket === last.time) {
        let nextVolume = last.volume;
        if (curPrevLive1m && curPrevLive1m.time === b.time) {
          nextVolume = last.volume + Math.max(0, b.volume - curPrevLive1m.volume);
        } else if (!curPrevLive1m || b.time > curPrevLive1m.time) {
          nextVolume = last.volume + Math.max(0, b.volume);
        }
        const nextHigh = Math.max(last.high, b.high);
        const nextLow = Math.min(last.low, b.low);
        const nextClose = !curPrevLive1m || b.time >= curPrevLive1m.time ? b.close : last.close;
        if (
          nextHigh !== last.high ||
          nextLow !== last.low ||
          nextClose !== last.close ||
          nextVolume !== last.volume
        ) {
          ensureWork()[lastIdx] = {
            time: last.time,
            open: last.open,
            high: nextHigh,
            low: nextLow,
            close: nextClose,
            volume: nextVolume,
          };
          changed = true;
        }
        // Never move curPrevLive1m backwards, or the next minute in sorted[] would double-count volume
        if (!curPrevLive1m || b.time >= curPrevLive1m.time) {
          curPrevLive1m = { time: b.time, volume: b.volume };
        }
      } else {
        // Reconcile or insert preceding bucket near the tail
        const scanStart = Math.max(0, arr.length - 20);
        let foundIdx = -1;
        let insertIdx = arr.length;
        for (let j = arr.length - 1; j >= scanStart; j--) {
          if (arr[j].time === bucket) {
            foundIdx = j;
            break;
          }
          if (arr[j].time > bucket) {
            insertIdx = j;
          } else {
            break;
          }
        }
        if (foundIdx === -1 && bucket < arr[scanStart].time && bucket > arr[0].time) {
          const bin = findCandleIndexOrInsertPos(arr, bucket);
          foundIdx = bin.foundIdx;
          insertIdx = bin.insertIdx;
        }
        if (foundIdx >= 0) {
          const prevC = arr[foundIdx];
          const nextHigh = Math.max(prevC.high, b.high);
          const nextLow = Math.min(prevC.low, b.low);
          const isLastMinuteOfBucket =
            getUtcBucketStart(b.time + 60, tf, symbol) > bucket;
          const nextClose = isLastMinuteOfBucket ? b.close : prevC.close;
          if (nextHigh !== prevC.high || nextLow !== prevC.low || nextClose !== prevC.close) {
            ensureWork()[foundIdx] = {
              ...prevC,
              high: nextHigh,
              low: nextLow,
              close: nextClose,
            };
            changed = true;
            reconciledPastBar = true;
          }
        } else if (bucket > arr[0].time && insertIdx < arr.length) {
          ensureWork().splice(insertIdx, 0, {
            time: bucket,
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
            volume: b.volume,
          });
          changed = true;
          reconciledPastBar = true;
        }
      }
    }

    const finalWork = getWork();
    const out = changed && finalWork ? (finalWork.length >= 5500 ? finalWork.slice(finalWork.length - 5000) : finalWork) : existing;
    const lastRecent = sorted[sorted.length - 1];
    return {
      candles: out,
      changed,
      reconciledPastBar,
      nextLive1m:
        curPrevLive1m && curPrevLive1m.time >= lastRecent.time
          ? curPrevLive1m
          : { time: lastRecent.time, volume: lastRecent.volume },
    };
  }

  const bucket = getUtcBucketStart(liveBar.time, tf, symbol);
  const lastIdx = existing.length - 1;
  const last = existing[lastIdx];

  if (bucket < last.time) {
    return {
      candles: existing,
      changed: false,
      reconciledPastBar: false,
      nextLive1m: prevLive1m ?? nextLive1m,
    };
  }

  if (bucket > last.time) {
    const appended: Candle = {
      time: bucket,
      open: liveBar.open,
      high: liveBar.high,
      low: liveBar.low,
      close: liveBar.close,
      volume: liveBar.volume,
    };
    const next = existing.length >= 5500 ? [...existing.slice(existing.length - 4999), appended] : [...existing, appended];
    return { candles: next, changed: true, reconciledPastBar: false, nextLive1m };
  }

  // Same timeframe bucket: update forming candle in place
  let nextVolume = last.volume;
  if (tf === '1m') {
    nextVolume = Math.max(last.volume, liveBar.volume);
  } else if (prevLive1m && prevLive1m.time === liveBar.time) {
    nextVolume = last.volume + Math.max(0, liveBar.volume - prevLive1m.volume);
  } else if (!prevLive1m || liveBar.time > prevLive1m.time) {
    nextVolume = last.volume + Math.max(0, liveBar.volume);
  }

  const nextHigh = Math.max(last.high, liveBar.high);
  const nextLow = Math.min(last.low, liveBar.low);
  const nextClose = liveBar.close;

  if (
    nextHigh === last.high &&
    nextLow === last.low &&
    nextClose === last.close &&
    nextVolume === last.volume
  ) {
    return { candles: existing, changed: false, reconciledPastBar: false, nextLive1m };
  }

  const out = existing.slice();
  out[lastIdx] = {
    time: last.time,
    open: last.open,
    high: nextHigh,
    low: nextLow,
    close: nextClose,
    volume: nextVolume,
  };
  return { candles: out, changed: true, reconciledPastBar: false, nextLive1m };
}

/**
 * Maps an arbitrary 1-minute execution timestamp (e.g. a trade entry/exit time)
 * to the exact chart candle timestamp that contains it, ensuring Lightweight Charts
 * markers always bind cleanly to an existing bar on any timeframe.
 */
export function snapMarkerTimeToCandles(candles: Candle[], ts: number): number | null {
  if (candles.length === 0) return null;
  if (ts < candles[0].time) return null;

  // Binary search for the rightmost candle with `candle.time <= ts`
  let lo = 0;
  let hi = candles.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time <= ts) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best >= 0 ? candles[best].time : null;
}

export interface UtcDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
}

/**
 * Converts a Unix timestamp (seconds) into explicit UTC date/time parts.
 */
export function timestampToUtcParts(tsSec: number): UtcDateParts {
  const d = new Date(Math.floor(tsSec) * 1000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}

/**
 * Returns every calendar year (ascending) covered by [minTimeSec, maxTimeSec].
 */
export function getAvailableYears(minTimeSec: number, maxTimeSec: number): number[] {
  const lo = Math.min(minTimeSec, maxTimeSec);
  const hi = Math.max(minTimeSec, maxTimeSec);
  const minY = new Date(lo * 1000).getUTCFullYear();
  const maxY = new Date(hi * 1000).getUTCFullYear();
  const years: number[] = [];
  for (let y = minY; y <= maxY; y++) {
    years.push(y);
  }
  return years;
}

/**
 * Returns the exact number of days in a UTC calendar month (handles leap years).
 */
export function getDaysInUtcMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Returns valid 1-based UTC months (1..12) for `year` within [minTimeSec, maxTimeSec].
 */
export function getAvailableMonthsForYear(
  year: number,
  minTimeSec: number,
  maxTimeSec: number
): number[] {
  const lo = Math.min(minTimeSec, maxTimeSec);
  const hi = Math.max(minTimeSec, maxTimeSec);
  const minD = new Date(lo * 1000);
  const maxD = new Date(hi * 1000);
  const startM = year === minD.getUTCFullYear() ? minD.getUTCMonth() + 1 : 1;
  const endM = year === maxD.getUTCFullYear() ? maxD.getUTCMonth() + 1 : 12;
  const months: number[] = [];
  for (let m = startM; m <= endM; m++) {
    months.push(m);
  }
  return months;
}

/**
 * Returns valid 1-based UTC days for `(year, month)` within [minTimeSec, maxTimeSec].
 */
export function getAvailableDaysForYearMonth(
  year: number,
  month: number,
  minTimeSec: number,
  maxTimeSec: number
): number[] {
  const lo = Math.min(minTimeSec, maxTimeSec);
  const hi = Math.max(minTimeSec, maxTimeSec);
  const minD = new Date(lo * 1000);
  const maxD = new Date(hi * 1000);
  const maxDaysInMonth = getDaysInUtcMonth(year, month);
  const startDay =
    year === minD.getUTCFullYear() && month === minD.getUTCMonth() + 1
      ? minD.getUTCDate()
      : 1;
  const endDay =
    year === maxD.getUTCFullYear() && month === maxD.getUTCMonth() + 1
      ? Math.min(maxDaysInMonth, maxD.getUTCDate())
      : maxDaysInMonth;
  const days: number[] = [];
  for (let day = startDay; day <= endDay; day++) {
    days.push(day);
  }
  return days;
}

/**
 * Clamps arbitrary UTC date/time parts strictly inside [minTimeSec, maxTimeSec],
 * resolving invalid calendar days (e.g. Feb 30 -> Feb 28/29) safely.
 */
export function clampUtcDateParts(
  parts: UtcDateParts,
  minTimeSec: number,
  maxTimeSec: number
): UtcDateParts & { timestampSec: number } {
  const lo = Math.floor(Math.min(minTimeSec, maxTimeSec));
  const hi = Math.floor(Math.max(minTimeSec, maxTimeSec));
  const safeDay = Math.max(1, Math.min(getDaysInUtcMonth(parts.year, parts.month), parts.day));
  const rawTs = Math.floor(
    Date.UTC(parts.year, parts.month - 1, safeDay, parts.hour, parts.minute, 0) / 1000
  );
  const clampedTs = Math.max(lo, Math.min(hi, rawTs));
  return {
    ...timestampToUtcParts(clampedTs),
    timestampSec: clampedTs,
  };
}

/**
 * Detects legacy short live-feed snapshots (e.g., 300-bar Binance 15m pull spanning ~3 days)
 * stored in IndexedDB that would otherwise shadow a full multi-year SQLite dataset.
 */
export function isStaleShortLiveSnapshot(
  customCandles: Candle[] | undefined,
  serverBarCount: number,
  serverMinTs: number | null,
  serverMaxTs: number | null
): boolean {
  if (!customCandles || customCandles.length === 0) return false;
  if (serverBarCount < 50_000 || serverMinTs == null || serverMaxTs == null) return false;
  if (customCandles.length > 500) return false;
  const customSpan = customCandles[customCandles.length - 1].time - customCandles[0].time;
  const serverSpan = serverMaxTs - serverMinTs;
  return customSpan < 14 * 86400 && serverSpan > 90 * 86400;
}

