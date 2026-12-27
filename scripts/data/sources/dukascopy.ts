import type { RawBar1m } from '../db.ts';
import type { SyncProgressEvent } from './binance.ts';

export interface DukascopySyncOptions {
  appSymbol: string;
  sourceSymbol: string; // e.g. 'xauusd', 'eurusd', 'usdjpy', 'usatechidxusd', 'deuidxeur'
  fromSec: number; // inclusive UTC seconds
  toSec: number; // exclusive UTC seconds
  force?: boolean;
  resume?: boolean;
  signal?: AbortSignal;
  onBatch: (bars: RawBar1m[]) => void;
  onProgress?: (ev: SyncProgressEvent) => void;
}

/**
 * Official Dukascopy freeserv 2.0 JSON3 instrument codes (1-minute bid candles).
 * Works reliably without API keys across both local and cloud networks.
 */
const FREESERV_INSTRUMENT_MAP: Record<string, string> = {
  xauusd: 'XAU/USD',
  xagusd: 'XAG/USD',
  lightcmdusd: 'LIGHT.CMD/USD',
  eurusd: 'EUR/USD',
  gbpusd: 'GBP/USD',
  usdjpy: 'USD/JPY',
  audusd: 'AUD/USD',
  nzdusd: 'NZD/USD',
  usdcad: 'USD/CAD',
  usdchf: 'USD/CHF',
  eurgbp: 'EUR/GBP',
  usatechidxusd: 'USATECH.IDX/USD',
  usa500idxusd: 'USA500.IDX/USD',
  usa30idxusd: 'USA30.IDX/USD',
  deuidxeur: 'DEU.IDX/EUR',
  gbridxgbp: 'GBR.IDX/GBP',
  spyususd: 'SPY.US/USD',
  diaususd: 'DIA.US/USD',
};

const MAX_LIMIT_PER_CALL = 30_000;
const REQUEST_TIMEOUT_MS = 25_000;
const POLITE_PAUSE_MS = 200;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Sync cancelled'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Sync cancelled'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseJsonpArray(text: string): unknown[] {
  const trimmed = text.trim();
  const start = trimmed.indexOf('(');
  const end = trimmed.lastIndexOf(')');
  const jsonSlice =
    start !== -1 && end > start ? trimmed.slice(start + 1, end).trim() : trimmed;
  const parsed: unknown = JSON.parse(jsonSlice);
  if (!Array.isArray(parsed)) {
    throw new Error('Unexpected non-array response from Dukascopy freeserv');
  }
  return parsed;
}

async function fetchFreeservSide(
  dukaInstrument: string,
  offerSide: 'B' | 'A',
  cursorMs: number,
  signal?: AbortSignal
): Promise<RawBar1m[]> {
  const url =
    `https://freeserv.dukascopy.com/2.0/index.php` +
    `?path=chart/json3` +
    `&instrument=${encodeURIComponent(dukaInstrument)}` +
    `&offer_side=${offerSide}` +
    `&interval=1MIN` +
    `&splits=true` +
    `&stocks=true` +
    `&time_direction=P` +
    `&timestamp=${Math.floor(cursorMs)}` +
    `&limit=${MAX_LIMIT_PER_CALL}` +
    `&jsonp=cb`;

  let lastError: Error | null = null;
  const maxAttempts = 4;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) throw new Error('Sync cancelled');
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      const onParentAbort = () => controller.abort();
      signal?.addEventListener('abort', onParentAbort, { once: true });

      let res: Response;
      try {
        res = await fetch(url, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Referer: 'https://freeserv.dukascopy.com/',
            Accept: '*/*',
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeoutId);
        signal?.removeEventListener('abort', onParentAbort);
      }

      if (!res.ok) {
        const retryable = res.status === 429 || res.status >= 500;
        const err = new Error(
          `Dukascopy freeserv returned HTTP ${res.status} for ${dukaInstrument}`
        );
        if (!retryable || attempt === maxAttempts) throw err;
        lastError = err;
        await sleep(1000 * attempt * attempt, signal);
        continue;
      }

      const bodyText = await res.text();
      const rawRows = parseJsonpArray(bodyText);

      // Format: [tsMs, open, high, low, close, volume] returned newest-first
      const bars: RawBar1m[] = [];
      for (let i = 0; i < rawRows.length; i++) {
        const row = rawRows[i];
        if (!Array.isArray(row) || row.length < 5) continue;
        const tsMs = Number(row[0]);
        const o = Number(row[1]);
        const h = Number(row[2]);
        const l = Number(row[3]);
        const c = Number(row[4]);
        const v = row.length >= 6 ? Number(row[5]) : 0;
        if (
          !Number.isFinite(tsMs) ||
          !Number.isFinite(o) ||
          !Number.isFinite(h) ||
          !Number.isFinite(l) ||
          !Number.isFinite(c)
        ) {
          continue;
        }
        bars.push({
          ts: Math.floor(tsMs / 1000),
          o,
          h,
          l,
          c,
          v: Number.isFinite(v) && v >= 0 ? v : 0,
        });
      }

      return bars;
    } catch (err) {
      if (signal?.aborted) throw new Error('Sync cancelled');
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxAttempts) {
        await sleep(1200 * attempt, signal);
      }
    }
  }

  throw lastError ?? new Error(`Failed to fetch Dukascopy data for ${dukaInstrument}`);
}

async function fetchFreeservBatch(
  dukaInstrument: string,
  cursorMs: number,
  signal?: AbortSignal
): Promise<RawBar1m[]> {
  const [bidBars, askBars] = await Promise.all([
    fetchFreeservSide(dukaInstrument, 'B', cursorMs, signal),
    fetchFreeservSide(dukaInstrument, 'A', cursorMs, signal).catch(() => [] as RawBar1m[]),
  ]);
  if (askBars.length === 0) return bidBars;

  const askByTs = new Map<number, RawBar1m>();
  for (let i = 0; i < askBars.length; i++) {
    askByTs.set(askBars[i].ts, askBars[i]);
  }
  return bidBars.map((b) => {
    const a = askByTs.get(b.ts);
    if (!a) return b;
    const o = (b.o + a.o) / 2;
    const c = (b.c + a.c) / 2;
    const h = Math.max(o, c, (b.h + a.h) / 2);
    const l = Math.min(o, c, (b.l + a.l) / 2);
    return { ts: b.ts, o, h, l, c, v: b.v > 0 ? b.v : a.v };
  });
}

export async function syncDukascopySymbol(opts: DukascopySyncOptions): Promise<{
  fetchedBars: number;
}> {
  const { appSymbol, sourceSymbol, fromSec, toSec, signal, onBatch, onProgress } = opts;
  if (toSec <= fromSec) return { fetchedBars: 0 };

  const dukaInstrument = FREESERV_INSTRUMENT_MAP[sourceSymbol.toLowerCase()];
  if (!dukaInstrument) {
    throw new Error(`Unsupported Dukascopy source symbol: ${sourceSymbol}`);
  }

  const totalSpanSec = Math.max(1, toSec - fromSec);
  // Each 30,000-bar 1m trading batch spans ~28-32 calendar days (accounting for weekends)
  const estimatedTotalSteps = Math.max(1, Math.ceil(totalSpanSec / (28 * 86400)));

  let cursorMs = toSec * 1000;
  let fetchedBars = 0;
  let step = 0;

  while (cursorMs > fromSec * 1000) {
    if (signal?.aborted) throw new Error('Sync cancelled');

    const batchDesc = await fetchFreeservBatch(dukaInstrument, cursorMs, signal);
    step++;

    if (batchDesc.length === 0) {
      break;
    }

    // Find oldest & newest timestamps in this returned page
    let minTsSec = Infinity;
    let maxTsSec = -Infinity;
    for (let i = 0; i < batchDesc.length; i++) {
      const ts = batchDesc[i].ts;
      if (ts < minTsSec) minTsSec = ts;
      if (ts > maxTsSec) maxTsSec = ts;
    }

    // Filter to strictly requested [fromSec, toSec) window and sort ascending
    const inRange = batchDesc
      .filter((b) => b.ts >= fromSec && b.ts < toSec)
      .sort((a, b) => a.ts - b.ts);

    if (inRange.length > 0) {
      fetchedBars += inRange.length;
      onBatch(inRange);
    }

    const coveredSec = Math.max(0, Math.min(totalSpanSec, toSec - Math.max(fromSec, minTsSec)));
    const pct = Math.min(99, Math.round((coveredSec / totalSpanSec) * 100));
    const oldestDateIso = Number.isFinite(minTsSec)
      ? new Date(minTsSec * 1000).toISOString().slice(0, 10)
      : '—';

    onProgress?.({
      symbol: appSymbol,
      phase: 'downloading',
      completedSteps: Math.min(step, estimatedTotalSteps),
      totalSteps: Math.max(step, estimatedTotalSteps),
      detail: `${oldestDateIso} · ${pct}% (${fetchedBars.toLocaleString()} bars)`,
    });

    // Advance cursor strictly backwards past the oldest timestamp returned
    const nextCursorMs = minTsSec * 1000;
    if (!Number.isFinite(nextCursorMs) || nextCursorMs >= cursorMs || minTsSec <= fromSec) {
      break;
    }
    cursorMs = nextCursorMs;

    await sleep(POLITE_PAUSE_MS, signal);
  }

  return { fetchedBars };
}
