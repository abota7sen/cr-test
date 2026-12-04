/**
 * Extracts an Arabic-safe player name for text-to-speech.
 * Gamer tags in Latin letters or symbols cause most Arabic TTS voices to stumble,
 * so we only speak the name aloud when it contains Arabic letters.
 */
export function extractArabicSpeechName(name) {
  const cleaned = String(name || '')
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!/[\u0600-\u06FF]/.test(cleaned)) return '';
  return cleaned.slice(0, 30);
}

function toCount(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
}

/**
 * Builds a concise Arabic win/loss summary that works both as readable text
 * and as input for the browser Web Speech API (SpeechSynthesisUtterance).
 * Percentages are spelled with "بالمئة" instead of "%" for natural Arabic TTS.
 */
export function buildPlayerSummary(stats, { isDemo = false } = {}) {
  const wins = toCount(stats?.wins);
  const losses = toCount(stats?.losses);
  const draws = toCount(stats?.draws);
  const totalBattles = Math.max(toCount(stats?.totalBattles), wins + losses + draws);
  const winRate = Math.min(100, Math.max(0, Math.round(Number(stats?.winRate) || 0)));

  const arabicName = extractArabicSpeechName(stats?.name);
  const subject = arabicName ? `حساب ${arabicName}` : 'حسابك في كلاش رويال';
  const prefix = isDemo ? 'بيانات تجريبية. ' : '';

  if (totalBattles === 0) {
    return `${prefix}لا توجد معارك مسجلة في ${subject} حتى الآن.`;
  }

  return (
    `${prefix}ملخص ${subject}. ` +
    `عدد مرات الفوز ${wins} مرة ، وعدد مرات الخسارة ${losses} مرة ، ` +
    `والتعادل ${draws} مرة ، من أصل ${totalBattles} معركة. ` +
    `نسبة الفوز ${winRate} بالمئة.`
  );
}
