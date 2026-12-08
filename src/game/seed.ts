import type { DatabaseSync } from 'node:sqlite';
import { shiftUtcDay, utcDay } from './logic.js';

export const PREVIEW_USER_ID = 10001;

interface DemoPlayer {
  id: number;
  name: string;
  username: string;
  coins: number;
  earned: number;
  energy: number;
  tap: number;
  energyLevel: number;
  regen: number;
  passive: number;
  streak: number;
  refs: number;
  refEarned: number;
  ads: number;
}

const PLAYERS: DemoPlayer[] = [
  { id: 900001, name: 'Vela', username: 'vela', coins: 5_200_000, earned: 5_200_000, energy: 1000, tap: 12, energyLevel: 4, regen: 3, passive: 8, streak: 7, refs: 18, refEarned: 90_000, ads: 6 },
  { id: 900002, name: 'Orion', username: 'orion', coins: 2_400_000, earned: 2_400_000, energy: 800, tap: 9, energyLevel: 3, regen: 2, passive: 6, streak: 3, refs: 9, refEarned: 45_000, ads: 2 },
  { id: 900003, name: 'Nia', username: 'nia', coins: 1_100_000, earned: 1_100_000, energy: 640, tap: 8, energyLevel: 2, regen: 2, passive: 5, streak: 4, refs: 4, refEarned: 20_000, ads: 1 },
  { id: PREVIEW_USER_ID, name: 'Alex', username: 'alex', coins: 128_450, earned: 860_000, energy: 860, tap: 6, energyLevel: 3, regen: 2, passive: 11, streak: 5, refs: 6, refEarned: 30_000, ads: 4 },
  { id: 900004, name: 'Juniper', username: 'juniper', coins: 640_000, earned: 640_000, energy: 500, tap: 5, energyLevel: 1, regen: 1, passive: 3, streak: 2, refs: 2, refEarned: 10_000, ads: 0 },
  { id: 900005, name: 'Moss', username: 'moss', coins: 410_000, earned: 410_000, energy: 420, tap: 4, energyLevel: 1, regen: 1, passive: 2, streak: 1, refs: 1, refEarned: 5_000, ads: 0 },
  { id: 900006, name: 'Pico', username: 'pico', coins: 220_000, earned: 220_000, energy: 300, tap: 3, energyLevel: 0, regen: 1, passive: 1, streak: 6, refs: 0, refEarned: 0, ads: 3 },
  { id: 900007, name: 'Sable', username: 'sable', coins: 95_000, earned: 95_000, energy: 200, tap: 2, energyLevel: 0, regen: 0, passive: 1, streak: 1, refs: 0, refEarned: 0, ads: 0 },
  { id: 900008, name: 'Quinn', username: 'quinn', coins: 40_000, earned: 40_000, energy: 900, tap: 2, energyLevel: 0, regen: 0, passive: 0, streak: 2, refs: 1, refEarned: 5_000, ads: 0 },
  { id: 900009, name: 'Haru', username: 'haru', coins: 18_000, earned: 18_000, energy: 1000, tap: 1, energyLevel: 0, regen: 0, passive: 0, streak: 0, refs: 0, refEarned: 0, ads: 0 },
  { id: 900010, name: 'Lumen', username: 'lumen', coins: 9_000, earned: 9_000, energy: 700, tap: 1, energyLevel: 0, regen: 0, passive: 0, streak: 3, refs: 0, refEarned: 0, ads: 1 },
  { id: 900011, name: 'Bramble', username: 'bramble', coins: 4_200, earned: 4_200, energy: 1000, tap: 0, energyLevel: 0, regen: 0, passive: 0, streak: 0, refs: 0, refEarned: 0, ads: 0 },
  { id: 900012, name: 'Indigo', username: 'indigo', coins: 1_500, earned: 1_500, energy: 800, tap: 0, energyLevel: 0, regen: 0, passive: 0, streak: 1, refs: 0, refEarned: 0, ads: 0 },
  { id: 900013, name: 'Cinder', username: 'cinder', coins: 600, earned: 600, energy: 400, tap: 0, energyLevel: 0, regen: 0, passive: 0, streak: 0, refs: 0, refEarned: 0, ads: 0 },
  { id: 900014, name: 'Pebble', username: 'pebble', coins: 120, earned: 120, energy: 1000, tap: 0, energyLevel: 0, regen: 0, passive: 0, streak: 0, refs: 0, refEarned: 0, ads: 0 },
];

/** Local preview data only. Re-applied on startup when SEED_DEMO=1. */
export function seedDemo(db: DatabaseSync, now = Date.now()): void {
  const today = utcDay(now);
  const yesterday = shiftUtcDay(today, -1);
  const stmt = db.prepare(`
    INSERT INTO users (
      id, username, first_name, last_name, coins, coin_remainder, total_earned, energy,
      tap_level, energy_level, regen_level, passive_level, last_tick_ms, tap_tokens,
      referrer_id, referral_count, referral_earned, streak, last_claim_day,
      boost_until_ms, ads_today, ads_day, created_at
    ) VALUES (?, ?, ?, NULL, ?, 0, ?, ?, ?, ?, ?, ?, ?, 60, NULL, ?, ?, ?, ?, 0, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      username = excluded.username,
      first_name = excluded.first_name,
      coins = excluded.coins,
      coin_remainder = 0,
      total_earned = excluded.total_earned,
      energy = excluded.energy,
      tap_level = excluded.tap_level,
      energy_level = excluded.energy_level,
      regen_level = excluded.regen_level,
      passive_level = excluded.passive_level,
      last_tick_ms = excluded.last_tick_ms,
      tap_tokens = excluded.tap_tokens,
      referral_count = excluded.referral_count,
      referral_earned = excluded.referral_earned,
      streak = excluded.streak,
      last_claim_day = excluded.last_claim_day,
      boost_until_ms = 0,
      ads_today = excluded.ads_today,
      ads_day = excluded.ads_day
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const player of PLAYERS) {
      const claimDay = player.streak > 0 ? yesterday : null;
      stmt.run(
        player.id,
        player.username,
        player.name,
        player.coins,
        player.earned,
        player.energy,
        player.tap,
        player.energyLevel,
        player.regen,
        player.passive,
        now,
        player.refs,
        player.refEarned,
        player.streak,
        claimDay,
        player.ads,
        today,
        now - 86_400_000 * 12,
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw error;
  }
}
