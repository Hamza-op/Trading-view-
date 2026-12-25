import { Candle, MarketTick, SymbolId, Timeframe } from './types';
import { INSTRUMENT_LIST } from './instruments';
import { getImportedChartCandles } from './realDatasetHelpers';

export type FeedProviderId = 'builtin' | 'oanda' | 'binance' | 'twelvedata' | 'polygon' | 'yahoo';

export interface DataFeedConnectorConfig {
  provider: FeedProviderId;
  name: string;
  supportedSymbols: SymbolId[];
  endpoint: string;
  status: 'ready' | 'connected' | 'requires_key';
  description: string;
}

export interface DataFeedAdapter {
  readonly id: FeedProviderId;
  readonly name: string;
  fetchHistorical(
    symbol: SymbolId,
    timeframe: Timeframe,
    replayTimestamp?: number | null,
    customCandles?: Candle[]
  ): Promise<Candle[]>;
}

export const PLUGGABLE_CONNECTORS: DataFeedConnectorConfig[] = [
  {
    provider: 'builtin',
    name: 'Built-In QuantReplay Historical & Live WS Stream',
    supportedSymbols: INSTRUMENT_LIST.map((i) => i.id),
    endpoint: '/ws/market',
    status: 'connected',
    description: 'High-resolution deterministic historical OHLCV with session profiles + live WebSocket tick feed.',
  },
  {
    provider: 'oanda',
    name: 'OANDA v20 REST API',
    supportedSymbols: ['OANDA:XAUUSD', 'XAGUSD', 'EURUSD', 'USDJPY', 'NZDUSD', 'USDCAD', 'USDCHF', 'EURGBP'],
    endpoint: 'https://api-fxpractice.oanda.com/v3/instruments/{instrument}/candles',
    status: 'requires_key',
    description: 'Institutional Forex & Metals spot candles (XAU_USD, XAG_USD, EUR_USD, USD_JPY, NZD_USD, USD_CAD, USD_CHF, EUR_GBP).',
  },
  {
    provider: 'binance',
    name: 'Binance Public Market Data API',
    supportedSymbols: ['BTCUSD'],
    endpoint: '/api/feed/binance?symbol=BTCUSDT',
    status: 'ready',
    description: 'Live 24/7 Spot BTCUSDT klines proxied through /api/feed/binance (no key required).',
  },
  {
    provider: 'twelvedata',
    name: 'Twelve Data / Polygon / Yahoo Finance',
    supportedSymbols: ['USTEC', 'US500', 'US30', 'DE30', 'UK100', 'SPY', 'VOO', 'DIA', 'AGG'],
    endpoint: 'https://api.twelvedata.com/time_series',
    status: 'requires_key',
    description: 'Global Equity Indices & ETFs connector (USTEC, US500, US30, DE40, UK100, SPY, VOO, DIA, AGG).',
  },
];

export class BuiltInDataFeedAdapter implements DataFeedAdapter {
  readonly id: FeedProviderId = 'builtin';
  readonly name = 'Built-In QuantReplay Feed';

  async fetchHistorical(
    symbol: SymbolId,
    timeframe: Timeframe,
    replayTimestamp?: number | null,
    customCandles?: Candle[]
  ): Promise<Candle[]> {
    return getImportedChartCandles(symbol, timeframe, replayTimestamp, customCandles);
  }
}

export class BinanceLiveAdapter implements DataFeedAdapter {
  readonly id: FeedProviderId = 'binance';
  readonly name = 'Binance Spot API';

  private mapTimeframe(tf: Timeframe): string {
    const map: Record<Timeframe, string> = {
      '1m': '1m',
      '3m': '3m',
      '5m': '5m',
      '15m': '15m',
      '30m': '30m',
      '1H': '1h',
      '4H': '4h',
      '1D': '1d',
      '1W': '1w',
      '1M': '1M',
    };
    return map[tf];
  }

  async fetchHistorical(symbol: SymbolId, timeframe: Timeframe): Promise<Candle[]> {
    if (symbol !== 'BTCUSD') {
      throw new Error('Binance adapter supports BTCUSD only.');
    }
    const interval = this.mapTimeframe(timeframe);
    const res = await fetch(`/api/feed/binance?symbol=BTCUSDT&interval=${interval}&limit=300`);
    if (!res.ok) {
      throw new Error(`Binance proxy failed (${res.status})`);
    }
    const data = await res.json();
    if (!Array.isArray(data.candles) || data.candles.length === 0) {
      throw new Error('No candles returned from Binance');
    }
    return (data.candles as Candle[]).filter(
      (c) =>
        c &&
        Number.isFinite(c.time) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close)
    );
  }
}

export class OandaV20Adapter implements DataFeedAdapter {
  readonly id: FeedProviderId = 'oanda';
  readonly name = 'OANDA v20 REST';
  private baseUrl: string;
  private token: string;

  constructor(token: string, practice = true) {
    this.token = token;
    this.baseUrl = practice
      ? 'https://api-fxpractice.oanda.com/v3'
      : 'https://api-fxtrade.oanda.com/v3';
  }

  async fetchHistorical(symbol: SymbolId, timeframe: Timeframe): Promise<Candle[]> {
    const instrumentMap: Partial<Record<SymbolId, string>> = {
      'OANDA:XAUUSD': 'XAU_USD',
      XAGUSD: 'XAG_USD',
      USOIL: 'WTICO_USD',
      EURUSD: 'EUR_USD',
      USDJPY: 'USD_JPY',
      NZDUSD: 'NZD_USD',
      USDCAD: 'USD_CAD',
      USDCHF: 'USD_CHF',
      EURGBP: 'EUR_GBP',
      USTEC: 'NAS100_USD',
      US500: 'SPX500_USD',
      US30: 'US30_USD',
      DE30: 'DE30_EUR',
      UK100: 'UK100_GBP',
    };
    const granMap: Record<Timeframe, { gran: string; needsAgg3m?: boolean }> = {
      '1m': { gran: 'M1' },
      '3m': { gran: 'M1', needsAgg3m: true },
      '5m': { gran: 'M5' },
      '15m': { gran: 'M15' },
      '30m': { gran: 'M30' },
      '1H': { gran: 'H1' },
      '4H': { gran: 'H4' },
      '1D': { gran: 'D' },
      '1W': { gran: 'W' },
      '1M': { gran: 'M' },
    };
    const inst = instrumentMap[symbol];
    if (!inst) throw new Error(`OANDA adapter does not map ${symbol}`);
    const spec = granMap[timeframe];
    const count = spec.needsAgg3m ? 900 : 300;
    const res = await fetch(
      `${this.baseUrl}/instruments/${inst}/candles?granularity=${spec.gran}&price=M&count=${count}`,
      {
        headers: { Authorization: `Bearer ${this.token}` },
      }
    );
    if (!res.ok) throw new Error(`OANDA API error ${res.status}`);
    const json = await res.json();
    const raw: Candle[] = [];
    for (const c of (json.candles || []) as Array<{
      time: string;
      volume?: number;
      mid?: { o: string; h: string; l: string; c: string };
    }>) {
      if (!c.mid) continue;
      const time = Math.floor(Date.parse(c.time) / 1000);
      const open = Number(c.mid.o);
      const high = Number(c.mid.h);
      const low = Number(c.mid.l);
      const close = Number(c.mid.c);
      const volume = Number(c.volume || 0);
      if (
        Number.isFinite(time) &&
        Number.isFinite(open) &&
        Number.isFinite(high) &&
        Number.isFinite(low) &&
        Number.isFinite(close) &&
        open > 0
      ) {
        raw.push({
          time,
          open,
          high: Math.max(open, high, low, close),
          low: Math.min(open, high, low, close),
          close,
          volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
        });
      }
    }
    raw.sort((a, b) => a.time - b.time);
    if (!spec.needsAgg3m) return raw;
    // Aggregate 1m bars into 3m buckets so 3m never silently returns 5m data
    const out: Candle[] = [];
    for (const b of raw) {
      const bucket = Math.floor(b.time / 180) * 180;
      const prev = out[out.length - 1];
      if (prev && prev.time === bucket) {
        if (b.high > prev.high) prev.high = b.high;
        if (b.low < prev.low) prev.low = b.low;
        prev.close = b.close;
        prev.volume += b.volume;
      } else {
        out.push({ time: bucket, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });
      }
    }
    return out.length > 300 ? out.slice(out.length - 300) : out;
  }
}

/**
 * WebSocket Client for high-performance live market tick streaming from `/ws/market`.
 */
export class MarketWebSocketClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private closedManually = false;
  private onTicksCallback: (ticks: MarketTick[]) => void;
  private onStatusCallback?: (connected: boolean) => void;

  constructor(
    onTicks: (ticks: MarketTick[]) => void,
    onStatus?: (connected: boolean) => void
  ) {
    this.onTicksCallback = onTicks;
    this.onStatusCallback = onStatus;
  }

  connect() {
    if (typeof window === 'undefined') return;
    this.closedManually = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const prev = this.ws;
      this.ws = null;
      prev.onopen = null;
      prev.onmessage = null;
      prev.onclose = null;
      prev.onerror = null;
      try {
        prev.close();
      } catch {
        // Ignore close errors
      }
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws/market`;

    try {
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.reconnectAttempt = 0;
        this.onStatusCallback?.(true);
      };
      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        try {
          const msg = JSON.parse(String(event.data));
          if ((msg.type === 'snapshot' || msg.type === 'ticks') && Array.isArray(msg.ticks)) {
            this.onTicksCallback(msg.ticks as MarketTick[]);
          }
        } catch {
          // Ignore malformed WS message
        }
      };
      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.onStatusCallback?.(false);
        if (!this.closedManually) {
          const delay = Math.min(30_000, 1500 * Math.pow(2, this.reconnectAttempt));
          this.reconnectAttempt = Math.min(this.reconnectAttempt + 1, 6);
          this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (!this.closedManually) this.connect();
          }, delay);
        }
      };
      ws.onerror = () => {
        if (this.ws !== ws) return;
        try {
          ws.close();
        } catch {
          // Ignore
        }
      };
    } catch {
      this.ws = null;
      this.onStatusCallback?.(false);
    }
  }

  disconnect() {
    this.closedManually = true;
    this.reconnectAttempt = 0;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const prev = this.ws;
      this.ws = null;
      prev.onopen = null;
      prev.onmessage = null;
      prev.onclose = null;
      prev.onerror = null;
      try {
        prev.close();
      } catch {
        // Ignore
      }
    }
  }
}

export const defaultDataFeed = new BuiltInDataFeedAdapter();
export const binanceDataFeed = new BinanceLiveAdapter();
