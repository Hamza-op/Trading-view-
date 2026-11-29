import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { unzipSync, strFromU8 } from 'fflate';
import { RAW_DATA_DIR, type RawBar1m } from '../db.ts';

export interface SyncProgressEvent {
  symbol: string;
  phase: 'downloading' | 'inserting' | 'validating' | 'done' | 'error';
  completedSteps: number;
  totalSteps: number;
  detail: string;
}

export interface BinanceSyncOptions {
  sourceSymbol: string; // e.g. BTCUSDT
  fromSec: number; // inclusive UTC seconds
  toSec: number; // exclusive UTC seconds (typically start of today UTC)
  force?: boolean;
  resume?: boolean;
  signal?: AbortSignal;
  onBatch: (bars: RawBar1m[]) => void;
  onProgress?: (ev: SyncProgressEvent) => void;
}

/**
 * Normalizes Binance kline open time to integer UTC seconds.
 * From 2025-01-01 onward Binance spot archives use 16-digit microseconds;
 * earlier archives and REST use 13-digit milliseconds.
 */
export function normalizeBinanceTimestampToSec(rawOpenTime: number | string): number {
  const str = String(rawOpenTime).trim();
  const num = Number(str);
  if (!Number.isFinite(num) || num <= 0) return -1;
  if (str.length >= 16 || num >= 1e15) {
    return Math.floor(num / 1_000_000);
  }
  if (str.length >= 13 || num >= 1e12) {
    return Math.floor(num / 1_000);
  }
  return Math.floor(num);
}

function sha256Hex(data: Uint8Array): string {
  return crypto.createHash('sha256').update(data).digest('hex').toLowerCase();
}

async function fetchWithRetry(url: string, signal?: AbortSignal, retries = 3): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal?.aborted) throw new Error('Sync cancelled');
    try {
      const mergedSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(30_000)])
        : AbortSignal.timeout(30_000);
      const res = await fetch(url, { signal: mergedSignal });
      if (res.status === 404) return res;
      if (res.ok) return res;
      if (res.status >= 500 || res.status === 429) {
        lastErr = new Error(`HTTP ${res.status} for ${url}`);
      } else {
        throw new Error(`HTTP ${res.status} for ${url}`);
      }
    } catch (err) {
      if (signal?.aborted) throw new Error('Sync cancelled');
      lastErr = err;
    }
    if (attempt < retries) {
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function downloadAndVerifyZip(
  zipUrl: string,
  checksumUrl: string,
  cachePath: string,
  force: boolean,
  signal?: AbortSignal
): Promise<Uint8Array | null> {
  if (!force && fs.existsSync(cachePath) && fs.existsSync(cachePath + '.ok')) {
    return new Uint8Array(fs.readFileSync(cachePath));
  }

  const [zipRes, sumRes] = await Promise.all([
    fetchWithRetry(zipUrl, signal),
    fetchWithRetry(checksumUrl, signal),
  ]);

  if (zipRes.status === 404) {
    return null;
  }
  if (!zipRes.ok) {
    throw new Error(`Failed downloading ${zipUrl}: HTTP ${zipRes.status}`);
  }
  const zipBytes = new Uint8Array(await zipRes.arrayBuffer());

  if (sumRes.ok) {
    const sumText = (await sumRes.text()).trim();
    const expectedHash = sumText.split(/\s+/)[0]?.toLowerCase();
    if (expectedHash && expectedHash.length === 64) {
      const actualHash = sha256Hex(zipBytes);
      if (actualHash !== expectedHash) {
        throw new Error(
          `Checksum mismatch for ${zipUrl}: expected ${expectedHash}, got ${actualHash}`
        );
      }
    }
  }

  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(cachePath, zipBytes);
  fs.writeFileSync(cachePath + '.ok', new Date().toISOString(), 'utf8');
  return zipBytes;
}

export function parseBinanceCsvBars(
  csvText: string,
  fromSec: number,
  toSec: number
): RawBar1m[] {
  const lines = csvText.split(/\r?\n/);
  const bars: RawBar1m[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const parts = line.split(',');
    if (parts.length < 6) continue;
    // Skip potential header row if non-numeric
    if (isNaN(Number(parts[0]))) continue;

    const ts = normalizeBinanceTimestampToSec(parts[0]);
    if (ts < fromSec || ts >= toSec) continue;

    bars.push({
      ts,
      o: Number(parts[1]),
      h: Number(parts[2]),
      l: Number(parts[3]),
      c: Number(parts[4]),
      v: Number(parts[5]),
    });
  }
  return bars;
}

function unzipCsvBars(zipBytes: Uint8Array, fromSec: number, toSec: number): RawBar1m[] {
  const files = unzipSync(zipBytes);
  const bars: RawBar1m[] = [];
  for (const [name, content] of Object.entries(files)) {
    if (!name.endsWith('.csv')) continue;
    const text = strFromU8(content);
    const parsed = parseBinanceCsvBars(text, fromSec, toSec);
    for (let i = 0; i < parsed.length; i++) bars.push(parsed[i]);
  }
  return bars;
}

async function fetchBinanceRestKlines(
  sourceSymbol: string,
  startSec: number,
  endSecExclusive: number,
  signal?: AbortSignal
): Promise<RawBar1m[]> {
  const bars: RawBar1m[] = [];
  let cursorMs = startSec * 1000;
  const endMs = endSecExclusive * 1000 - 1;

  while (cursorMs <= endMs) {
    if (signal?.aborted) throw new Error('Sync cancelled');
    const url = `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(
      sourceSymbol
    )}&interval=1m&startTime=${cursorMs}&endTime=${endMs}&limit=1000`;
    const res = await fetchWithRetry(url, signal);
    if (!res.ok) {
      throw new Error(`Binance REST klines failed: HTTP ${res.status}`);
    }
    const raw = (await res.json()) as unknown[][];
    if (!Array.isArray(raw) || raw.length === 0) break;

    let lastOpenMs = cursorMs;
    for (const row of raw) {
      const ts = normalizeBinanceTimestampToSec(row[0] as number | string);
      if (ts >= startSec && ts < endSecExclusive) {
        bars.push({
          ts,
          o: Number(row[1]),
          h: Number(row[2]),
          l: Number(row[3]),
          c: Number(row[4]),
          v: Number(row[5]),
        });
      }
      lastOpenMs = Number(row[0]);
    }
    if (raw.length < 1000) break;
    cursorMs = lastOpenMs + 60_000;
    await new Promise((r) => setTimeout(r, 120));
  }

  return bars;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

interface MonthSlot {
  year: number;
  month: number; // 1..12
  startSec: number;
  endSec: number;
  isCompleteMonth: boolean;
}

function enumerateMonthSlots(fromSec: number, toSec: number): MonthSlot[] {
  const now = new Date();
  const curUtcYear = now.getUTCFullYear();
  const curUtcMonth = now.getUTCMonth() + 1;

  const startDate = new Date(fromSec * 1000);
  let y = startDate.getUTCFullYear();
  let m = startDate.getUTCMonth() + 1;

  const slots: MonthSlot[] = [];
  while (true) {
    const startSec = Math.floor(Date.UTC(y, m - 1, 1, 0, 0, 0) / 1000);
    if (startSec >= toSec) break;
    const nextY = m === 12 ? y + 1 : y;
    const nextM = m === 12 ? 1 : m + 1;
    const endSec = Math.floor(Date.UTC(nextY, nextM - 1, 1, 0, 0, 0) / 1000);
    const isCompleteMonth = y < curUtcYear || (y === curUtcYear && m < curUtcMonth);
    slots.push({ year: y, month: m, startSec, endSec, isCompleteMonth });
    y = nextY;
    m = nextM;
  }
  return slots;
}

export async function syncBinanceSymbol(opts: BinanceSyncOptions): Promise<{
  fetchedBars: number;
}> {
  const { sourceSymbol, fromSec, toSec, force = false, signal, onBatch, onProgress } = opts;
  if (toSec <= fromSec) return { fetchedBars: 0 };

  const cacheDir = path.join(RAW_DATA_DIR, 'binance', sourceSymbol);
  const monthSlots = enumerateMonthSlots(fromSec, toSec);

  // Build ordered task list: monthly zips for full months, daily zips for current/incomplete month
  const dailyDays: Array<{ year: number; month: number; day: number; startSec: number; endSec: number }> = [];
  const monthlyTasks: MonthSlot[] = [];

  for (const slot of monthSlots) {
    if (slot.isCompleteMonth) {
      monthlyTasks.push(slot);
    } else {
      const clampedStart = Math.max(slot.startSec, Math.floor(fromSec / 86400) * 86400);
      const clampedEnd = Math.min(slot.endSec, toSec);
      for (let dSec = clampedStart; dSec < clampedEnd; dSec += 86400) {
        const dt = new Date(dSec * 1000);
        dailyDays.push({
          year: dt.getUTCFullYear(),
          month: dt.getUTCMonth() + 1,
          day: dt.getUTCDate(),
          startSec: dSec,
          endSec: Math.min(dSec + 86400, toSec),
        });
      }
    }
  }

  const totalSteps = monthlyTasks.length + dailyDays.length + 1; // +1 for optional REST tail
  let completedSteps = 0;
  let fetchedBars = 0;
  let restTailStartSec: number | null = null;

  // 1. Download monthly zips (process up to 4 concurrently for speed while keeping memory bounded)
  const CONCURRENCY = 4;
  for (let i = 0; i < monthlyTasks.length; i += CONCURRENCY) {
    if (signal?.aborted) throw new Error('Sync cancelled');
    const chunk = monthlyTasks.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      chunk.map(async (slot) => {
        const ym = `${slot.year}-${pad2(slot.month)}`;
        const zipName = `${sourceSymbol}-1m-${ym}.zip`;
        const baseUrl = `https://data.binance.vision/data/spot/monthly/klines/${sourceSymbol}/1m/${zipName}`;
        const cachePath = path.join(cacheDir, 'monthly', zipName);
        const bytes = await downloadAndVerifyZip(
          baseUrl,
          `${baseUrl}.CHECKSUM`,
          cachePath,
          force,
          signal
        );
        return { slot, ym, bytes };
      })
    );

    for (const r of results) {
      completedSteps++;
      if (r.bytes) {
        const bars = unzipCsvBars(r.bytes, fromSec, toSec);
        fetchedBars += bars.length;
        onBatch(bars);
        onProgress?.({
          symbol: 'BTCUSD',
          phase: 'downloading',
          completedSteps,
          totalSteps,
          detail: `${r.ym} (${bars.length.toLocaleString()} bars)`,
        });
      } else {
        // Monthly zip not published yet -> cover this month via daily zips!
        const clampedStart = Math.max(r.slot.startSec, Math.floor(fromSec / 86400) * 86400);
        const clampedEnd = Math.min(r.slot.endSec, toSec);
        for (let dSec = clampedStart; dSec < clampedEnd; dSec += 86400) {
          const dt = new Date(dSec * 1000);
          dailyDays.push({
            year: dt.getUTCFullYear(),
            month: dt.getUTCMonth() + 1,
            day: dt.getUTCDate(),
            startSec: dSec,
            endSec: Math.min(dSec + 86400, toSec),
          });
        }
      }
    }
  }

  // 2. Download daily zips for current/incomplete month
  for (let i = 0; i < dailyDays.length; i += CONCURRENCY) {
    if (signal?.aborted) throw new Error('Sync cancelled');
    const chunk = dailyDays.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      chunk.map(async (d) => {
        const ymd = `${d.year}-${pad2(d.month)}-${pad2(d.day)}`;
        const zipName = `${sourceSymbol}-1m-${ymd}.zip`;
        const baseUrl = `https://data.binance.vision/data/spot/daily/klines/${sourceSymbol}/1m/${zipName}`;
        const cachePath = path.join(cacheDir, 'daily', zipName);
        const bytes = await downloadAndVerifyZip(
          baseUrl,
          `${baseUrl}.CHECKSUM`,
          cachePath,
          force,
          signal
        );
        return { d, ymd, bytes };
      })
    );

    for (const r of results) {
      completedSteps++;
      if (r.bytes) {
        const bars = unzipCsvBars(r.bytes, fromSec, toSec);
        fetchedBars += bars.length;
        onBatch(bars);
        onProgress?.({
          symbol: 'BTCUSD',
          phase: 'downloading',
          completedSteps,
          totalSteps,
          detail: `${r.ymd} (${bars.length.toLocaleString()} bars)`,
        });
      } else {
        // Daily archive not posted yet (e.g., yesterday/today) -> collect for REST tail
        if (restTailStartSec === null || r.d.startSec < restTailStartSec) {
          restTailStartSec = r.d.startSec;
        }
      }
    }
  }

  // 3. REST klines only for the last partial/unpublished day(s)
  if (restTailStartSec !== null && restTailStartSec < toSec) {
    const restBars = await fetchBinanceRestKlines(sourceSymbol, restTailStartSec, toSec, signal);
    fetchedBars += restBars.length;
    if (restBars.length > 0) onBatch(restBars);
  }
  completedSteps++;
  onProgress?.({
    symbol: 'BTCUSD',
    phase: 'inserting',
    completedSteps: totalSteps,
    totalSteps,
    detail: `Fetched ${fetchedBars.toLocaleString()} bars`,
  });

  return { fetchedBars };
}
