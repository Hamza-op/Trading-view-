import { Candle } from './types';

function parseTimestamp(raw: string, secondToken?: string): number | null {
  const trimmed = raw.trim().replace(/^["']|["']$/g, '');
  if (!trimmed) return null;

  // Pure numeric Unix timestamp (seconds or milliseconds)
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num)) return null;
    return num > 1e12 ? Math.floor(num / 1000) : Math.floor(num);
  }

  // MT4 / MT5 format: "2026.11.24" + "14:30"
  if (/^\d{4}\.\d{2}\.\d{2}$/.test(trimmed) && secondToken) {
    const datePart = trimmed.replace(/\./g, '-');
    const timePart = secondToken.trim().replace(/^["']|["']$/g, '');
    const parsed = Date.parse(`${datePart}T${timePart.length === 5 ? `${timePart}:00` : timePart}Z`);
    return Number.isNaN(parsed) ? null : Math.floor(parsed / 1000);
  }

  // MT4 / MT5 single column: "2026.11.24 14:30" or "2026.11.24 14:30:00"
  if (/^\d{4}\.\d{2}\.\d{2}\s+\d{2}:\d{2}/.test(trimmed)) {
    const normalized = trimmed.replace(/\./g, '-').replace(/\s+/, 'T');
    const hasSeconds = /T\d{2}:\d{2}:\d{2}/.test(normalized);
    const hasTz = /(Z|[+-]\d{2}:?\d{2})$/i.test(normalized);
    const iso = `${normalized}${hasSeconds ? '' : ':00'}${hasTz ? '' : 'Z'}`;
    const parsed = Date.parse(iso);
    return Number.isNaN(parsed) ? null : Math.floor(parsed / 1000);
  }

  // ISO 8601 (OANDA, TradingView, Yahoo Finance) — preserve explicit Z or ±HH:MM offsets
  const hasTz = /(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
  const isoCandidate = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(trimmed)
    ? trimmed.replace(/\s+/, 'T')
    : trimmed;
  const parsed = Date.parse(hasTz || isoCandidate.includes('T') && hasTz ? isoCandidate : `${isoCandidate}${hasTz ? '' : 'Z'}`);
  if (!Number.isNaN(parsed)) {
    return Math.floor(parsed / 1000);
  }

  return null;
}

function parseCsvNumber(raw: string | undefined): number {
  if (raw === undefined) return NaN;
  const cleaned = raw.trim().replace(/^["']|["']$/g, '').trim();
  if (cleaned === '') return NaN;
  return Number(cleaned);
}

/**
 * Parses CSV or JSON historical OHLCV data exported from TradingView, OANDA v20, or MT4/MT5.
 */
export function parseHistoricalData(content: string): {
  candles: Candle[];
  format: 'json' | 'oanda_json' | 'tradingview_csv' | 'mt_csv' | 'generic_csv';
  error?: string;
} {
  const trimmed = content.trim();
  if (!trimmed) {
    return { candles: [], format: 'generic_csv', error: 'File is empty.' };
  }

  // JSON handling (supports array of candles OR OANDA v20 `{ candles: [{ time, mid: { o, h, l, c }, volume }] }`)
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.candles)) {
        const out: Candle[] = [];
        for (const item of parsed.candles) {
          const ts = parseTimestamp(String(item.time ?? item.timestamp ?? ''));
          const src = item.mid ?? item.bid ?? item.ask ?? item;
          const o = Number(src.o ?? src.open);
          const h = Number(src.h ?? src.high);
          const l = Number(src.l ?? src.low);
          const c = Number(src.c ?? src.close);
          const v = Number(item.volume ?? src.v ?? src.volume ?? 0);
          if (ts != null && [o, h, l, c].every(Number.isFinite) && o > 0) {
            out.push({
              time: ts,
              open: o,
              high: Math.max(o, h, l, c),
              low: Math.min(o, h, l, c),
              close: c,
              volume: Number.isFinite(v) && v >= 0 ? v : 0,
            });
          }
        }
        return finalizeCandles(out, 'oanda_json');
      }

      if (Array.isArray(parsed)) {
        const out: Candle[] = [];
        for (const item of parsed) {
          if (Array.isArray(item) && item.length >= 5) {
            // Binance kline style [time, o, h, l, c, v]
            const ts = parseTimestamp(String(item[0]));
            const o = Number(item[1]);
            const h = Number(item[2]);
            const l = Number(item[3]);
            const c = Number(item[4]);
            const v = Number(item[5] ?? 0);
            if (ts != null && [o, h, l, c].every(Number.isFinite) && o > 0) {
              out.push({
                time: ts,
                open: o,
                high: Math.max(o, h, l, c),
                low: Math.min(o, h, l, c),
                close: c,
                volume: Number.isFinite(v) && v >= 0 ? v : 0,
              });
            }
          } else if (item && typeof item === 'object') {
            const ts = parseTimestamp(String(item.time ?? item.timestamp ?? item.date ?? ''));
            const o = Number(item.open ?? item.o);
            const h = Number(item.high ?? item.h);
            const l = Number(item.low ?? item.l);
            const c = Number(item.close ?? item.c);
            const v = Number(item.volume ?? item.v ?? 0);
            if (ts != null && [o, h, l, c].every(Number.isFinite) && o > 0) {
              out.push({
                time: ts,
                open: o,
                high: Math.max(o, h, l, c),
                low: Math.min(o, h, l, c),
                close: c,
                volume: Number.isFinite(v) && v >= 0 ? v : 0,
              });
            }
          }
        }
        return finalizeCandles(out, 'json');
      }
      return { candles: [], format: 'json', error: 'Unrecognized JSON structure.' };
    } catch (err) {
      return {
        candles: [],
        format: 'json',
        error: `Invalid JSON: ${err instanceof Error ? err.message : 'parse error'}`,
      };
    }
  }

  // CSV handling (comma, tab, or semicolon delimited)
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { candles: [], format: 'generic_csv', error: 'CSV must contain at least 2 rows.' };
  }

  const delimiter = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
  const headerCols = lines[0].split(delimiter).map((c) => c.trim().toLowerCase().replace(/[^a-z0-9]/g, ''));

  const hasHeader = headerCols.some((c) => ['open', 'high', 'low', 'close', 'time', 'date', 'timestamp'].includes(c));
  let timeIdx = 0;
  let time2Idx = -1;
  let openIdx = 1;
  let highIdx = 2;
  let lowIdx = 3;
  let closeIdx = 4;
  let volIdx = 5;
  let format: 'tradingview_csv' | 'mt_csv' | 'generic_csv' = 'generic_csv';

  if (hasHeader) {
    const find = (names: string[]) => headerCols.findIndex((c) => names.includes(c));
    const dateIdx = find(['date', 'datetime']);
    const tIdx = find(['time', 'timestamp', 'unix']);
    if (dateIdx >= 0 && tIdx >= 0 && dateIdx !== tIdx) {
      timeIdx = dateIdx;
      time2Idx = tIdx;
      format = 'mt_csv';
    } else {
      timeIdx = tIdx >= 0 ? tIdx : dateIdx >= 0 ? dateIdx : 0;
      format = headerCols.includes('time') && headerCols.includes('open') ? 'tradingview_csv' : 'generic_csv';
    }
    const oI = find(['open', 'o']);
    const hI = find(['high', 'h']);
    const lI = find(['low', 'l']);
    const cI = find(['close', 'c']);
    const vI = find(['volume', 'vol', 'tickvol', 'v']);
    if (oI >= 0) openIdx = oI;
    if (hI >= 0) highIdx = hI;
    if (lI >= 0) lowIdx = lI;
    if (cI >= 0) closeIdx = cI;
    volIdx = vI;
  } else {
    // Check headerless MT4 export: "2026.11.24,14:30,2660.1,2662.0,2659.5,2661.2,120"
    const sample = lines[0].split(delimiter).map((s) => s.trim().replace(/^["']|["']$/g, ''));
    if (/^\d{4}\.\d{2}\.\d{2}$/.test(sample[0]) && /^\d{2}:\d{2}/.test(sample[1] || '')) {
      format = 'mt_csv';
      timeIdx = 0;
      time2Idx = 1;
      openIdx = 2;
      highIdx = 3;
      lowIdx = 4;
      closeIdx = 5;
      volIdx = 6;
    }
  }

  const out: Candle[] = [];
  const startRow = hasHeader ? 1 : 0;
  for (let i = startRow; i < lines.length; i++) {
    const cols = lines[i].split(delimiter);
    if (cols.length < 5) continue;
    const ts = parseTimestamp(cols[timeIdx] || '', time2Idx >= 0 ? cols[time2Idx] : undefined);
    const o = parseCsvNumber(cols[openIdx]);
    const h = parseCsvNumber(cols[highIdx]);
    const l = parseCsvNumber(cols[lowIdx]);
    const c = parseCsvNumber(cols[closeIdx]);
    const v = volIdx >= 0 && cols[volIdx] !== undefined ? parseCsvNumber(cols[volIdx]) : 0;

    if (ts != null && [o, h, l, c].every(Number.isFinite) && o > 0) {
      out.push({
        time: ts,
        open: o,
        high: Math.max(o, h, l, c),
        low: Math.min(o, h, l, c),
        close: c,
        volume: Number.isFinite(v) && v >= 0 ? v : 0,
      });
    }
  }

  return finalizeCandles(out, format);
}

function finalizeCandles(
  candles: Candle[],
  format: 'json' | 'oanda_json' | 'tradingview_csv' | 'mt_csv' | 'generic_csv'
) {
  if (candles.length === 0) {
    return { candles: [], format, error: 'No valid OHLCV rows could be parsed.' };
  }
  // Sort ascending and deduplicate timestamps
  candles.sort((a, b) => a.time - b.time);
  const deduped: Candle[] = [];
  for (const c of candles) {
    if (deduped.length === 0 || deduped[deduped.length - 1].time !== c.time) {
      deduped.push(c);
    } else {
      deduped[deduped.length - 1] = c;
    }
  }
  return { candles: deduped, format };
}

export function exportCandlesToCsv(candles: Candle[]): string {
  const header = 'time,open,high,low,close,volume';
  const rows = candles.map(
    (c) => `${new Date(c.time * 1000).toISOString()},${c.open},${c.high},${c.low},${c.close},${c.volume}`
  );
  return [header, ...rows].join('\n');
}
