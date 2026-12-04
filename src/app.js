import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OfficialApiClient } from './clashRoyaleClient.js';
import { DemoApiClient } from './demoClient.js';
import { MissingTagError, RequestError } from './errors.js';
import { extractWinLossStats } from './stats.js';
import { buildPlayerSummary } from './summary.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function securityHeaders() {
  // Note: X-Frame-Options / frame-ancestors are intentionally not restrictive so
  // browser-based live previews (which embed the app) continue to work.
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'geolocation=(), camera=(), microphone=()',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data:",
      "connect-src 'self'",
      "font-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '),
  };
}

function sendJson(req, res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    ...securityHeaders(),
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

/**
 * Creates the internal HTTP server (API + static HTML/CSS/JS hosting).
 * Exported separately from server.js so tests can bind to an ephemeral port.
 */
export function createApp(config, { client, publicDir = DEFAULT_PUBLIC_DIR } = {}) {
  const resolvedPublicDir = path.resolve(publicDir);
  const apiClient =
    client ??
    (config.demoMode
      ? new DemoApiClient()
      : new OfficialApiClient({
          token: config.token,
          baseUrl: config.apiBaseUrl,
          timeoutMs: config.apiTimeoutMs,
          cacheTtlMs: config.cacheTtlMs,
          allowedCidrs: config.allowedCidrs,
        }));

  async function handleStats(req, res, url, pathTag) {
    const queryTag = url.searchParams.get('tag');
    const rawTag = (pathTag ?? queryTag ?? config.defaultPlayerTag ?? '').trim();

    if (!rawTag) {
      throw new MissingTagError();
    }

    const refreshParam = url.searchParams.get('refresh');
    const refresh = refreshParam === '1' || refreshParam === 'true';

    const { player, fetchedAt, cached } = await apiClient.getPlayer(rawTag, { refresh });
    const stats = extractWinLossStats(player);
    const isDemo = apiClient.source === 'demo';

    sendJson(req, res, 200, {
      ...stats,
      summary: buildPlayerSummary(stats, { isDemo }),
      fetchedAt,
      cached,
      source: apiClient.source,
    });
  }

  async function serveStatic(req, res, rawPathname) {
    let pathname;
    try {
      pathname = decodeURIComponent(rawPathname);
    } catch {
      sendJson(req, res, 400, { error: { code: 'bad_path', message: 'مسار غير صالح.' } });
      return;
    }

    if (pathname.includes('\0') || pathname.includes('\\')) {
      sendJson(req, res, 400, { error: { code: 'bad_path', message: 'مسار غير صالح.' } });
      return;
    }

    // Block hidden files/directories (e.g. .env, .git) even if placed near public assets.
    const segments = pathname.split('/').filter(Boolean);
    if (segments.some((segment) => segment.startsWith('.'))) {
      sendJson(req, res, 404, { error: { code: 'not_found', message: 'الملف غير موجود.' } });
      return;
    }

    const relativePath = segments.length === 0 ? 'index.html' : segments.join('/');
    const filePath = path.resolve(resolvedPublicDir, relativePath);
    if (filePath !== resolvedPublicDir && !filePath.startsWith(resolvedPublicDir + path.sep)) {
      sendJson(req, res, 403, { error: { code: 'forbidden', message: 'الوصول مرفوض.' } });
      return;
    }

    let stat;
    try {
      stat = await fsp.stat(filePath);
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') {
        sendJson(req, res, 404, { error: { code: 'not_found', message: 'الملف غير موجود.' } });
        return;
      }
      throw err;
    }

    if (!stat.isFile()) {
      sendJson(req, res, 404, { error: { code: 'not_found', message: 'الملف غير موجود.' } });
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    res.writeHead(200, {
      ...securityHeaders(),
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache',
      'Last-Modified': stat.mtime.toUTCString(),
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    await new Promise((resolve, reject) => {
      const stream = fs.createReadStream(filePath);
      stream.on('error', reject);
      stream.on('end', resolve);
      res.on('close', resolve);
      stream.pipe(res);
    });
  }

  return http.createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(
          req,
          res,
          405,
          { error: { code: 'method_not_allowed', message: 'هذه الطريقة غير مدعومة.' } },
          { Allow: 'GET, HEAD' },
        );
        return;
      }

      const url = new URL(req.url || '/', 'http://internal-server');
      const { pathname } = url;

      if (pathname === '/api/health') {
        sendJson(req, res, 200, {
          ok: true,
          source: apiClient.source,
          demoMode: apiClient.source === 'demo',
          tokenConfigured: Boolean(config.token) || apiClient.source === 'demo',
          defaultPlayerTag: config.defaultPlayerTag,
          allowedCidrs: config.allowedCidrs,
          cacheTtlSeconds: Math.round(config.cacheTtlMs / 1000),
        });
        return;
      }

      if (pathname === '/api/player-stats') {
        await handleStats(req, res, url, null);
        return;
      }

      const playerRouteMatch = /^\/api\/players\/([^/]+)\/stats\/?$/.exec(pathname);
      if (playerRouteMatch) {
        let decodedTag;
        try {
          decodedTag = decodeURIComponent(playerRouteMatch[1]);
        } catch {
          decodedTag = playerRouteMatch[1];
        }
        await handleStats(req, res, url, decodedTag);
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(req, res, 404, { error: { code: 'not_found', message: 'نقطة الـ API غير موجودة.' } });
        return;
      }

      await serveStatic(req, res, pathname);
    } catch (err) {
      if (res.headersSent) {
        res.destroy();
        return;
      }

      if (err instanceof RequestError) {
        const headers = {};
        if (err.retryAfter != null) {
          headers['Retry-After'] = String(err.retryAfter);
        }
        sendJson(req, res, err.httpStatus, { error: err.toJSON() }, headers);
        return;
      }

      console.error('[server] Unhandled error:', err);
      sendJson(req, res, 500, {
        error: { code: 'internal_error', message: 'حدث خطأ داخلي غير متوقع في الخادم.' },
      });
    }
  });
}
