import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { createConfig } from '../src/config.js';

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

function close(server) {
  return new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}

/** Sends a raw HTTP request so encoded path-traversal attempts are not normalized by fetch(). */
function rawRequest(baseUrl, rawPath, method = 'GET') {
  const { hostname, port } = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname, port, path: rawPath, method }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

const SAMPLE_PLAYER = {
  tag: '#2PP',
  name: 'Super Player',
  wins: 750,
  losses: 250,
  battleCount: 1050,
  threeCrownWins: 200,
  trophies: 9000,
  expLevel: 14,
  currentDeck: [{ id: 26000000, name: 'Knight' }],
};

test('end-to-end server + mocked official API', async (t) => {
  const upstreamHits = new Map();
  const seenRequests = [];

  const upstream = http.createServer((req, res) => {
    const url = req.url;
    upstreamHits.set(url, (upstreamHits.get(url) || 0) + 1);
    seenRequests.push({ url, auth: req.headers.authorization });

    const send = (status, body, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };

    switch (url) {
      case '/v1/players/%232PP':
        setTimeout(() => send(200, SAMPLE_PLAYER), 20);
        return;
      case '/v1/players/%23CCCC':
        return send(403, { reason: 'accessDenied', message: 'Invalid authorization' });
      case '/v1/players/%23UUUU':
        return send(401, { reason: 'unauthorized', message: 'Invalid key' });
      case '/v1/players/%23JJJJ':
        return send(429, { reason: 'rateLimit' }, { 'Retry-After': '12' });
      case '/v1/players/%23VVVV':
        return send(503, { reason: 'inMaintenance' });
      case '/v1/players/%23QQQQ':
        return send(400, { reason: 'badRequest' });
      case '/v1/players/%23YYYY':
        setTimeout(() => send(200, SAMPLE_PLAYER), 400);
        return;
      default:
        return send(404, { reason: 'notFound' });
    }
  });

  const upstreamBase = await listen(upstream);

  const config = createConfig({
    CLASH_ROYALE_API_TOKEN: 'test-secret-token',
    CLASH_ROYALE_API_BASE_URL: `${upstreamBase}/v1`,
    API_TIMEOUT_MS: '150',
    CACHE_TTL_SECONDS: '60',
    DEFAULT_PLAYER_TAG: '#2PP',
  });
  // Attach known CIDRs as decoded from a real Supercell JWT.
  config.allowedCidrs = ['5.175.156.13'];

  const app = createApp(config);
  const base = await listen(app);

  t.after(async () => {
    await close(app);
    await close(upstream);
  });

  await t.test('serves health endpoint without leaking token', async () => {
    const res = await fetch(`${base}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.tokenConfigured, true);
    assert.equal(body.defaultPlayerTag, '#2PP');
    assert.deepEqual(body.allowedCidrs, ['5.175.156.13']);
    assert.equal(JSON.stringify(body).includes('test-secret-token'), false);
  });

  await t.test('fetches only win/loss stats, URL-encodes #, and caches responses', async () => {
    const first = await fetch(`${base}/api/player-stats?tag=${encodeURIComponent('2pp')}`);
    assert.equal(first.status, 200);
    const data = await first.json();

    assert.equal(data.tag, '#2PP');
    assert.equal(data.name, 'Super Player');
    assert.equal(data.wins, 750);
    assert.equal(data.losses, 250);
    assert.equal(data.draws, 50);
    assert.equal(data.totalBattles, 1050);
    assert.equal(data.winRate, 75);
    assert.equal(data.cached, false);
    assert.equal(data.source, 'official-api');
    assert.match(data.summary, /عدد مرات الفوز 750 مرة/);
    assert.match(data.summary, /وعدد مرات الخسارة 250 مرة/);
    assert.match(data.summary, /نسبة الفوز 75 بالمئة/);
    assert.equal('trophies' in data, false);
    assert.equal('currentDeck' in data, false);
    assert.equal('expLevel' in data, false);

    assert.equal(seenRequests[0].url, '/v1/players/%232PP');
    assert.equal(seenRequests[0].auth, 'Bearer test-secret-token');

    const second = await fetch(`${base}/api/player-stats?tag=${encodeURIComponent('#2PP')}`);
    const cachedData = await second.json();
    assert.equal(cachedData.cached, true);
    assert.equal(upstreamHits.get('/v1/players/%232PP'), 1);

    const refreshed = await fetch(`${base}/api/player-stats?tag=${encodeURIComponent('#2PP')}&refresh=1`);
    const refreshedData = await refreshed.json();
    assert.equal(refreshedData.cached, false);
    assert.equal(upstreamHits.get('/v1/players/%232PP'), 2);
  });

  await t.test('deduplicates concurrent requests (single-flight) when cache is disabled', async () => {
    const noCacheApp = createApp({ ...config, cacheTtlMs: 0 });
    const noCacheBase = await listen(noCacheApp);
    try {
      const before = upstreamHits.get('/v1/players/%232PP') || 0;
      const responses = await Promise.all(
        Array.from({ length: 6 }, () => fetch(`${noCacheBase}/api/player-stats?tag=%232PP`)),
      );
      for (const res of responses) assert.equal(res.status, 200);
      assert.equal(upstreamHits.get('/v1/players/%232PP') - before, 1);
    } finally {
      await close(noCacheApp);
    }
  });

  await t.test('supports default tag and /api/players/:tag/stats route', async () => {
    const byDefault = await fetch(`${base}/api/player-stats`);
    assert.equal(byDefault.status, 200);

    const byPath = await fetch(`${base}/api/players/%232PP/stats`);
    assert.equal(byPath.status, 200);
    assert.equal((await byPath.json()).tag, '#2PP');
  });

  await t.test('maps upstream errors matching documented exceptions', async () => {
    const cases = [
      { tag: '#1PP', status: 400, code: 'invalid_tag' },
      { tag: '#RRRR', status: 404, code: 'player_not_found' },
      { tag: '#QQQQ', status: 400, code: 'bad_request' },
      { tag: '#UUUU', status: 502, code: 'unauthorized' },
      { tag: '#CCCC', status: 502, code: 'ip_not_allowed' },
      { tag: '#JJJJ', status: 429, code: 'rate_limited' },
      { tag: '#VVVV', status: 503, code: 'maintenance' },
      { tag: '#YYYY', status: 504, code: 'timeout' },
    ];

    for (const item of cases) {
      const res = await fetch(`${base}/api/player-stats?tag=${encodeURIComponent(item.tag)}`);
      assert.equal(res.status, item.status, `status for ${item.tag}`);
      const body = await res.json();
      assert.equal(body.error.code, item.code, `code for ${item.tag}`);
      if (item.code === 'ip_not_allowed') {
        assert.match(body.error.message, /5\.175\.156\.13/);
      }
      if (item.code === 'rate_limited') {
        assert.equal(res.headers.get('retry-after'), '12');
      }
    }
  });

  await t.test('serves static HTML/CSS/JS and blocks traversal, dotfiles & bad methods', async () => {
    const html = await fetch(`${base}/`);
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type'), /text\/html/);
    const htmlText = await html.text();
    assert.match(htmlText, /إحصائيات كلاش رويال/);
    assert.match(htmlText, /id="live-summary-btn"/);
    assert.match(htmlText, /popover="manual"/);
    assert.match(htmlText, /aria-modal="false"/);

    const css = await fetch(`${base}/styles.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /text\/css/);
    const cssText = await css.text();
    assert.match(cssText, /\.live-summary-popover::backdrop\s*\{\s*background:\s*transparent/);

    const js = await fetch(`${base}/app.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /javascript/);

    const summaryJs = await fetch(`${base}/live-summary.js`);
    assert.equal(summaryJs.status, 200);
    assert.match(summaryJs.headers.get('content-type'), /javascript/);
    assert.match(await summaryJs.text(), /documentPictureInPicture/);

    const head = await rawRequest(base, '/', 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.body, '');

    for (const maliciousPath of ['/.env', '/../../.env', '/..%2f..%2f.env', '/.git/config', '/%2e%2e/server.js']) {
      const res = await rawRequest(base, maliciousPath);
      assert.ok(res.status === 403 || res.status === 404 || res.status === 400, `${maliciousPath} -> ${res.status}`);
      assert.ok(!res.body.includes('CLASH_ROYALE_API_TOKEN'));
    }

    const post = await fetch(`${base}/api/player-stats`, { method: 'POST' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET, HEAD');
  });
});

test('returns 400 when no tag is supplied and no default exists', async (t) => {
  const app = createApp(createConfig({ CLASH_ROYALE_API_TOKEN: 'x' }));
  const base = await listen(app);
  t.after(() => close(app));

  const res = await fetch(`${base}/api/player-stats`);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, 'missing_tag');
});

test('returns 500 when token is not configured', async (t) => {
  const app = createApp(createConfig({}));
  const base = await listen(app);
  t.after(() => close(app));

  const res = await fetch(`${base}/api/player-stats?tag=%232PP`);
  assert.equal(res.status, 500);
  assert.equal((await res.json()).error.code, 'missing_api_token');
});

test('maps unreachable upstream to NetworkError (502)', async (t) => {
  const app = createApp(
    createConfig({
      CLASH_ROYALE_API_TOKEN: 'x',
      CLASH_ROYALE_API_BASE_URL: 'http://127.0.0.1:1/v1',
    }),
  );
  const base = await listen(app);
  t.after(() => close(app));

  const res = await fetch(`${base}/api/player-stats?tag=%232PP`);
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error.code, 'network_error');
});

test('DEMO_MODE=true returns deterministic sample stats marked as demo', async (t) => {
  const app = createApp(createConfig({ DEMO_MODE: 'true' }));
  const base = await listen(app);
  t.after(() => close(app));

  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.demoMode, true);

  const res = await fetch(`${base}/api/player-stats?tag=%232PP`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.source, 'demo');
  assert.match(data.summary, /^بيانات تجريبية\./);
  assert.equal(data.tag, '#2PP');
  assert.equal(data.totalBattles, data.wins + data.losses + data.draws);
});
