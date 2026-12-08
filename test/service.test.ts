import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db.js';
import { REFERRAL_BONUS } from '../src/game/logic.js';
import { DEFAULT_RULES } from '../src/game/logic.js';
import { seedDemo, PREVIEW_USER_ID } from '../src/game/seed.js';
import { GameService, type Identity } from '../src/game/service.js';

function person(id: number, name: string, startParam?: string): Identity {
  return { id, firstName: name, startParam: startParam ?? null };
}

describe('game service', () => {
  it('pays a referral bonus once to both people and ignores self or unknown codes', () => {
    const db = openDatabase(':memory:');
    const game = new GameService(db, DEFAULT_RULES);
    const now = 1_700_000_000_000;
    game.sync(person(1, 'Ada'), 0, now);
    game.sync(person(2, 'Bea', 'ref_1'), 0, now);
    expect(game.getUser(1)?.profile.coins).toBe(REFERRAL_BONUS);
    expect(game.getUser(1)?.profile.referralCount).toBe(1);
    expect(game.getUser(2)?.profile.coins).toBe(REFERRAL_BONUS);
    expect(game.getUser(2)?.profile.referrerId).toBe(1);

    game.sync(person(2, 'Bea', 'ref_1'), 0, now + 5_000);
    expect(game.getUser(2)?.profile.coins).toBe(REFERRAL_BONUS);
    expect(game.getUser(1)?.profile.referralCount).toBe(1);

    game.sync(person(3, 'Cy', 'ref_3'), 0, now);
    expect(game.getUser(3)?.profile.coins).toBe(0);
    game.sync(person(4, 'Dee', 'ref_999'), 0, now);
    expect(game.getUser(4)?.profile.referrerId).toBeNull();
    expect(game.getUser(4)?.profile.coins).toBe(0);
    db.close();
  });

  it('grants an Adsgram reward once and rejects a replay', () => {
    const db = openDatabase(':memory:');
    const game = new GameService(db, DEFAULT_RULES);
    const now = 1_700_000_000_000;
    const user = person(8, 'Ada');
    const started = game.startAd(user, 'coins', now);
    expect(started.ok).toBe(true);
    const first = game.confirmAd(8, now + 1000);
    const second = game.confirmAd(8, now + 1000);
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.coinsGained).toBe(DEFAULT_RULES.bonusCoinsBase + 200);
    expect(second.ok).toBe(false);
    expect(game.getUser(8)?.profile.adsToday).toBe(1);
    expect(game.confirmAd(8, now + 2000).ok).toBe(false);

    const expired = game.startAd(user, 'energy', now + 3000);
    expect(expired.ok).toBe(true);
    expect(game.confirmAd(8, now + 3000 + 11 * 60 * 1000).ok).toBe(false);
    db.close();
  });

  it('seeds the browser preview without breaking rank order', () => {
    const db = openDatabase(':memory:');
    seedDemo(db, 1_700_000_000_000);
    const game = new GameService(db, DEFAULT_RULES);
    const alex = game.getUser(PREVIEW_USER_ID);
    expect(alex?.firstName).toBe('Alex');
    expect(alex?.profile.coins).toBe(128_450);
    const board = game.leaderboard(PREVIEW_USER_ID, 50);
    expect(board.rank).toBe(4);
    expect(board.rows[0]?.first_name).toBe('Vela');
    expect(board.rows).toHaveLength(15);
    db.close();
  });
});
