import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlayerSummary, extractArabicSpeechName } from '../src/summary.js';
import { extractWinLossStats } from '../src/stats.js';

test('extractArabicSpeechName keeps Arabic names and drops Latin/symbol-only gamer tags', () => {
  assert.equal(extractArabicSpeechName('أبو تحسين ⚔️'), 'أبو تحسين');
  assert.equal(extractArabicSpeechName('SuperCell_99'), '');
  assert.equal(extractArabicSpeechName('👑🔥'), '');
  assert.equal(extractArabicSpeechName(null), '');
  assert.equal(extractArabicSpeechName('حسن Ali'), 'حسن Ali');
});

test('buildPlayerSummary produces TTS-friendly Arabic win/loss summary', () => {
  const stats = extractWinLossStats({
    tag: '#2PP',
    name: 'Super Player',
    wins: 750,
    losses: 250,
    battleCount: 1050,
    threeCrownWins: 200,
  });

  const summary = buildPlayerSummary(stats);
  assert.equal(
    summary,
    'ملخص حسابك في كلاش رويال. عدد مرات الفوز 750 مرة ، وعدد مرات الخسارة 250 مرة ، والتعادل 50 مرة ، من أصل 1050 معركة. نسبة الفوز 75 بالمئة.',
  );
  assert.equal(summary.includes('%'), false);
});

test('buildPlayerSummary includes Arabic player name when available', () => {
  const summary = buildPlayerSummary({ name: 'قناص', wins: 10, losses: 5, draws: 0, totalBattles: 15, winRate: 66.67 });
  assert.match(summary, /ملخص حساب قناص\./);
  assert.match(summary, /نسبة الفوز 67 بالمئة\./);
});

test('buildPlayerSummary handles zero battles and demo mode', () => {
  assert.equal(
    buildPlayerSummary({ name: 'x', wins: 0, losses: 0, totalBattles: 0 }),
    'لا توجد معارك مسجلة في حسابك في كلاش رويال حتى الآن.',
  );

  const demo = buildPlayerSummary({ wins: 3, losses: 1, draws: 0, totalBattles: 4, winRate: 75 }, { isDemo: true });
  assert.match(demo, /^بيانات تجريبية\./);
});
