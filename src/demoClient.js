import { normalizePlayerTag } from './tag.js';

/**
 * Explicit opt-in preview client (DEMO_MODE=true only).
 * Produces deterministic sample numbers so the HTML/CSS UI can be previewed in
 * restricted sandboxes without internet access to api.clashroyale.com.
 * Every response is clearly marked with source: "demo" in the UI.
 */
export class DemoApiClient {
  constructor() {
    this.source = 'demo';
  }

  async getPlayer(rawTag) {
    const tag = normalizePlayerTag(rawTag);
    let hash = 0;
    for (const ch of tag) {
      hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    }

    const wins = 1200 + (hash % 3800);
    const losses = 900 + ((hash >>> 8) % 3100);
    const draws = (hash >>> 16) % 80;
    const threeCrownWins = Math.floor(wins * 0.28);

    return {
      player: {
        tag,
        name: 'لاعب تجريبي',
        wins,
        losses,
        battleCount: wins + losses + draws,
        threeCrownWins,
      },
      fetchedAt: new Date().toISOString(),
      cached: false,
    };
  }
}
