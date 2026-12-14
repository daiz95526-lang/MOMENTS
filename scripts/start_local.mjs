/**
 * Single-command local launcher for MOMENTS Private Edition (Windows & Linux).
 *
 * Starts the Hono API server on loopback and serves the built API-mode frontend (`dist/`)
 * from a single local HTTP origin (default http://127.0.0.1:4173), proxying `/api/*` and
 * `/media/*` to the backend without needing Docker or two separate terminals.
 *
 * Prerequisites:
 *   npm run build:api
 *
 * Usage:
 *   npm run start:local
 *   MOMENTS_DATA_DIR=/path/to/archive MOMENTS_WEB_PORT=4173 npm run start:local
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(rootDir, 'dist');

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('[start:local] Missing dist/index.html. Run `npm run build:api` first.');
  process.exit(1);
}
if (fs.existsSync(path.join(distDir, 'media'))) {
  console.error(
    '[start:local] dist/ contains Sample media (dist/media). Rebuild for API mode with `npm run build:api` before launching Private Archive mode.',
  );
  process.exit(1);
}

const apiHost = process.env.MOMENTS_HOST || '127.0.0.1';
const apiPort = Number(process.env.MOMENTS_PORT || 3001);
const webHost = process.env.MOMENTS_WEB_HOST || '127.0.0.1';
const webPort = Number(process.env.MOMENTS_WEB_PORT || 4173);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wav': 'audio/wav',
  '.ico': 'image/x-icon',
};

const apiChild = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
  cwd: rootDir,
  env: {
    ...process.env,
    MOMENTS_HOST: apiHost,
    MOMENTS_PORT: String(apiPort),
  },
  stdio: 'inherit',
});

apiChild.on('exit', (code, signal) => {
  if (!shuttingDown) {
    console.error(`[start:local] API process exited unexpectedly (code=${code}, signal=${signal}).`);
    process.exit(code || 1);
  }
});

async function waitForApiReady(timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://${apiHost}:${apiPort}/api/v1/health`, {
        signal: AbortSignal.timeout(1500),
      });
      if (res.ok) return;
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`API server did not become healthy at http://${apiHost}:${apiPort} within ${timeoutMs}ms`);
}

function proxyToApi(req, res) {
  const headers = { ...req.headers };
  delete headers['x-real-ip'];
  const proxyReq = http.request(
    {
      hostname: apiHost,
      port: apiPort,
      path: req.url,
      method: req.method,
      headers,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'UPSTREAM_UNAVAILABLE', detail: err.message }));
    }
  });
  req.pipe(proxyReq);
}

function serveStatic(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }
  const urlPath = (req.url || '/').split('?')[0];
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  const safeRel = path.normalize(decoded).replace(/^([/\\])+/, '');
  let target = path.resolve(distDir, safeRel);
  if (!target.startsWith(distDir + path.sep) && target !== distDir) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  const isStaticAsset = /^\/(assets|textures|audio)\//.test(decoded) || decoded === '/favicon.svg';
  let filePath = null;
  if (fs.existsSync(target) && fs.statSync(target).isFile()) {
    filePath = target;
  } else if (!isStaticAsset) {
    filePath = path.join(distDir, 'index.html');
  }

  if (!filePath || !fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl = decoded.startsWith('/assets/')
    ? 'public, max-age=31536000, immutable'
    : isStaticAsset
      ? 'public, max-age=604800'
      : 'no-cache';

  res.writeHead(200, {
    'Content-Type': mime,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

const webServer = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (
    urlPath === '/api' ||
    urlPath.startsWith('/api/') ||
    urlPath === '/media' ||
    urlPath.startsWith('/media/')
  ) {
    proxyToApi(req, res);
    return;
  }
  serveStatic(req, res);
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n[start:local] Shutting down MOMENTS...');
  webServer.close(() => {
    apiChild.kill('SIGTERM');
    setTimeout(() => process.exit(0), 2000).unref();
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

webServer.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(
      `[start:local] Port ${webPort} is already in use (端口 ${webPort} 已被占用).`,
    );
    console.error(
      `[start:local] MOMENTS may already be running in another window. To use another port, set MOMENTS_WEB_PORT (e.g. $env:MOMENTS_WEB_PORT = "4174"; npm.cmd run start:local).`,
    );
  } else {
    console.error('[start:local] Web server error:', err);
  }
  shuttingDown = true;
  apiChild.kill('SIGTERM');
  process.exit(1);
});

await waitForApiReady();
webServer.listen(webPort, webHost, () => {
  console.log('');
  console.log(`[start:local] MOMENTS Private Edition ready at http://${webHost}:${webPort}`);
  console.log(`[start:local] API backend bound internally at http://${apiHost}:${apiPort}`);
  console.log(`[start:local] 请在浏览器打开 / Open in browser: http://${webHost}:${webPort}`);
  console.log(
    '[start:local] 请保持本终端窗口运行；按 Ctrl + C 可安全关闭服务（你的照片与回忆数据不会丢失）。',
  );
});
