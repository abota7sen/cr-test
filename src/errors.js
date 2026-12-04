/**
 * Error hierarchy mirroring the exceptions documented in
 * https://clashroyale.readthedocs.io/en/latest/api.html#exceptions
 * Each error carries an HTTP status for our internal server plus a clear
 * Arabic message safe to show in the browser.
 */
export class RequestError extends Error {
  constructor(message, { code = 'request_error', httpStatus = 500, details, retryAfter, cause } = {}) {
    super(message, { cause });
    this.name = this.constructor.name;
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
    this.retryAfter = retryAfter;
  }

  toJSON() {
    const body = { code: this.code, message: this.message };
    if (this.details) body.details = this.details;
    if (this.retryAfter != null) body.retryAfter = this.retryAfter;
    return body;
  }
}

export class InvalidTagError extends RequestError {
  constructor(message = 'وسم اللاعب غير صالح. استخدم 3 أحرف أو أكثر من الأحرف المسموحة: 0289PYLQGRJCUV بعد علامة #.') {
    super(message, { code: 'invalid_tag', httpStatus: 400 });
  }
}

export class MissingTagError extends RequestError {
  constructor() {
    super('يرجى إدخال وسم اللاعب (Player Tag) أو ضبط DEFAULT_PLAYER_TAG على الخادم.', {
      code: 'missing_tag',
      httpStatus: 400,
    });
  }
}

export class MissingTokenError extends RequestError {
  constructor() {
    super('لم يتم ضبط مفتاح CLASH_ROYALE_API_TOKEN على الخادم. أضفه في ملف .env ثم أعد تشغيل الخادم.', {
      code: 'missing_api_token',
      httpStatus: 500,
    });
  }
}

export class BadRequestError extends RequestError {
  constructor(message = 'رفض Clash Royale API الطلب بسبب معاملات غير صالحة.') {
    super(message, { code: 'bad_request', httpStatus: 400 });
  }
}

/** Maps upstream 401/403 (Unauthorized in the docs: invalid token or disallowed IP). */
export class UnauthorizedError extends RequestError {
  constructor(message, { isIpRestricted = false, cause } = {}) {
    super(message, {
      code: isIpRestricted ? 'ip_not_allowed' : 'unauthorized',
      httpStatus: 502,
      cause,
    });
    this.isIpRestricted = isIpRestricted;
  }
}

export class NotFoundError extends RequestError {
  constructor(tag) {
    super(`لم يتم العثور على لاعب بالوسم ${tag}. تأكد من كتابة الوسم بشكل صحيح.`, {
      code: 'player_not_found',
      httpStatus: 404,
    });
  }
}

export class RateLimitError extends RequestError {
  constructor(retryAfter) {
    super('تم تجاوز الحد المسموح لطلبات Clash Royale API مؤقتاً. انتظر قليلاً ثم أعد المحاولة.', {
      code: 'rate_limited',
      httpStatus: 429,
      retryAfter,
    });
  }
}

/** Maps upstream 5xx/503 (ServerError in the docs — maintenance or service issue). */
export class ServerError extends RequestError {
  constructor(status = 503) {
    super(
      status === 503
        ? 'خوادم Clash Royale في وضع الصيانة حالياً. حاول مرة أخرى بعد قليل.'
        : 'واجهت خوادم Clash Royale مشكلة مؤقتة. حاول مرة أخرى بعد قليل.',
      { code: status === 503 ? 'maintenance' : 'upstream_error', httpStatus: 503 },
    );
  }
}

/** Maps NotResponding in the docs (request timed out). */
export class NotRespondingError extends RequestError {
  constructor(timeoutMs) {
    super(`انتهت مهلة الاتصال بـ Clash Royale API بعد ${Math.round(timeoutMs / 1000)} ثوانٍ.`, {
      code: 'timeout',
      httpStatus: 504,
    });
  }
}

/** Maps NetworkError in the docs (DNS / connection failure). */
export class NetworkError extends RequestError {
  constructor(cause) {
    super('تعذر الاتصال بخوادم Clash Royale من هذا الخادم. تحقق من اتصال الإنترنت أو قيود الشبكة على البيئة الحالية.', {
      code: 'network_error',
      httpStatus: 502,
      cause,
    });
  }
}
