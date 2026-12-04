function toNonNegativeInt(value) {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.floor(num);
}

function roundPercentage(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Extracts ONLY win/loss related statistics from a FullPlayer payload
 * returned by GET /v1/players/{tag} (`get_player` in the docs).
 *
 * Fields intentionally excluded: trophies, arena, cards, chests, clan, donations, etc.
 */
export function extractWinLossStats(player) {
  if (!player || typeof player !== 'object') {
    throw new TypeError('Player payload must be an object');
  }

  const wins = toNonNegativeInt(player.wins);
  const losses = toNonNegativeInt(player.losses);
  const threeCrownWins = Math.min(wins, toNonNegativeInt(player.threeCrownWins));
  const decisiveBattles = wins + losses;

  // In Clash Royale, battleCount includes wins, losses, and draws/other non-decisive games.
  // Guard against rare API inconsistencies where battleCount < wins + losses.
  const totalBattles = Math.max(toNonNegativeInt(player.battleCount), decisiveBattles);
  const draws = totalBattles - decisiveBattles;

  return {
    tag: typeof player.tag === 'string' ? player.tag : '',
    name: typeof player.name === 'string' ? player.name : '',
    wins,
    losses,
    draws,
    threeCrownWins,
    decisiveBattles,
    totalBattles,
    /** Win rate excluding draws: wins / (wins + losses) */
    winRate: decisiveBattles > 0 ? roundPercentage((wins / decisiveBattles) * 100) : 0,
    /** Win rate across all recorded battles: wins / battleCount */
    totalWinRate: totalBattles > 0 ? roundPercentage((wins / totalBattles) * 100) : 0,
  };
}
