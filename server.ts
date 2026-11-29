import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

interface SymbolState {
  id: string;
  price: number;
  open: number;
  tickSize: number;
  volatility: number;
  decimals: number;
}

const MARKET_STATE: Record<string, SymbolState> = {
  'OANDA:XAUUSD': { id: 'OANDA:XAUUSD', price: 3668.50, open: 3668.50, tickSize: 0.01, volatility: 0.35, decimals: 2 },
  'BTCUSD': { id: 'BTCUSD', price: 59328.30, open: 59328.30, tickSize: 0.5, volatility: 18.0, decimals: 2 },
  'USTEC': { id: 'USTEC', price: 26726.39, open: 26726.39, tickSize: 0.25, volatility: 2.8, decimals: 2 },
  'DE30': { id: 'DE30', price: 25441.24, open: 25441.24, tickSize: 0.5, volatility: 2.4, decimals: 2 },
  'EURUSD': { id: 'EURUSD', price: 1.09385, open: 1.09385, tickSize: 0.00001, volatility: 0.00009, decimals: 5 },
  'USDJPY': { id: 'USDJPY', price: 159.515, open: 159.515, tickSize: 0.001, volatility: 0.014, decimals: 3 },
};

function roundToTick(value: number, tickSize: number, decimals: number): number {
  const rounded = Math.round(value / tickSize) * tickSize;
  return Number(rounded.toFixed(decimals));
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  // Health & API endpoints
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: Date.now(), symbols: Object.keys(MARKET_STATE) });
  });

  // Pluggable external feed proxy (Binance public klines for BTCUSD, or custom user-provided connector test)
  app.get('/api/feed/binance', async (req, res) => {
    try {
      const symbol = String(req.query.symbol || 'BTCUSDT').replace(/[^A-Z0-9]/gi, '');
      const interval = String(req.query.interval || '15m').replace(/[^a-z0-9]/gi, '');
      const limit = Math.min(1000, Math.max(10, Number(req.query.limit) || 200));
      const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
      const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!response.ok) {
        res.status(response.status).json({ error: `Binance API returned ${response.status}` });
        return;
      }
      const raw = (await response.json()) as unknown[][];
      const candles = raw.map((row) => ({
        time: Math.floor(Number(row[0]) / 1000),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
      }));
      res.json({ provider: 'binance', symbol, interval, candles });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to reach Binance API' });
    }
  });

  // Cached 3-year real historical market data endpoint across all 6 instruments
  interface CachedHistoryPayload {
    symbol: string;
    source: 'binance' | 'yahoo';
    fetchedAt: number;
    daily: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }>;
    hourly: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }>;
  }
  const historyCache = new Map<string, CachedHistoryPayload>();
  const HISTORY_CACHE_TTL_MS = 10 * 60 * 1000;

  const YAHOO_SYMBOL_MAP: Record<string, string> = {
    'OANDA:XAUUSD': 'GC=F',
    USTEC: '^NDX',
    DE30: '^GDAXI',
    EURUSD: 'EURUSD=X',
    USDJPY: 'JPY=X',
  };

  function sanitizeCandles(
    raw: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }>,
    bucketSec: number,
    decimals: number
  ) {
    const byTime = new Map<number, { time: number; open: number; high: number; low: number; close: number; volume: number }>();
    for (const c of raw) {
      if (
        !Number.isFinite(c.time) ||
        !Number.isFinite(c.open) ||
        !Number.isFinite(c.high) ||
        !Number.isFinite(c.low) ||
        !Number.isFinite(c.close) ||
        c.open <= 0 ||
        c.close <= 0
      ) {
        continue;
      }
      const t = Math.floor(c.time / bucketSec) * bucketSec;
      const o = Number(c.open.toFixed(decimals));
      const cl = Number(c.close.toFixed(decimals));
      const h = Number(Math.max(o, cl, c.high).toFixed(decimals));
      const l = Number(Math.min(o, cl, c.low).toFixed(decimals));
      const v = Number.isFinite(c.volume) && c.volume > 0 ? Math.round(c.volume) : 1000;
      byTime.set(t, { time: t, open: o, high: h, low: l, close: cl, volume: v });
    }
    return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  }

  async function fetchYahooSeries(yahooSym: string, range: string, interval: string, bucketSec: number, decimals: number) {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSym)}?range=${range}&interval=${interval}`;
    const r = await fetch(url, {
      signal: AbortSignal.timeout(8000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; QuantReplay/1.0)' },
    });
    if (!r.ok) throw new Error(`Yahoo ${yahooSym} ${interval} HTTP ${r.status}`);
    const j = (await r.json()) as {
      chart?: {
        result?: Array<{
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
          };
        }>;
      };
    };
    const res0 = j.chart?.result?.[0];
    const ts = res0?.timestamp ?? [];
    const q = res0?.indicators?.quote?.[0];
    if (!q || ts.length === 0) return [];
    const raw: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }> = [];
    for (let i = 0; i < ts.length; i++) {
      const o = q.open?.[i];
      const h = q.high?.[i];
      const l = q.low?.[i];
      const c = q.close?.[i];
      const v = q.volume?.[i];
      if (o == null || h == null || l == null || c == null) continue;
      raw.push({ time: ts[i], open: o, high: h, low: l, close: c, volume: v ?? 1500 });
    }
    return sanitizeCandles(raw, bucketSec, decimals);
  }

  async function fetchBinance3YearHistory(decimals: number) {
    const nowMs = Date.now();
    // 2 paginated 1d requests -> ~1,160 real daily bars (> 3.1 years)
    const rLatest = await fetch(
      `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1000`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!rLatest.ok) throw new Error(`Binance 1d HTTP ${rLatest.status}`);
    const latestRaw = (await rLatest.json()) as unknown[][];
    const earliestMs = latestRaw.length > 0 ? Number(latestRaw[0][0]) : nowMs;

    let olderRaw: unknown[][] = [];
    try {
      const rOlder = await fetch(
        `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=200&endTime=${earliestMs - 1}`,
        { signal: AbortSignal.timeout(6000) }
      );
      if (rOlder.ok) olderRaw = (await rOlder.json()) as unknown[][];
    } catch {
      // Optional warmup page
    }

    const combinedDaily = [...olderRaw, ...latestRaw].map((row) => ({
      time: Math.floor(Number(row[0]) / 1000),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
    }));

    // Fetch 2 pages of real 1h candles (~2,000 real hourly bars ~83 days)
    let hourlyRaw: unknown[][] = [];
    try {
      const rH1 = await fetch(
        `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1h&limit=1000`,
        { signal: AbortSignal.timeout(8000) }
      );
      if (rH1.ok) {
        const h1 = (await rH1.json()) as unknown[][];
        hourlyRaw = h1;
        if (h1.length > 0) {
          const rH2 = await fetch(
            `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1h&limit=1000&endTime=${Number(h1[0][0]) - 1}`,
            { signal: AbortSignal.timeout(6000) }
          );
          if (rH2.ok) {
            const h2 = (await rH2.json()) as unknown[][];
            hourlyRaw = [...h2, ...h1];
          }
        }
      }
    } catch {
      // Non-fatal
    }

    const hourlyMapped = hourlyRaw.map((row) => ({
      time: Math.floor(Number(row[0]) / 1000),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
    }));

    return {
      daily: sanitizeCandles(combinedDaily, 86400, decimals),
      hourly: sanitizeCandles(hourlyMapped, 3600, decimals),
    };
  }

  async function fetchOrLoadSymbolHistory(symbol: string): Promise<CachedHistoryPayload | null> {
    const state = MARKET_STATE[symbol];
    if (!state) return null;
    const cached = historyCache.get(symbol);
    if (cached && Date.now() - cached.fetchedAt < HISTORY_CACHE_TTL_MS) {
      return cached;
    }

    let payload: CachedHistoryPayload;
    if (symbol === 'BTCUSD') {
      const { daily, hourly } = await fetchBinance3YearHistory(state.decimals);
      payload = { symbol, source: 'binance', fetchedAt: Date.now(), daily, hourly };
    } else {
      const yahooSym = YAHOO_SYMBOL_MAP[symbol];
      const [daily, hourly] = await Promise.all([
        fetchYahooSeries(yahooSym, '3y', '1d', 86400, state.decimals),
        fetchYahooSeries(yahooSym, '730d', '1h', 3600, state.decimals).catch(() => []),
      ]);
      payload = { symbol, source: 'yahoo', fetchedAt: Date.now(), daily, hourly };
    }

    if (payload.daily.length > 10) {
      const lastBar =
        payload.hourly.length > 0
          ? payload.hourly[payload.hourly.length - 1]
          : payload.daily[payload.daily.length - 1];
      state.price = lastBar.close;
      state.open = lastBar.open;
      historyCache.set(symbol, payload);
      return payload;
    }
    return null;
  }

  app.get('/api/feed/history', async (req, res) => {
    const symbol = String(req.query.symbol || '').trim();
    if (!MARKET_STATE[symbol]) {
      res.status(400).json({ error: `Unsupported symbol: ${symbol}` });
      return;
    }

    try {
      const payload = await fetchOrLoadSymbolHistory(symbol);
      if (payload) {
        res.json(payload);
        return;
      }
      res.status(502).json({ error: `Insufficient historical bars returned for ${symbol}` });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : `Failed to fetch real history for ${symbol}`,
      });
    }
  });

  // Pre-warm all 6 markets in background right at server boot so clients sync in milliseconds
  void Promise.allSettled(
    Object.keys(MARKET_STATE).map((sym) => fetchOrLoadSymbolHistory(sym).catch(() => null))
  );

  const server = http.createServer(app);

  // WebSocket Server for high-performance real-time market tick streaming
  const wss = new WebSocketServer({ noServer: true });
  const clientSubscriptions = new Map<WebSocket, Set<string>>();

  server.on('upgrade', (request, socket, head) => {
    const pathname = request.url ? new URL(request.url, `http://${request.headers.host}`).pathname : '';
    if (pathname === '/ws/market') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    const subs = new Set<string>(Object.keys(MARKET_STATE));
    clientSubscriptions.set(ws, subs);

    // Send initial snapshot
    const snapshot = Object.values(MARKET_STATE).map((s) => ({
      symbol: s.id,
      price: s.price,
      open: s.open,
      change: Number((s.price - s.open).toFixed(s.decimals)),
      changePct: Number((((s.price - s.open) / s.open) * 100).toFixed(2)),
      timestamp: Math.floor(Date.now() / 1000),
    }));
    ws.send(JSON.stringify({ type: 'snapshot', ticks: snapshot }));

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(String(data));
        if (msg.type === 'subscribe' && Array.isArray(msg.symbols)) {
          const set = clientSubscriptions.get(ws);
          if (set) {
            set.clear();
            for (const sym of msg.symbols) {
              if (typeof sym === 'string' && MARKET_STATE[sym]) {
                set.add(sym);
              }
            }
          }
        }
      } catch {
        // Ignore malformed payloads
      }
    });

    ws.on('close', () => {
      clientSubscriptions.delete(ws);
    });
  });

  // Broadcast live microstructure ticks over WebSocket every 850ms
  const tickInterval = setInterval(() => {
    if (wss.clients.size === 0) return;

    const nowSec = Math.floor(Date.now() / 1000);
    const updatedTicks: Array<{
      symbol: string;
      price: number;
      bid: number;
      ask: number;
      change: number;
      changePct: number;
      volumeDelta: number;
      timestamp: number;
    }> = [];

    for (const s of Object.values(MARKET_STATE)) {
      // Mean-reverting random walk around open with realistic microstructure jitter
      const drift = (s.open - s.price) * 0.0008;
      const shock = (Math.random() - 0.5) * 2 * s.volatility;
      s.price = roundToTick(Math.max(s.tickSize, s.price + drift + shock), s.tickSize, s.decimals);
      const halfSpread = s.tickSize * 2;
      updatedTicks.push({
        symbol: s.id,
        price: s.price,
        bid: roundToTick(s.price - halfSpread, s.tickSize, s.decimals),
        ask: roundToTick(s.price + halfSpread, s.tickSize, s.decimals),
        change: Number((s.price - s.open).toFixed(s.decimals)),
        changePct: Number((((s.price - s.open) / s.open) * 100).toFixed(2)),
        volumeDelta: Math.round(5 + Math.random() * 45),
        timestamp: nowSec,
      });
    }

    for (const client of wss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      const subs = clientSubscriptions.get(client);
      const filtered = subs ? updatedTicks.filter((t) => subs.has(t.symbol)) : updatedTicks;
      if (filtered.length > 0) {
        client.send(JSON.stringify({ type: 'ticks', ticks: filtered }));
      }
    }
  }, 850);

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`QuantReplay server listening on http://0.0.0.0:${PORT}`);
  });

  process.on('SIGTERM', () => {
    clearInterval(tickInterval);
    wss.close();
    server.close();
  });
}

startServer();
