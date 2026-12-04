import { normalizePlayerTag } from './tag.js';
import {
  BadRequestError,
  MissingTokenError,
  NetworkError,
  NotFoundError,
  NotRespondingError,
  RateLimitError,
  RequestError,
  ServerError,
  UnauthorizedError,
} from './errors.js';

const DEFAULT_BASE_URL = 'https://api.clashroyale.com/v1';
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 500;

function parseRetryAfter(headerValue) {
  if (!headerValue) return undefined;
  const seconds = Number.parseInt(headerValue, 10);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

/**
 * JavaScript counterpart of `clashroyale.official_api.Client` documented at
 * https://clashroyale.readthedocs.io/en/latest/api.html#officialapi
 *
 * Implements `get_player` (GET {baseUrl}/players/{tag}) with:
 * - Bearer token authentication
 * - crtag normalization & URL-encoding (# -> %23)
 * - timeout handling (default 10s)
 * - status-to-exception mapping matching `_raise_for_status`
 * - lightweight in-memory TTL cache + single-flight request deduplication
 */
export class OfficialApiClient {
  constructor({
    token,
    baseUrl = DEFAULT_BASE_URL,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    cacheTtlMs = DEFAULT_CACHE_TTL_MS,
    allowedCidrs = [],
    fetchImpl = globalThis.fetch,
  } = {}) {
    this.token = token || '';
    this.baseUrl = String(baseUrl).replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
    this.cacheTtlMs = cacheTtlMs;
    this.allowedCidrs = allowedCidrs;
    this.fetchImpl = fetchImpl;
    this.source = 'official-api';

    /** @type {Map<string, { data: object, fetchedAt: string, expiresAt: number }>} */
    this.cache = new Map();
    /** @type {Map<string, Promise<{ player: object, fetchedAt: string, cached: boolean }>>} */
    this.inFlight = new Map();
  }

  /**
   * Equivalent to `client.get_player(tag)`.
   * @returns {Promise<{ player: object, fetchedAt: string, cached: boolean }>}
   */
  async getPlayer(rawTag, { refresh = false } = {}) {
    const tag = normalizePlayerTag(rawTag);
    if (!this.token) {
      throw new MissingTokenError();
    }

    if (!refresh) {
      const cached = this._readCache(tag);
      if (cached) {
        return { player: cached.data, fetchedAt: cached.fetchedAt, cached: true };
      }
    }

    // Deduplicate concurrent requests for the same player tag (protects silver-tier rate limits).
    if (this.inFlight.has(tag)) {
      return this.inFlight.get(tag);
    }

    const request = (async () => {
      const player = await this._requestPlayer(tag);
      const fetchedAt = new Date().toISOString();
      this._writeCache(tag, player, fetchedAt);
      return { player, fetchedAt, cached: false };
    })();

    this.inFlight.set(tag, request);
    try {
      return await request;
    } finally {
      if (this.inFlight.get(tag) === request) {
        this.inFlight.delete(tag);
      }
    }
  }

  _readCache(tag) {
    if (this.cacheTtlMs <= 0) return null;
    const entry = this.cache.get(tag);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.cache.delete(tag);
      return null;
    }
    return entry;
  }

  _writeCache(tag, data, fetchedAt) {
    if (this.cacheTtlMs <= 0) return;
    // Refresh insertion order so the Map acts as a simple LRU.
    this.cache.delete(tag);
    this.cache.set(tag, { data, fetchedAt, expiresAt: Date.now() + this.cacheTtlMs });
    while (this.cache.size > MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      this.cache.delete(oldestKey);
    }
  }

  async _requestPlayer(tag) {
    // encodeURIComponent turns "#2PP" into "%232PP"; without it "#" becomes a URL fragment.
    const url = `${this.baseUrl}/players/${encodeURIComponent(tag)}`;
    let response;

    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${this.token}`,
          'User-Agent': 'cr-win-loss-server/1.0',
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        throw new NotRespondingError(this.timeoutMs);
      }
      throw new NetworkError(err);
    }

    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }

    if (response.status >= 200 && response.status < 300) {
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new ServerError(response.status);
      }
      return data;
    }

    this._raiseForStatus(response, data, tag);
  }

  /** Mirrors `Client._raise_for_status` from the reference documentation. */
  _raiseForStatus(response, data, tag) {
    const code = response.status;
    const upstreamMessage = typeof data?.message === 'string' ? data.message : '';

    if (code === 400) {
      throw new BadRequestError();
    }

    if (code === 401 || code === 403) {
      const mentionsIp = /ip|cidr/i.test(upstreamMessage);
      const isIpRestricted = code === 403 && (this.allowedCidrs.length > 0 || mentionsIp || !upstreamMessage);

      if (isIpRestricted) {
        const cidrList = this.allowedCidrs.length > 0 ? this.allowedCidrs.join(', ') : 'عنوان IP محدد مسبقاً';
        throw new UnauthorizedError(
          `رفض Clash Royale API الطلب (403) لأن عنوان IP الخاص بهذا الخادم غير مسموح به. المفتاح الحالي مقيّد بالعناوين: ${cidrList}. شغّل الخادم من ذلك العنوان، أو أنشئ مفتاحاً جديداً من developer.clashroyale.com يتضمن عنوان IP خادمك الحالي.`,
          { isIpRestricted: true },
        );
      }

      throw new UnauthorizedError(
        'مفتاح Clash Royale API غير صالح أو منتهي أو تم إلغاؤه. أنشئ مفتاحاً جديداً من developer.clashroyale.com وحدّث ملف .env.',
        { isIpRestricted: false },
      );
    }

    if (code === 404) {
      throw new NotFoundError(tag);
    }

    if (code === 429) {
      throw new RateLimitError(parseRetryAfter(response.headers.get('retry-after')));
    }

    if (code >= 500) {
      throw new ServerError(code);
    }

    throw new RequestError('حدث خطأ غير متوقع أثناء الاتصال بـ Clash Royale API.', {
      code: 'unexpected_error',
      httpStatus: 502,
    });
  }
}
