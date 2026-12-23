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
    return data.candles as Candle[];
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
      EURUSD: 'EUR_USD',
      USDJPY: 'USD_JPY',
    };
    const granMap: Record<Timeframe, string> = {
      '1m': 'M1',
      '3m': 'M5',
      '5m': 'M5',
      '15m': 'M15',
      '30m': 'M30',
      '1H': 'H1',
      '4H': 'H4',
      '1D': 'D',
      '1W': 'W',
      '1M': 'M',
    };
    const inst = instrumentMap[symbol];
    if (!inst) throw new Error(`OANDA adapter does not map ${symbol}`);
    const res = await fetch(`${this.baseUrl}/instruments/${inst}/candles?granularity=${granMap[timeframe]}&count=300`, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error(`OANDA API error ${res.status}`);
    const json = await res.json();
    return (json.candles || []).map((c: { time: string; volume: number; mid: { o: string; h: string; l: string; c: string } }) => ({
      time: Math.floor(Date.parse(c.time) / 1000),
      open: Number(c.mid.o),
      high: Number(c.mid.h),
      low: Number(c.mid.l),
      close: Number(c.mid.c),
      volume: Number(c.volume || 0),
    }));
  }
}

/**
 * WebSocket Client for high-performance live market tick streaming from `/ws/market`.
 */
export class MarketWebSocketClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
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
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws/market`;

    try {
      this.ws = new WebSocket(url);
      this.ws.onopen = () => {
        this.onStatusCallback?.(true);
      };
      this.ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if ((msg.type === 'snapshot' || msg.type === 'ticks') && Array.isArray(msg.ticks)) {
            this.onTicksCallback(msg.ticks as MarketTick[]);
          }
        } catch {
          // Ignore malformed WS message
        }
      };
      this.ws.onclose = () => {
        this.onStatusCallback?.(false);
        if (!this.closedManually) {
          this.reconnectTimer = setTimeout(() => this.connect(), 2500);
        }
      };
      this.ws.onerror = () => {
        this.ws?.close();
      };
    } catch {
      this.onStatusCallback?.(false);
    }
  }

  disconnect() {
    this.closedManually = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}

export const defaultDataFeed = new BuiltInDataFeedAdapter();
export const binanceDataFeed = new BinanceLiveAdapter();
