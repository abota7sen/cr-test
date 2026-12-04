import test from 'node:test';
import assert from 'node:assert/strict';
import { extractWinLossStats } from '../src/stats.js';

test('extracts wins, losses, draws, and rates from FullPlayer payload', () => {
  const stats = extractWinLossStats({
    tag: '#2PP',
    name: 'Player',
    wins: 700,
    losses: 250,
    battleCount: 1000,
    threeCrownWins: 180,
    trophies: 8000,
    currentDeck: [{ name: 'Hog Rider' }],
  });

  assert.deepEqual(stats, {
    tag: '#2PP',
    name: 'Player',
    wins: 700,
    losses: 250,
    draws: 50,
    threeCrownWins: 180,
    decisiveBattles: 950,
    totalBattles: 1000,
    winRate: 73.68,
    totalWinRate: 70,
  });
  assert.equal('trophies' in stats, false);
  assert.equal('currentDeck' in stats, false);
});

test('handles zero battles without dividing by zero', () => {
  const stats = extractWinLossStats({ tag: '#2PP', name: 'New', wins: 0, losses: 0, battleCount: 0 });
  assert.equal(stats.winRate, 0);
  assert.equal(stats.totalWinRate, 0);
  assert.equal(stats.draws, 0);
  assert.equal(stats.totalBattles, 0);
});

test('guards against inconsistent battleCount < wins + losses', () => {
  const stats = extractWinLossStats({ wins: 10, losses: 5, battleCount: 12, threeCrownWins: 99 });
  assert.equal(stats.totalBattles, 15);
  assert.equal(stats.draws, 0);
  assert.equal(stats.threeCrownWins, 10);
});

test('coerces missing or malformed counters to zero', () => {
  const stats = extractWinLossStats({ wins: '42', losses: null, battleCount: -3, threeCrownWins: NaN });
  assert.equal(stats.wins, 42);
  assert.equal(stats.losses, 0);
  assert.equal(stats.totalBattles, 42);
  assert.equal(stats.winRate, 100);
});

test('throws TypeError when payload is not an object', () => {
  assert.throws(() => extractWinLossStats(null), TypeError);
  assert.throws(() => extractWinLossStats('bad'), TypeError);
});
