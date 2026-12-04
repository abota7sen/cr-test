import fs from 'node:fs';
import path from 'node:path';
import { normalizePlayerTag } from './tag.js';

/**
 * Minimal zero-dependency .env loader.
 * Existing process.env values always take precedence over values in .env.
 */
export function loadEnvFile(filePath = path.resolve(process.cwd(), '.env'), env = process.env) {
  let content;
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;

    const [, key, rawValue] = match;
    let value = rawValue.trim();

    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t').replace(/\\"/g, '"');
      }
    } else {
      // Strip trailing inline comments like `PORT=3000 # server port`
      const commentIndex = value.indexOf(' #');
      if (commentIndex !== -1) value = value.slice(0, commentIndex).trim();
    }

    if (env[key] === undefined) {
      env[key] = value;
    }
  }

  return true;
}

/**
 * Reads the non-secret CIDR whitelist from a Supercell JWT payload (if present)
 * so we can show a helpful diagnostic when Supercell returns 403.
 * Never logs or exposes the token itself.
 */
export function extractAllowedCidrs(token) {
  if (!token) return [];
  const parts = token.split('.');
  if (parts.length !== 3) return [];

  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (!Array.isArray(payload?.limits)) return [];
    const cidrs = payload.limits
      .filter((limit) => limit?.type === 'client' && Array.isArray(limit.cidrs))
      .flatMap((limit) => limit.cidrs)
      .filter((cidr) => typeof cidr === 'string');
    return [...new Set(cidrs)];
  } catch {
    return [];
  }
}

function parseInteger(value, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function createConfig(env = process.env) {
  const token = (env.CLASH_ROYALE_API_TOKEN || '').trim();

  let defaultPlayerTag = null;
  let defaultPlayerTagWarning = null;
  if (env.DEFAULT_PLAYER_TAG && env.DEFAULT_PLAYER_TAG.trim()) {
    try {
      defaultPlayerTag = normalizePlayerTag(env.DEFAULT_PLAYER_TAG);
    } catch (err) {
      defaultPlayerTagWarning = err.message;
    }
  }

  const rawBaseUrl = (env.CLASH_ROYALE_API_BASE_URL || 'https://api.clashroyale.com/v1').trim();
  const apiBaseUrl = rawBaseUrl.replace(/\/+$/, '');

  return {
    token,
    allowedCidrs: extractAllowedCidrs(token),
    defaultPlayerTag,
    defaultPlayerTagWarning,
    host: (env.HOST || '0.0.0.0').trim(),
    port: parseInteger(env.PORT, 3000, { min: 0, max: 65535 }),
    apiBaseUrl,
    apiTimeoutMs: parseInteger(env.API_TIMEOUT_MS, 10_000, { min: 100, max: 60_000 }),
    cacheTtlMs: parseInteger(env.CACHE_TTL_SECONDS, 30, { min: 0, max: 3600 }) * 1000,
    demoMode: String(env.DEMO_MODE || '').trim().toLowerCase() === 'true',
  };
}
