import type { Candle, SymbolId } from './types';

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

/**
 * Connects to the backend Server-Sent Events live market stream (`/api/live/stream`)
 * powered by real Binance Spot WebSocket + Dukascopy Spot/CFD MID quotes.
 * Automatically reconnects with backoff if the connection drops.
 */
export function startLiveFeedClient(
  onTicks: (ticks: LiveTickMessage[]) => void,
  onStatusChange?: (connected: boolean) => void
): () => void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
    return () => {};
  }

  let closed = false;
  let es: EventSource | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let retryAttempt = 0;

  const clearReconnect = () => {
    if (reconnectTimer != null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const connect = () => {
    if (closed) return;
    clearReconnect();

    try {
      es = new EventSource('/api/live/stream');
    } catch {
      onStatusChange?.(false);
      scheduleReconnect();
      return;
    }

    es.onopen = () => {
      retryAttempt = 0;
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
      scheduleReconnect();
    };
  };

  const scheduleReconnect = () => {
    if (closed) return;
    clearReconnect();
    const delayMs = Math.min(15000, 1200 * Math.pow(1.6, retryAttempt));
    retryAttempt = Math.min(retryAttempt + 1, 8);
    reconnectTimer = setTimeout(() => {
      connect();
    }, delayMs);
  };

  connect();

  return () => {
    closed = true;
    clearReconnect();
    if (es) {
      es.close();
      es = null;
    }
    onStatusChange?.(false);
  };
}
