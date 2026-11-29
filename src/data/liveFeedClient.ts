import type { Candle, SymbolId } from './types';
import { getLatestRealQuote, isStaticHostingMode } from './marketClient';

export interface LiveTickMessage {
  symbol: SymbolId;
  price: number;
  bid?: number;
  ask?: number;
  prevClose: number;
  candle: Candle;
  recentBars?: Candle[];
  isFinal: boolean;
  source: 'binance' | 'oanda' | 'dukascopy' | 'swissquote' | 'yahoo';
  updatedAt: number;
}

const BINANCE_BROWSER_WS_URLS = [
  'wss://data-stream.binance.vision/stream?streams=btcusdt@kline_1m/btcusdt@bookTicker',
  'wss://stream.binance.com:9443/stream?streams=btcusdt@kline_1m/btcusdt@bookTicker',
];

/**
 * Connects to the backend Server-Sent Events live market stream (`/api/live/stream`)
 * when running with the local Express server, and automatically falls back to direct
 * browser Binance Spot WebSocket streaming on static hosts (e.g. GitHub Pages).
 */
export function startLiveFeedClient(
  onTicks: (ticks: LiveTickMessage[]) => void,
  onStatusChange?: (connected: boolean) => void
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  let closed = false;
  let es: EventSource | null = null;
  let ws: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let retryAttempt = 0;
  let wsIdx = 0;
  let sseFailures = 0;
  let useDirectBinanceWs = isStaticHostingMode();

  let latestBtcBar: Candle | null = null;
  let latestBtcBid: number | undefined;
  let latestBtcAsk: number | undefined;
  let lastBookEmitAt = 0;

  const clearReconnect = () => {
    if (reconnectTimer != null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const connectDirectBinanceWs = () => {
    if (closed || typeof WebSocket === 'undefined') return;
    clearReconnect();
    const url = BINANCE_BROWSER_WS_URLS[wsIdx % BINANCE_BROWSER_WS_URLS.length];
    try {
      ws = new WebSocket(url);
    } catch {
      onStatusChange?.(false);
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      retryAttempt = 0;
      onStatusChange?.(true);
    };

    ws.onmessage = (ev: MessageEvent) => {
      try {
        interface BinancePayload {
          k?: { t: number; o: string; h: string; l: string; c: string; v: string; x: boolean };
          b?: string;
          a?: string;
        }
        const env = JSON.parse(String(ev.data)) as BinancePayload & { data?: BinancePayload };
        const p = env.data ?? env;
        const prevClose = getLatestRealQuote('BTCUSD')?.prevClose;

        if (p.b && p.a && !p.k) {
          const bid = Number(p.b);
          const ask = Number(p.a);
          if (Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask > 0) {
            latestBtcBid = bid;
            latestBtcAsk = ask;
            const now = Date.now();
            if (latestBtcBar && now - lastBookEmitAt >= 350) {
              lastBookEmitAt = now;
              const mid = Number(((bid + ask) / 2).toFixed(2));
              latestBtcBar = {
                ...latestBtcBar,
                close: mid,
                high: Math.max(latestBtcBar.high, mid),
                low: Math.min(latestBtcBar.low, mid),
              };
              onTicks([
                {
                  symbol: 'BTCUSD',
                  price: mid,
                  bid,
                  ask,
                  prevClose: prevClose ?? latestBtcBar.open,
                  candle: latestBtcBar,
                  isFinal: false,
                  source: 'binance',
                  updatedAt: now,
                },
              ]);
            }
          }
          return;
        }

        if (!p.k) return;
        const bar: Candle = {
          time: Math.floor(p.k.t / 1000),
          open: Number(p.k.o),
          high: Number(p.k.h),
          low: Number(p.k.l),
          close: Number(p.k.c),
          volume: Number(p.k.v) || 0,
        };
        if (!Number.isFinite(bar.close) || bar.close <= 0) return;
        latestBtcBar = bar;
        const now = Date.now();
        lastBookEmitAt = now;
        onTicks([
          {
            symbol: 'BTCUSD',
            price: bar.close,
            bid: latestBtcBid,
            ask: latestBtcAsk,
            prevClose: prevClose ?? bar.open,
            candle: bar,
            isFinal: Boolean(p.k.x),
            source: 'binance',
            updatedAt: now,
          },
        ]);
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onclose = () => {
      onStatusChange?.(false);
      ws = null;
      wsIdx++;
      scheduleReconnect();
    };

    ws.onerror = () => {
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };
  };

  const connectSse = () => {
    if (closed) return;
    clearReconnect();

    if (useDirectBinanceWs || isStaticHostingMode() || typeof EventSource === 'undefined') {
      useDirectBinanceWs = true;
      connectDirectBinanceWs();
      return;
    }

    try {
      es = new EventSource('/api/live/stream');
    } catch {
      sseFailures++;
      if (sseFailures >= 2 || isStaticHostingMode()) {
        useDirectBinanceWs = true;
        connectDirectBinanceWs();
        return;
      }
      onStatusChange?.(false);
      scheduleReconnect();
      return;
    }

    es.onopen = () => {
      retryAttempt = 0;
      sseFailures = 0;
      onStatusChange?.(true);
    };

    es.addEventListener('snapshot', (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as { ticks?: LiveTickMessage[] };
        if (Array.isArray(parsed.ticks) && parsed.ticks.length > 0) {
          onTicks(parsed.ticks);
        }
      } catch {
        // Ignore malformed frame
      }
    });

    es.addEventListener('tick', (ev: MessageEvent) => {
      try {
        const tick = JSON.parse(ev.data) as LiveTickMessage;
        if (tick && tick.symbol && Number.isFinite(tick.price)) {
          onTicks([tick]);
        }
      } catch {
        // Ignore malformed frame
      }
    });

    es.onerror = () => {
      onStatusChange?.(false);
      if (es) {
        es.close();
        es = null;
      }
      sseFailures++;
      if (isStaticHostingMode() || sseFailures >= 2) {
        useDirectBinanceWs = true;
        connectDirectBinanceWs();
        return;
      }
      scheduleReconnect();
    };
  };

  const scheduleReconnect = () => {
    if (closed) return;
    clearReconnect();
    const delayMs = Math.min(15000, 1200 * Math.pow(1.6, retryAttempt));
    retryAttempt = Math.min(retryAttempt + 1, 8);
    reconnectTimer = setTimeout(() => {
      if (useDirectBinanceWs) connectDirectBinanceWs();
      else connectSse();
    }, delayMs);
  };

  connectSse();

  return () => {
    closed = true;
    clearReconnect();
    if (es) {
      es.close();
      es = null;
    }
    if (ws) {
      ws.close();
      ws = null;
    }
    onStatusChange?.(false);
  };
}
