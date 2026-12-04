import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createConfig, extractAllowedCidrs, loadEnvFile } from '../src/config.js';

function makeFakeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.signature`;
}

test('loadEnvFile parses values, strips comments, and preserves existing env vars', () => {
  const tmpFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cr-env-')), '.env');
  fs.writeFileSync(
    tmpFile,
    [
      '# comment',
      'PORT=4000 # inline comment',
      'HOST="127.0.0.1"',
      "EMPTY=''",
      'CLASH_ROYALE_API_TOKEN=abc.def.ghi',
      'INVALID LINE',
    ].join('\n'),
  );

  const env = { PORT: '9000' };
  const loaded = loadEnvFile(tmpFile, env);
  assert.equal(loaded, true);
  assert.equal(env.PORT, '9000'); // existing env wins
  assert.equal(env.HOST, '127.0.0.1');
  assert.equal(env.EMPTY, '');
  assert.equal(env.CLASH_ROYALE_API_TOKEN, 'abc.def.ghi');
  fs.rmSync(path.dirname(tmpFile), { recursive: true, force: true });
});

test('loadEnvFile returns false when file does not exist', () => {
  assert.equal(loadEnvFile('/nonexistent/path/.env', {}), false);
});

test('extractAllowedCidrs reads client CIDR limits without exposing token', () => {
  const token = makeFakeJwt({
    limits: [
      { tier: 'developer/silver', type: 'throttling' },
      { cidrs: ['5.175.156.13', '5.175.156.13'], type: 'client' },
    ],
  });
  assert.deepEqual(extractAllowedCidrs(token), ['5.175.156.13']);
  assert.deepEqual(extractAllowedCidrs('not-a-jwt'), []);
  assert.deepEqual(extractAllowedCidrs(''), []);
});

test('createConfig applies documented defaults and normalizes default tag', () => {
  const config = createConfig({ DEFAULT_PLAYER_TAG: 'o2pp' });
  assert.equal(config.apiBaseUrl, 'https://api.clashroyale.com/v1');
  assert.equal(config.apiTimeoutMs, 10_000);
  assert.equal(config.cacheTtlMs, 30_000);
  assert.equal(config.host, '0.0.0.0');
  assert.equal(config.port, 3000);
  assert.equal(config.defaultPlayerTag, '#02PP');
  assert.equal(config.demoMode, false);
});

test('createConfig reports invalid default tag without crashing', () => {
  const config = createConfig({ DEFAULT_PLAYER_TAG: '#INVALID' });
  assert.equal(config.defaultPlayerTag, null);
  assert.ok(config.defaultPlayerTagWarning);
});
