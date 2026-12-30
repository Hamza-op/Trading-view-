import { Candle, SymbolId, Timeframe } from '../../data/types';
import { syncHtfCandlesWithLtf } from './msnrKeyLevels';

export type KillzoneId = 'asia' | 'london' | 'ny_am' | 'ny_lunch' | 'ny_pm';

export interface KillzoneSessionBox {
  id: string;
  kzId: KillzoneId;
  label: string;
  dayKey: string;
  startTime: number;
  endTime: number;
  high: number;
  low: number;
  highTime: number;
  lowTime: number;
  highSwept: boolean;
  highSweptTime?: number;
  lowSwept: boolean;
  lowSweptTime?: number;
}

export interface PivotLevelLine {
  id: string;
  kind: 'PDH' | 'PDL' | 'DO' | 'PWH' | 'PWL' | 'WO' | 'IDR_25' | 'IDR_75';
  label: string;
  price: number;
  startTime: number;
  swept: boolean;
}

export interface KillzonesPivotsResult {
  sessions: KillzoneSessionBox[];
  pivots: PivotLevelLine[];
}

export interface KillzonesPivotsOptions {
  showAsia?: boolean;
  showLondon?: boolean;
  showNyAm?: boolean;
  showNyLunch?: boolean;
  showNyPm?: boolean;
  showSessionHl?: boolean;
  showDailyPivots?: boolean;
  showWeeklyPivots?: boolean;
  showIdr2575?: boolean;
  maxDays?: number;
}

const NY_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

interface NyParts {
  dayKey: string;
  minutesOfDay: number;
}

// Fast cache keyed by 15-minute bucket (or exact timestamp) to avoid Intl formatting overhead
const nyCache = new Map<number, NyParts>();

function getNyLocalParts(epochSec: number): NyParts {
  const bucket = Math.floor(epochSec / 60) * 60;
  const hit = nyCache.get(bucket);
  if (hit) return hit;

  if (nyCache.size > 8000) nyCache.clear();

  const parts = NY_FORMATTER.formatToParts(new Date(bucket * 1000));
  let y = '2026';
  let m = '01';
  let d = '01';
  let hh = 0;
  let mm = 0;
  for (const p of parts) {
    if (p.type === 'year') y = p.value;
    else if (p.type === 'month') m = p.value;
    else if (p.type === 'day') d = p.value;
    else if (p.type === 'hour') hh = Number(p.value) % 24;
    else if (p.type === 'minute') mm = Number(p.value);
  }
  const res: NyParts = {
    dayKey: `${y}-${m}-${d}`,
    minutesOfDay: hh * 60 + mm,
  };
  nyCache.set(bucket, res);
  return res;
}

/**
 * Maps a NY local time-of-day (minutes since 00:00 America/New_York, automatic DST)
 * to the corresponding ICT Killzone window (TFO standard windows).
 */
function classifyKillzone(minutesOfDay: number): { id: KillzoneId; label: string } | null {
  // Asia: 20:00 - 00:00 NY
  if (minutesOfDay >= 20 * 60 && minutesOfDay < 24 * 60) {
    return { id: 'asia', label: 'Asia' };
  }
  // London: 02:00 - 05:00 NY
  if (minutesOfDay >= 2 * 60 && minutesOfDay < 5 * 60) {
    return { id: 'london', label: 'London' };
  }
  // NY AM: 08:30 - 11:00 NY
  if (minutesOfDay >= 8 * 60 + 30 && minutesOfDay < 11 * 60) {
    return { id: 'ny_am', label: 'NY AM' };
  }
  // NY Lunch: 12:00 - 13:00 NY
  if (minutesOfDay >= 12 * 60 && minutesOfDay < 13 * 60) {
    return { id: 'ny_lunch', label: 'NY Lunch' };
  }
  // NY PM: 13:30 - 16:00 NY
  if (minutesOfDay >= 13 * 60 + 30 && minutesOfDay < 16 * 60) {
    return { id: 'ny_pm', label: 'NY PM' };
  }
  return null;
}

const TF_IS_INTRADAY = new Set<Timeframe>(['1m', '3m', '5m', '15m', '30m', '1H']);

/**
 * Computes ICT Killzones + Session Highs/Lows + Daily/Weekly Pivots + Aura Lecture 6 IDR (25%/75%)
 * strictly causally (zero lookahead — Bar Replay safe).
 */
export function calcKillzonesAndPivots(input: {
  symbol: SymbolId;
  activeTimeframe: Timeframe;
  activeCandles: Candle[];
  dailyCandles?: Candle[];
  weeklyCandles?: Candle[];
  options: KillzonesPivotsOptions;
}): KillzonesPivotsResult {
  const { symbol, activeTimeframe, activeCandles, dailyCandles, weeklyCandles, options } = input;
  const n = activeCandles.length;
  if (n < 2) return { sessions: [], pivots: [] };

  const showAsia = options.showAsia !== false;
  const showLondon = options.showLondon !== false;
  const showNyAm = options.showNyAm !== false;
  const showNyLunch = Boolean(options.showNyLunch);
  const showNyPm = options.showNyPm !== false;
  const showDailyPivots = options.showDailyPivots !== false;
  const showWeeklyPivots = options.showWeeklyPivots !== false;
  const showIdr2575 = Boolean(options.showIdr2575);
  const maxDays = Math.max(1, Math.min(7, Math.round(options.maxDays ?? 2)));

  const enabledKz = new Set<KillzoneId>();
  if (showAsia) enabledKz.add('asia');
  if (showLondon) enabledKz.add('london');
  if (showNyAm) enabledKz.add('ny_am');
  if (showNyLunch) enabledKz.add('ny_lunch');
  if (showNyPm) enabledKz.add('ny_pm');

  const sessions: KillzoneSessionBox[] = [];

  // 1. Intraday Killzone Boxes & Live Session Highs/Lows (only meaningful on <= 1H charts)
  if (TF_IS_INTRADAY.has(activeTimeframe) && enabledKz.size > 0) {
    const scanStart = Math.max(0, n - 1500);
    const boxMap = new Map<string, KillzoneSessionBox & { endIdx: number }>();

    for (let i = scanStart; i < n; i++) {
      const c = activeCandles[i];
      const ny = getNyLocalParts(c.time);
      const kz = classifyKillzone(ny.minutesOfDay);
      if (!kz || !enabledKz.has(kz.id)) continue;

      const key = `${ny.dayKey}:${kz.id}`;
      const existing = boxMap.get(key);
      if (!existing) {
        boxMap.set(key, {
          id: key,
          kzId: kz.id,
          label: kz.label,
          dayKey: ny.dayKey,
          startTime: c.time,
          endTime: c.time,
          high: c.high,
          low: c.low,
          highTime: c.time,
          lowTime: c.time,
          highSwept: false,
          lowSwept: false,
          endIdx: i,
        });
      } else {
        existing.endTime = c.time;
        existing.endIdx = i;
        if (c.high > existing.high) {
          existing.high = c.high;
          existing.highTime = c.time;
        }
        if (c.low < existing.low) {
          existing.low = c.low;
          existing.lowTime = c.time;
        }
      }
    }

    // Keep only the most recent `maxDays` unique NY days
    const allBoxes = Array.from(boxMap.values()).sort((a, b) => a.startTime - b.startTime);
    const uniqueDays = Array.from(new Set(allBoxes.map((b) => b.dayKey))).slice(-maxDays);
    const allowedDays = new Set(uniqueDays);
    const recentBoxes = allBoxes.filter((b) => allowedDays.has(b.dayKey));

    // Check causal post-session high/low sweeps
    for (const box of recentBoxes) {
      for (let j = box.endIdx + 1; j < n; j++) {
        const c = activeCandles[j];
        if (!box.highSwept && c.high > box.high) {
          box.highSwept = true;
          box.highSweptTime = c.time;
        }
        if (!box.lowSwept && c.low < box.low) {
          box.lowSwept = true;
          box.lowSweptTime = c.time;
        }
        if (box.highSwept && box.lowSwept) break;
      }
      const { endIdx: _endIdx, ...cleanBox } = box;
      sessions.push(cleanBox);
    }
  }

  // 2. Previous Day / Current Day & Previous Week / Current Week Pivots + Aura Lecture 6 IDR 25%/75%
  const pivots: PivotLevelLine[] = [];
  const lastBar = activeCandles[n - 1];

  const syncedDaily =
    dailyCandles && dailyCandles.length >= 2
      ? syncHtfCandlesWithLtf(dailyCandles, activeCandles, '1D', symbol)
      : null;

  if ((showDailyPivots || showIdr2575) && syncedDaily && syncedDaily.length >= 2) {
    const currDay = syncedDaily[syncedDaily.length - 1];
    const prevDay = syncedDaily[syncedDaily.length - 2];

    if (showDailyPivots) {
      pivots.push(
        {
          id: `PDH_${prevDay.time}`,
          kind: 'PDH',
          label: 'PDH',
          price: prevDay.high,
          startTime: prevDay.time,
          swept: currDay.high > prevDay.high,
        },
        {
          id: `PDL_${prevDay.time}`,
          kind: 'PDL',
          label: 'PDL',
          price: prevDay.low,
          startTime: prevDay.time,
          swept: currDay.low < prevDay.low,
        },
        {
          id: `DO_${currDay.time}`,
          kind: 'DO',
          label: 'DO',
          price: currDay.open,
          startTime: currDay.time,
          swept: false,
        }
      );
    }

    if (showIdr2575 && prevDay.high > prevDay.low) {
      const range = prevDay.high - prevDay.low;
      pivots.push(
        {
          id: `IDR75_${prevDay.time}`,
          kind: 'IDR_75',
          label: 'IDR 75% (Sell)',
          price: prevDay.low + range * 0.75,
          startTime: currDay.time,
          swept: lastBar.close >= prevDay.low + range * 0.75,
        },
        {
          id: `IDR25_${prevDay.time}`,
          kind: 'IDR_25',
          label: 'IDR 25% (Buy)',
          price: prevDay.low + range * 0.25,
          startTime: currDay.time,
          swept: lastBar.close <= prevDay.low + range * 0.25,
        }
      );
    }
  }

  const syncedWeekly =
    weeklyCandles && weeklyCandles.length >= 2
      ? syncHtfCandlesWithLtf(weeklyCandles, activeCandles, '1W', symbol)
      : null;

  if (showWeeklyPivots && syncedWeekly && syncedWeekly.length >= 2) {
    const currWeek = syncedWeekly[syncedWeekly.length - 1];
    const prevWeek = syncedWeekly[syncedWeekly.length - 2];
    pivots.push(
      {
        id: `PWH_${prevWeek.time}`,
        kind: 'PWH',
        label: 'PWH',
        price: prevWeek.high,
        startTime: prevWeek.time,
        swept: currWeek.high > prevWeek.high,
      },
      {
        id: `PWL_${prevWeek.time}`,
        kind: 'PWL',
        label: 'PWL',
        price: prevWeek.low,
        startTime: prevWeek.time,
        swept: currWeek.low < prevWeek.low,
      },
      {
        id: `WO_${currWeek.time}`,
        kind: 'WO',
        label: 'WO',
        price: currWeek.open,
        startTime: currWeek.time,
        swept: false,
      }
    );
  }

  return { sessions, pivots };
}
