import { InvalidTagError } from './errors.js';

// Documented in crtag: minimum length 3, valid characters: 0289PYLQGRJCUV
const TAG_BODY_PATTERN = /^[0289PYLQGRJCUV]{3,15}$/;

/**
 * Normalizes a Clash Royale player tag the same way `crtag` does:
 * - trims whitespace and uppercases letters
 * - converts a commonly mistyped letter "O" into digit "0" (O is not a valid tag character)
 * - ensures a leading "#"
 * - validates the allowed alphabet 0289PYLQGRJCUV
 *
 * @param {unknown} rawTag
 * @returns {string} normalized tag including leading "#" (e.g. "#2PP")
 * @throws {InvalidTagError}
 */
export function normalizePlayerTag(rawTag) {
  if (typeof rawTag !== 'string') {
    throw new InvalidTagError();
  }

  const cleaned = rawTag.trim().toUpperCase().replace(/O/g, '0');
  if (!cleaned) {
    throw new InvalidTagError('وسم اللاعب فارغ. أدخل الوسم الظاهر في ملفك الشخصي داخل اللعبة مثل #2PP.');
  }

  // Reject embedded whitespace or multiple # characters early.
  const withoutHash = cleaned.startsWith('#') ? cleaned.slice(1) : cleaned;
  if (!TAG_BODY_PATTERN.test(withoutHash)) {
    throw new InvalidTagError();
  }

  return `#${withoutHash}`;
}

export function isValidPlayerTag(rawTag) {
  try {
    normalizePlayerTag(rawTag);
    return true;
  } catch {
    return false;
  }
}
