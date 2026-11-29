import { Candle, ReplayStepSize, Timeframe } from './types';
import { TIMEFRAME_SECONDS } from './instruments';

/**
 * Computes exact UTC candle open timestamp for a given unix timestamp (seconds)
 * and timeframe. Mirrors SQLite's `getUtcBucketStart` in `server/marketApi.ts`
 * 1:1 so client-side incremental replay merging has zero divergence from SQLite.
 */
export function getUtcBucketStart(tsSec: number, tf: Timeframe): number {
  const sec = Math.floor(tsSec);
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
 * Computes the UTC open timestamp of the candle immediately following `bucketStartSec`.
 */
export function getNextUtcBucketStart(bucketStartSec: number, tf: Timeframe): number {
  const aligned = getUtcBucketStart(bucketStartSec, tf);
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
 * starting at `bucketStartSec` (e.g., 12:14:00 for a 12:00:00 15m candle).
 */
export function getCandleCloseTs(bucketStartSec: number, tf: Timeframe): number {
  return getNextUtcBucketStart(bucketStartSec, tf) - 60;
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
  maxTime: number
): number {
  const effTf = resolveStepTimeframe(stepSize, chartTf);
  const currentBucket = getUtcBucketStart(prevTs, effTf);
  const currentBucketEnd = getCandleCloseTs(currentBucket, effTf);

  // If prevTs is currently mid-bucket (e.g. user just switched from 1m step to 15m Chart TF),
  // finish the current candle cleanly first unless already at/past its close minute.
  let target: number;
  if (prevTs < currentBucketEnd) {
    target = currentBucketEnd;
  } else {
    const nextBucket = getNextUtcBucketStart(currentBucket, effTf);
    target = getCandleCloseTs(nextBucket, effTf);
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
  maxTime: number
): number {
  const effTf = resolveStepTimeframe(stepSize, chartTf);
  const openBucket = getUtcBucketStart(firstOpenBarTs, effTf);
  return Math.min(maxTime, getCandleCloseTs(openBucket, effTf));
}

/**
 * O(k) pure incremental merger that folds newly stepped 1-minute execution bars
 * onto an existing array of chart candles of timeframe `tf`, preserving exact UTC
 * OHLCV aggregation parity with SQLite without refetching the full window.
 */
export function mergeExecBarsIntoChartCandles(
  existing: Candle[],
  execBars: Candle[],
  tf: Timeframe
): Candle[] {
  if (execBars.length === 0) return existing;

  const out = existing.slice();

  for (let i = 0; i < execBars.length; i++) {
    const b = execBars[i];
    const bucket = getUtcBucketStart(b.time, tf);

    if (out.length === 0) {
      out.push({
        time: bucket,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
      });
      continue;
    }

    const lastIdx = out.length - 1;
    const last = out[lastIdx];

    if (bucket === last.time) {
      out[lastIdx] = {
        time: last.time,
        open: last.open,
        high: Math.max(last.high, b.high),
        low: Math.min(last.low, b.low),
        close: b.close,
        volume: last.volume + b.volume,
      };
    } else if (bucket > last.time) {
      out.push({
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

  return out;
}

/**
 * Pure real-time tick merger that folds a live forming 1m candle (and optional recent
 * authoritative 1m tail bars) into an existing chart candle array of timeframe `tf`
 * without double-counting volume or dropping finalized minute closes across polls.
 */
export function applyLiveCandleTick(
  existing: Candle[],
  liveBar: Candle,
  tf: Timeframe,
  prevLive1m?: { time: number; volume: number } | null,
  recentBars?: Candle[],
  tfCandles?: Partial<Record<Timeframe, Candle>>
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

  // If an authoritative native timeframe bar is supplied (e.g. TradingView OANDA 5m/15m/30m/1H/4H),
  // reconcile the matching/latest bucket directly so mid-candle opens match TradingView 1:1.
  const directTfBar = tf !== '1m' ? tfCandles?.[tf] : undefined;
  if (directTfBar) {
    const work = existing.slice();
    const prevLastIdx = work.length - 1;
    const last = work[prevLastIdx];
    let changed = false;
    let reconciledPastBar = false;

    if (directTfBar.time > last.time) {
      work.push({ ...directTfBar });
      changed = true;
    } else if (directTfBar.time === last.time) {
      const nextVol = directTfBar.volume > 0 ? directTfBar.volume : last.volume;
      if (
        last.open !== directTfBar.open ||
        last.high !== directTfBar.high ||
        last.low !== directTfBar.low ||
        last.close !== directTfBar.close ||
        last.volume !== nextVol
      ) {
        work[prevLastIdx] = {
          time: directTfBar.time,
          open: directTfBar.open,
          high: directTfBar.high,
          low: directTfBar.low,
          close: directTfBar.close,
          volume: nextVol,
        };
        changed = true;
      }
    } else if (prevLastIdx - 1 >= 0 && work[prevLastIdx - 1].time === directTfBar.time) {
      const prevBar = work[prevLastIdx - 1];
      const nextVol = directTfBar.volume > 0 ? directTfBar.volume : prevBar.volume;
      if (
        prevBar.open !== directTfBar.open ||
        prevBar.high !== directTfBar.high ||
        prevBar.low !== directTfBar.low ||
        prevBar.close !== directTfBar.close
      ) {
        work[prevLastIdx - 1] = {
          time: directTfBar.time,
          open: directTfBar.open,
          high: directTfBar.high,
          low: directTfBar.low,
          close: directTfBar.close,
          volume: nextVol,
        };
        changed = true;
        reconciledPastBar = true;
      }
    }

    // Also update current bucket from liveBar if liveBar belongs to a newer bucket than directTfBar
    const liveBucket = getUtcBucketStart(liveBar.time, tf);
    const curLastIdx = work.length - 1;
    const curLast = work[curLastIdx];
    if (liveBucket > curLast.time) {
      work.push({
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
        work[curLastIdx] = {
          ...curLast,
          high: nextHigh,
          low: nextLow,
          close: liveBar.close,
        };
        changed = true;
      }
    }

    if (!changed) {
      return { candles: existing, changed: false, reconciledPastBar: false, nextLive1m };
    }
    const bounded = work.length >= 5500 ? work.slice(work.length - 5000) : work;
    return { candles: bounded, changed: true, reconciledPastBar, nextLive1m };
  }

  // Reconcile recent authoritative 1m bars (e.g. last 2-3 completed + forming minutes)
  // so low timeframes (1m/3m/5m/15m) finalize closed bars with exact OHLC and zero drift.
  if (recentBars && recentBars.length > 0) {
    const sorted = recentBars.slice().sort((a, b) => a.time - b.time);
    const prevLastIdx = existing.length - 1;
    let out: Candle[] | null = null;
    let changed = false;
    let reconciledPastBar = false;
    let curPrevLive1m = prevLive1m ?? null;

    if (tf === '1m') {
      const work = existing.slice();
      for (let i = 0; i < sorted.length; i++) {
        const b = sorted[i];
        const lastIdx = work.length - 1;
        const last = work[lastIdx];
        if (b.time > last.time) {
          work.push({ ...b });
          changed = true;
        } else {
          // Search near the tail for matching timestamp
          const scanStart = Math.max(0, work.length - 8);
          for (let j = work.length - 1; j >= scanStart; j--) {
            if (work[j].time === b.time) {
              const cur = work[j];
              if (
                cur.open !== b.open ||
                cur.high !== b.high ||
                cur.low !== b.low ||
                cur.close !== b.close ||
                cur.volume !== b.volume
              ) {
                work[j] = { ...b };
                changed = true;
                if (j < prevLastIdx) reconciledPastBar = true;
              }
              break;
            }
          }
        }
      }
      if (!changed) {
        const lastRecent = sorted[sorted.length - 1];
        return {
          candles: existing,
          changed: false,
          reconciledPastBar: false,
          nextLive1m: { time: lastRecent.time, volume: lastRecent.volume },
        };
      }
      const bounded = work.length >= 5500 ? work.slice(work.length - 5000) : work;
      const lastRecent = sorted[sorted.length - 1];
      return {
        candles: bounded,
        changed: true,
        reconciledPastBar,
        nextLive1m: { time: lastRecent.time, volume: lastRecent.volume },
      };
    }

    // Higher timeframes (3m, 5m, 15m, 30m, 1H+): fold each recent 1m bar in order so
    // any finalized minute at the end of the previous bucket updates it before rolling over.
    const work = existing.slice();
    for (let i = 0; i < sorted.length; i++) {
      const b = sorted[i];
      const bucket = getUtcBucketStart(b.time, tf);
      const lastIdx = work.length - 1;
      const last = work[lastIdx];

      if (bucket > last.time) {
        work.push({
          time: bucket,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume,
        });
        changed = true;
        curPrevLive1m = { time: b.time, volume: b.volume };
      } else if (bucket === last.time) {
        let nextVolume = last.volume;
        if (curPrevLive1m && curPrevLive1m.time === b.time) {
          nextVolume = last.volume + Math.max(0, b.volume - curPrevLive1m.volume);
        } else if (!curPrevLive1m || b.time > curPrevLive1m.time) {
          nextVolume = last.volume + Math.max(0, b.volume);
        }
        const nextHigh = Math.max(last.high, b.high);
        const nextLow = Math.min(last.low, b.low);
        const nextClose = b.close;
        if (
          nextHigh !== last.high ||
          nextLow !== last.low ||
          nextClose !== last.close ||
          nextVolume !== last.volume
        ) {
          work[lastIdx] = {
            time: last.time,
            open: last.open,
            high: nextHigh,
            low: nextLow,
            close: nextClose,
            volume: nextVolume,
          };
          changed = true;
        }
        curPrevLive1m = { time: b.time, volume: b.volume };
      } else {
        // Reconcile the immediately preceding bucket if a finalized minute from that bucket just arrived
        const prevIdx = lastIdx - 1;
        if (prevIdx >= 0 && work[prevIdx].time === bucket) {
          const prevC = work[prevIdx];
          const nextHigh = Math.max(prevC.high, b.high);
          const nextLow = Math.min(prevC.low, b.low);
          const isLastMinuteOfBucket =
            getUtcBucketStart(b.time + 60, tf) > bucket;
          const nextClose = isLastMinuteOfBucket ? b.close : prevC.close;
          if (nextHigh !== prevC.high || nextLow !== prevC.low || nextClose !== prevC.close) {
            work[prevIdx] = {
              ...prevC,
              high: nextHigh,
              low: nextLow,
              close: nextClose,
            };
            changed = true;
            reconciledPastBar = true;
          }
        }
      }
    }

    out = changed ? (work.length >= 5500 ? work.slice(work.length - 5000) : work) : existing;
    const lastRecent = sorted[sorted.length - 1];
    return {
      candles: out,
      changed,
      reconciledPastBar,
      nextLive1m: { time: lastRecent.time, volume: lastRecent.volume },
    };
  }

  const bucket = getUtcBucketStart(liveBar.time, tf);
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

