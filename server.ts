import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { registerMarketApi } from './server/marketApi';
import { ALL_SYMBOLS } from './scripts/data/db';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: Date.now(), symbols: ALL_SYMBOLS });
  });

  // Real historical 1m SQLite Market API (read-only queries + sync/verify endpoints)
  const marketApi = registerMarketApi(app);

  const server = http.createServer(app);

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
    marketApi.close();
    server.close();
  });
}

startServer();
