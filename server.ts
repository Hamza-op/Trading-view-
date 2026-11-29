import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { registerMarketApi } from './server/marketApi.ts';
import { ALL_SYMBOLS } from './scripts/data/db.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const distDir = path.resolve(__dirname, 'dist');
const IS_PROD =
  process.env.NODE_ENV === 'production' ||
  (!process.argv.includes('--dev') && fs.existsSync(path.join(distDir, 'index.html')));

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
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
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
