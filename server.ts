import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { registerMarketApi } from './server/marketApi.ts';
import { registerProfilesApi } from './server/profilesApi.ts';
import { ALL_SYMBOLS } from './scripts/data/db.ts';
import { initRustDataEngineFromBytes } from './src/engine/rustDataEngine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const distDir = path.resolve(__dirname, 'dist');
const IS_PROD =
  process.env.NODE_ENV === 'production' ||
  (!process.argv.includes('--dev') && fs.existsSync(path.join(distDir, 'index.html')));

const COMPRESSIBLE_CT = /^(text\/|application\/(javascript|json|xml|wasm)|image\/svg\+xml)/i;

const MAX_STATIC_COMPRESSED_ENTRIES = 128;

function setStaticCacheEntry(
  key: string,
  entry: { mtimeMs: number; data: Buffer; encoded: boolean }
): void {
  if (staticCompressedCache.has(key)) staticCompressedCache.delete(key);
  while (staticCompressedCache.size >= MAX_STATIC_COMPRESSED_ENTRIES) {
    const oldest = staticCompressedCache.keys().next().value;
    if (oldest === undefined) break;
    staticCompressedCache.delete(oldest);
  }
  staticCompressedCache.set(key, entry);
}

/**
 * Lightweight zero-dependency async Brotli/Gzip response compression for JSON API & static assets.
 * Runs asynchronously so large 5,000-candle responses never block the Node.js event loop.
 */
function compressionMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'HEAD') {
    next();
    return;
  }
  const ae = String(req.headers['accept-encoding'] ?? '');
  const enc: 'br' | 'gzip' | null = ae.includes('gzip')
    ? 'gzip'
    : ae.includes('br')
      ? 'br'
      : null;
  if (!enc) {
    next();
    return;
  }

  res.json = ((body: unknown) => {
    if (res.headersSent || res.writableEnded) return res;
    const raw = Buffer.from(JSON.stringify(body), 'utf8');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Vary', 'Accept-Encoding');
    if (raw.length < 1024 || res.getHeader('Content-Encoding')) {
      res.setHeader('Content-Length', raw.length);
      return res.send(raw);
    }

    const onCompressed = (err: Error | null, compressed: Buffer) => {
      if (res.headersSent || res.writableEnded) return;
      if (err || !compressed || compressed.length >= raw.length) {
        res.setHeader('Content-Length', raw.length);
        res.send(raw);
        return;
      }
      res.setHeader('Content-Encoding', enc);
      res.setHeader('Content-Length', compressed.length);
      res.send(compressed);
    };

    if (enc === 'br') {
      zlib.brotliCompress(
        raw,
        { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 2 } },
        onCompressed
      );
    } else {
      zlib.gzip(raw, { level: 4 }, onCompressed);
    }
    return res;
  }) as Response['json'];

  // Compress static JS/CSS/HTML files in production with bounded in-memory cache per asset+encoding
  if (IS_PROD && req.method === 'GET' && !req.path.startsWith('/api/')) {
    const relPath = req.path === '/' ? 'index.html' : req.path.replace(/^\/+/, '');
    const fullPath = path.resolve(distDir, relPath);
    if (fullPath.startsWith(distDir + path.sep)) {
      let stat: fs.Stats | null = null;
      try {
        stat = fs.statSync(fullPath);
      } catch {
        stat = null;
      }
      if (stat?.isFile()) {
        const ext = path.extname(fullPath).toLowerCase();
        const mimeMap: Record<string, string> = {
          '.js': 'application/javascript; charset=utf-8',
          '.mjs': 'application/javascript; charset=utf-8',
          '.css': 'text/css; charset=utf-8',
          '.html': 'text/html; charset=utf-8',
          '.json': 'application/json; charset=utf-8',
          '.svg': 'image/svg+xml',
          '.wasm': 'application/wasm',
        };
        const ct = mimeMap[ext];
        if (ct && COMPRESSIBLE_CT.test(ct)) {
          const cacheKey = `${fullPath}:${enc}`;
          let entry = staticCompressedCache.get(cacheKey);
          if (!entry || entry.mtimeMs !== stat.mtimeMs) {
            const raw = fs.readFileSync(fullPath);
            const data =
              raw.length >= 1024
                ? enc === 'br'
                  ? zlib.brotliCompressSync(raw, {
                      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
                    })
                  : zlib.gzipSync(raw, { level: 6 })
                : raw;
            entry = { mtimeMs: stat.mtimeMs, data, encoded: raw.length >= 1024 };
            setStaticCacheEntry(cacheKey, entry);
          }
          res.setHeader('Content-Type', ct);
          res.setHeader('Vary', 'Accept-Encoding');
          if (relPath.startsWith('assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'no-cache');
          }
          if (entry.encoded) {
            res.setHeader('Content-Encoding', enc);
          }
          res.setHeader('Content-Length', entry.data.length);
          res.end(entry.data);
          return;
        }
      }
    }
  }

  next();
}

const staticCompressedCache = new Map<string, { mtimeMs: number; data: Buffer; encoded: boolean }>();

async function startServer() {
  const wasmFile = path.resolve(__dirname, 'public/wasm/quant_engine.wasm');
  if (fs.existsSync(wasmFile)) {
    void initRustDataEngineFromBytes(fs.readFileSync(wasmFile));
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(compressionMiddleware);
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: Date.now(), symbols: ALL_SYMBOLS });
  });

  // Real historical 1m SQLite + live Spot/Mid Market API
  const marketApi = registerMarketApi(app);

  // Username-only team profile storage API (data/profiles/<username>.json)
  registerProfilesApi(app);

  const server = http.createServer(app);

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      express.static(distDir, {
        etag: true,
        maxAge: '365d',
        immutable: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`QuantReplay server listening on http://0.0.0.0:${PORT}`);
  });

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    marketApi.close();
    server.close();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer();
