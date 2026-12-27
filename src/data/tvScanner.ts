import type { Candle, SymbolId, Timeframe } from './types';
import { getUtcBucketStart } from './replayHelpers';

/**
 * TradingView public scanner ticker mapping for live OANDA / BINANCE quote & OHLC alignment.
 */
export const TV_SCANNER_TICKERS: Partial<Record<SymbolId, string>> = {
  'OANDA:XAUUSD': 'OANDA:XAUUSD',
  XAGUSD: 'OANDA:XAGUSD',
  USOIL: 'TVC:USOIL',
  EURUSD: 'OANDA:EURUSD',
  USDJPY: 'OANDA:USDJPY',
  NZDUSD: 'OANDA:NZDUSD',
  USDCAD: 'OANDA:USDCAD',
  USDCHF: 'OANDA:USDCHF',
  EURGBP: 'OANDA:EURGBP',
  US500: 'SP:SPX',
  US30: 'OANDA:US30USD',
  DE30: 'OANDA:DE30EUR',
  UK100: 'TVC:UKX',
  SPY: 'AMEX:SPY',
  VOO: 'AMEX:VOO',
  DIA: 'AMEX:DIA',
  AGG: 'AMEX:AGG',
  BTCUSD: 'BINANCE:BTCUSDT',
  'SAXO:XAUUSD': 'SAXO:XAUUSD',
  'SAXO:XAGUSD': 'SAXO:XAGUSD',
  'SAXO:EURUSD': 'SAXO:EURUSD',
  'SAXO:GBPUSD': 'SAXO:GBPUSD',
  'SAXO:USDJPY': 'SAXO:USDJPY',
  'SAXO:AUDUSD': 'SAXO:AUDUSD',
  'SAXO:NZDUSD': 'SAXO:NZDUSD',
  'SAXO:USDCAD': 'SAXO:USDCAD',
  'SAXO:USDCHF': 'SAXO:USDCHF',
  'SAXO:EURGBP': 'SAXO:EURGBP',
};

/**
 * Ordered candidate TradingView scanner tickers for Saxo CFD instruments whose public
 * scanner ticker naming may vary (or be absent, in which case Dukascopy MID live bars take over).
 */
export const TV_SCANNER_CANDIDATE_TICKERS: Partial<Record<SymbolId, readonly string[]>> = {
  'SAXO:USOIL': ['SAXO:USOIL', 'SAXO:WTIUSD'],
  'SAXO:US500': ['SAXO:US500.I', 'SAXO:US500'],
  'SAXO:US30': ['SAXO:US30.I', 'SAXO:US30'],
  'SAXO:NAS100': ['SAXO:USNAS100.I', 'SAXO:NAS100'],
  'SAXO:DE40': ['SAXO:DE40.I', 'SAXO:GER40', 'SAXO:DE40'],
  'SAXO:UK100': ['SAXO:UK100.I', 'SAXO:UK100'],
};

export function getTvScannerTickersForSymbol(symbol: SymbolId): string[] {
  const primary = TV_SCANNER_TICKERS[symbol];
  const candidates = TV_SCANNER_CANDIDATE_TICKERS[symbol];
  if (primary && candidates) return [primary, ...candidates];
  if (primary) return [primary];
  if (candidates) return [...candidates];
  return [];
}

export function hasTvScannerMapping(symbol: SymbolId): boolean {
  return Boolean(TV_SCANNER_TICKERS[symbol] || TV_SCANNER_CANDIDATE_TICKERS[symbol]?.length);
}

export const TV_SCANNER_NON_CRYPTO_SYMBOLS: SymbolId[] = Array.from(
  new Set<SymbolId>([
    ...(Object.keys(TV_SCANNER_TICKERS) as SymbolId[]),
    ...(Object.keys(TV_SCANNER_CANDIDATE_TICKERS) as SymbolId[]),
  ])
).filter((s) => s !== 'BTCUSD');

const TICKER_TO_SYMBOL = new Map<string, SymbolId>();
for (const [sym, tvTicker] of Object.entries(TV_SCANNER_TICKERS)) {
  if (tvTicker) TICKER_TO_SYMBOL.set(tvTicker, sym as SymbolId);
}
for (const [sym, tickers] of Object.entries(TV_SCANNER_CANDIDATE_TICKERS)) {
  if (!tickers) continue;
  for (const tvTicker of tickers) {
    if (tvTicker && !TICKER_TO_SYMBOL.has(tvTicker)) {
      TICKER_TO_SYMBOL.set(tvTicker, sym as SymbolId);
    }
  }
}

const SCANNER_COLUMNS = [
  'open|1', 'high|1', 'low|1', 'close|1', 'volume|1', 'time|1',
  'open|5', 'high|5', 'low|5', 'close|5', 'time|5',
  'open|15', 'high|15', 'low|15', 'close|15', 'time|15',
  'open|30', 'high|30', 'low|30', 'close|30', 'time|30',
  'open|60', 'high|60', 'low|60', 'close|60', 'time|60',
  'open|240', 'high|240', 'low|240', 'close|240', 'time|240',
  'open', 'high', 'low', 'close', 'change_abs', 'time', 'bid', 'ask',
] as const;

export interface TvScannerSymbolQuote {
  symbol: SymbolId;
  tvTicker: string;
  price: number;
  bid?: number;
  ask?: number;
  prevClose: number;
  candle1m: Candle;
  tfCandles: Partial<Record<Timeframe, Candle>>;
  updatedAt: number;
}

function readBar(
  d: Array<number | null>,
  offset: number,
  vol = 0
): Candle | null {
  const o = d[offset];
  const h = d[offset + 1];
  const l = d[offset + 2];
  const c = d[offset + 3];
  const t = d[offset + 4];
  if (
    typeof o !== 'number' ||
    typeof h !== 'number' ||
    typeof l !== 'number' ||
    typeof c !== 'number' ||
    typeof t !== 'number' ||
    !Number.isFinite(o) ||
    !Number.isFinite(h) ||
    !Number.isFinite(l) ||
    !Number.isFinite(c) ||
    !Number.isFinite(t) ||
    o <= 0 ||
    t <= 0
  ) {
    return null;
  }
  return {
    time: Math.floor(t),
    open: o,
    high: Math.max(o, h, l, c),
    low: Math.min(o, h, l, c),
    close: c,
    volume: Number.isFinite(vol) && vol >= 0 ? vol : 0,
  };
}

export function parseTvScannerResponse(
  json: { data?: Array<{ s?: string; d?: Array<number | null> }> },
  nowMs = Date.now()
): Map<SymbolId, TvScannerSymbolQuote> {
  const out = new Map<SymbolId, TvScannerSymbolQuote>();
  const rows = json?.data;
  if (!Array.isArray(rows)) return out;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const tvTicker = row?.s;
    const d = row?.d;
    if (!tvTicker || !Array.isArray(d)) continue;
    const symbol = TICKER_TO_SYMBOL.get(tvTicker);
    if (!symbol) continue;

    // 1m has an extra volume|1 column at index 4, time|1 at index 5
    const vol1 = typeof d[4] === 'number' && Number.isFinite(d[4]) && d[4] >= 0 ? d[4] : 0;
    const candle1m = readBar([d[0], d[1], d[2], d[3], d[5]], 0, vol1);
    const bar5m = readBar(d, 6);
    const bar15m = readBar(d, 11);
    const bar30m = readBar(d, 16);
    const bar1h = readBar(d, 21);
    const bar4h = readBar(d, 26);

    // Daily bar: open=31, high=32, low=33, close=34, change_abs=35, time=36, bid=37, ask=38
    const dailyBar = readBar([d[31], d[32], d[33], d[34], d[36]], 0);
    const dailyClose = typeof d[34] === 'number' && Number.isFinite(d[34]) ? d[34] : null;
    const changeAbs = typeof d[35] === 'number' && Number.isFinite(d[35]) ? d[35] : null;
    const bid = typeof d[37] === 'number' && Number.isFinite(d[37]) && d[37] > 0 ? d[37] : undefined;
    const ask = typeof d[38] === 'number' && Number.isFinite(d[38]) && d[38] > 0 ? d[38] : undefined;

    const primary1m = candle1m ?? dailyBar;
    if (!primary1m) continue;

    const price = primary1m.close;
    const computedPrev =
      dailyClose != null && changeAbs != null && dailyClose - changeAbs > 0
        ? Number((dailyClose - changeAbs).toFixed(6))
        : (dailyBar?.open ?? primary1m.open);

    const tfCandles: Partial<Record<Timeframe, Candle>> = {
      '1m': primary1m,
    };
    if (bar5m && bar5m.time % 300 === 0) tfCandles['5m'] = bar5m;
    if (bar15m && bar15m.time % 900 === 0) tfCandles['15m'] = bar15m;
    if (bar30m && bar30m.time % 1800 === 0) tfCandles['30m'] = bar30m;
    if (bar1h && bar1h.time % 3600 === 0) tfCandles['1H'] = bar1h;
    if (bar4h) {
      tfCandles['4H'] = {
        ...bar4h,
        time: getUtcBucketStart(bar4h.time, '4H', symbol),
      };
    }
    if (dailyBar) {
      tfCandles['1D'] = {
        ...dailyBar,
        time: getUtcBucketStart(dailyBar.time, '1D', symbol),
      };
    }

    if (!out.has(symbol)) {
      out.set(symbol, {
        symbol,
        tvTicker,
        price,
        bid,
        ask,
        prevClose: computedPrev,
        candle1m: primary1m,
        tfCandles,
        updatedAt: nowMs,
      });
    }
  }

  return out;
}

let cachedMap: Map<SymbolId, TvScannerSymbolQuote> = new Map();
const cachedAtBySymbol = new Map<SymbolId, number>();
let inFlightScan: Promise<Map<SymbolId, TvScannerSymbolQuote>> | null = null;
let inFlightSymbols: Set<SymbolId> | null = null;
let inFlightToken: object | null = null;

/**
 * Fetches live TradingView `OANDA:*` / `SAXO:*` candle & BBO quote snapshots from the public CORS-enabled
 * `scanner.tradingview.com/global/scan` endpoint (2.5s coalesced per-symbol cache).
 */
export async function fetchTvScannerQuotes(
  symbols: SymbolId[] = TV_SCANNER_NON_CRYPTO_SYMBOLS,
  maxAgeMs = 2500
): Promise<Map<SymbolId, TvScannerSymbolQuote>> {
  const now = Date.now();
  const validSymbols = symbols.filter((s) => hasTvScannerMapping(s));
  if (validSymbols.length === 0) return cachedMap;

  const allFresh = validSymbols.every((s) => {
    const t = cachedAtBySymbol.get(s);
    return t !== undefined && now - t < maxAgeMs;
  });
  if (allFresh) {
    return cachedMap;
  }

  // Coalesce with an in-flight scan only if it covers every symbol we need
  if (inFlightScan && inFlightSymbols && validSymbols.every((s) => inFlightSymbols!.has(s))) {
    return inFlightScan;
  }

  const fetchSymbols =
    validSymbols.length < TV_SCANNER_NON_CRYPTO_SYMBOLS.length
      ? Array.from(new Set([...validSymbols, ...TV_SCANNER_NON_CRYPTO_SYMBOLS]))
      : validSymbols;
  const tickers = Array.from(
    new Set(fetchSymbols.flatMap((s) => getTvScannerTickersForSymbol(s)))
  );
  if (tickers.length === 0) return cachedMap;

  const scanSet = new Set<SymbolId>(fetchSymbols);
  const scanToken = {};
  inFlightSymbols = scanSet;
  inFlightToken = scanToken;
  const work = (async () => {
    try {
      const res = await fetch('https://scanner.tradingview.com/global/scan', {
        method: 'POST',
        // Simple-request Content-Type avoids a CORS preflight (TV scanner rejects content-type in Access-Control-Allow-Headers).
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({
          symbols: { tickers },
          columns: SCANNER_COLUMNS,
        }),
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) return cachedMap;
      const json = (await res.json()) as { data?: Array<{ s?: string; d?: Array<number | null> }> };
      const fetchedAt = Date.now();
      const parsed = parseTvScannerResponse(json, fetchedAt);
      if (parsed.size > 0) {
        const merged = new Map(cachedMap);
        for (const [sym, q] of parsed.entries()) {
          merged.set(sym, q);
        }
        cachedMap = merged;
      }
      // Stamp every scanned symbol so unexposed candidate CFD tickers do not bypass the 2.5s cooldown.
      for (const sym of fetchSymbols) {
        cachedAtBySymbol.set(sym, fetchedAt);
      }
      return cachedMap;
    } catch {
      return cachedMap;
    } finally {
      if (inFlightToken === scanToken) {
        inFlightScan = null;
        inFlightSymbols = null;
        inFlightToken = null;
      }
    }
  })();
  inFlightScan = work;
  return work;
}
