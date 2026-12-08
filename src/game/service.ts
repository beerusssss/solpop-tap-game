import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  AD_CLAIM_TTL_MS,
  REFERRAL_BONUS,
  addCoins,
  applyTime,
  applyTaps,
  applyUpgrade,
  claimDaily,
  freshProfile,
  grantReward,
  isRewardType,
  isUpgradeId,
  type Profile,
  type RewardType,
  type Rules,
  type TickResult,
  type UpgradeId,
} from './logic.js';

export interface Identity {
  id: number;
  firstName: string;
  lastName?: string | null;
  username?: string | null;
  startParam?: string | null;
}

export interface UserRecord {
  id: number;
  username: string | null;
  firstName: string;
  lastName: string | null;
  createdAt: number;
  profile: Profile;
}

interface UserRow {
  id: number;
  username: string | null;
  first_name: string;
  last_name: string | null;
  coins: number;
  coin_remainder: number;
  total_earned: number;
  energy: number;
  tap_level: number;
  energy_level: number;
  regen_level: number;
  passive_level: number;
  last_tick_ms: number;
  tap_tokens: number;
  referrer_id: number | null;
  referral_count: number;
  referral_earned: number;
  streak: number;
  last_claim_day: string | null;
  boost_until_ms: number;
  ads_today: number;
  ads_day: string | null;
  created_at: number;
}

export interface SyncResult {
  user: UserRecord;
  created: boolean;
  tick: TickResult;
  acceptedTaps: number;
}

export type AdStartResult =
  | { ok: true; claimId: string; expiresAt: number }
  | { ok: false; reason: 'cap' | 'type' };

export type AdGrantResult =
  | { ok: true; type: RewardType; coinsGained: number; user: UserRecord }
  | { ok: false; reason: 'no_pending' | 'cap' | 'type' | 'mismatch' };

const SELECT_USER = `
  SELECT id, username, first_name, last_name, coins, coin_remainder, total_earned, energy,
         tap_level, energy_level, regen_level, passive_level, last_tick_ms, tap_tokens,
         referrer_id, referral_count, referral_earned, streak, last_claim_day,
         boost_until_ms, ads_today, ads_day, created_at
  FROM users WHERE id = ?
`;

function rowToUser(row: UserRow): UserRecord {
  return {
    id: row.id,
    username: row.username,
    firstName: row.first_name,
    lastName: row.last_name,
    createdAt: row.created_at,
    profile: {
      coins: row.coins,
      coinRemainder: row.coin_remainder,
      totalEarned: row.total_earned,
      energy: row.energy,
      tapLevel: row.tap_level,
      energyLevel: row.energy_level,
      regenLevel: row.regen_level,
      passiveLevel: row.passive_level,
      lastTickMs: row.last_tick_ms,
      tapTokens: row.tap_tokens,
      referrerId: row.referrer_id,
      referralCount: row.referral_count,
      referralEarned: row.referral_earned,
      streak: row.streak,
      lastClaimDay: row.last_claim_day,
      boostUntilMs: row.boost_until_ms,
      adsToday: row.ads_today,
      adsDay: row.ads_day,
    },
  };
}

export class GameService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly rules: Rules,
  ) {}

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      this.db.exec('COMMIT');
      return value;
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        /* already closed */
      }
      throw error;
    }
  }

  getUser(id: number): UserRecord | null {
    const row = this.db.prepare(SELECT_USER).get(id) as UserRow | undefined;
    return row ? rowToUser(row) : null;
  }

  private save(user: UserRecord): void {
    const p = user.profile;
    p.coins = Math.max(0, Math.floor(p.coins));
    p.totalEarned = Math.max(0, Math.floor(p.totalEarned));
    this.db
      .prepare(
        `UPDATE users SET
          username = ?, first_name = ?, last_name = ?, coins = ?, coin_remainder = ?, total_earned = ?,
          energy = ?, tap_level = ?, energy_level = ?, regen_level = ?, passive_level = ?,
          last_tick_ms = ?, tap_tokens = ?, referrer_id = ?, referral_count = ?, referral_earned = ?,
          streak = ?, last_claim_day = ?, boost_until_ms = ?, ads_today = ?, ads_day = ?
        WHERE id = ?`,
      )
      .run(
        user.username,
        user.firstName,
        user.lastName,
        p.coins,
        p.coinRemainder,
        p.totalEarned,
        p.energy,
        p.tapLevel,
        p.energyLevel,
        p.regenLevel,
        p.passiveLevel,
        p.lastTickMs,
        p.tapTokens,
        p.referrerId,
        p.referralCount,
        p.referralEarned,
        p.streak,
        p.lastClaimDay,
        p.boostUntilMs,
        p.adsToday,
        p.adsDay,
        user.id,
      );
  }

  private insert(identity: Identity, now: number): void {
    const p = freshProfile(now, this.rules);
    this.db
      .prepare(
        `INSERT INTO users (
          id, username, first_name, last_name, coins, coin_remainder, total_earned, energy,
          tap_level, energy_level, regen_level, passive_level, last_tick_ms, tap_tokens,
          referrer_id, referral_count, referral_earned, streak, last_claim_day,
          boost_until_ms, ads_today, ads_day, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        identity.id,
        identity.username ?? null,
        identity.firstName,
        identity.lastName ?? null,
        p.coins,
        p.coinRemainder,
        p.totalEarned,
        p.energy,
        p.tapLevel,
        p.energyLevel,
        p.regenLevel,
        p.passiveLevel,
        p.lastTickMs,
        p.tapTokens,
        p.referrerId,
        p.referralCount,
        p.referralEarned,
        p.streak,
        p.lastClaimDay,
        p.boostUntilMs,
        p.adsToday,
        p.adsDay,
        now,
      );
  }

  private applyReferral(inviteeId: number, startParam: string | null): void {
    if (!startParam || !startParam.startsWith('ref_')) return;
    const referrerId = Number(startParam.slice(4));
    if (!Number.isSafeInteger(referrerId) || referrerId <= 0 || referrerId === inviteeId) return;
    const referrer = this.getUser(referrerId);
    const invitee = this.getUser(inviteeId);
    if (!referrer || !invitee) return;
    if (invitee.profile.referrerId != null) return;
    invitee.profile.referrerId = referrerId;
    addCoins(invitee.profile, REFERRAL_BONUS);
    addCoins(referrer.profile, REFERRAL_BONUS);
    referrer.profile.referralCount += 1;
    referrer.profile.referralEarned += REFERRAL_BONUS;
    this.save(invitee);
    this.save(referrer);
  }

  sync(identity: Identity, taps: number, now = Date.now()): SyncResult {
    return this.transaction(() => {
      let created = false;
      let user = this.getUser(identity.id);
      if (!user) {
        this.insert(identity, now);
        created = true;
        this.applyReferral(identity.id, identity.startParam ?? null);
        user = this.getUser(identity.id);
        if (!user) throw new Error('user missing after insert');
      }
      user.firstName = identity.firstName || user.firstName;
      user.lastName = identity.lastName ?? user.lastName;
      if (identity.username) user.username = identity.username;
      const tick = applyTime(user.profile, now, this.rules);
      const acceptedTaps = applyTaps(user.profile, taps);
      this.save(user);
      return { user, created, tick, acceptedTaps };
    });
  }

  upgrade(identity: Identity, id: UpgradeId, now = Date.now()) {
    return this.transaction(() => {
      const synced = this.syncInside(identity, now);
      const result = applyUpgrade(synced.user.profile, id);
      this.save(synced.user);
      return { ...synced, result };
    });
  }

  daily(identity: Identity, now = Date.now()) {
    return this.transaction(() => {
      const synced = this.syncInside(identity, now);
      const result = claimDaily(synced.user.profile, now);
      this.save(synced.user);
      return { ...synced, result };
    });
  }

  /** Caller must already be inside a transaction. */
  private syncInside(identity: Identity, now: number): SyncResult {
    let created = false;
    let user = this.getUser(identity.id);
    if (!user) {
      this.insert(identity, now);
      created = true;
      this.applyReferral(identity.id, identity.startParam ?? null);
      user = this.getUser(identity.id);
      if (!user) throw new Error('user missing after insert');
    }
    user.firstName = identity.firstName || user.firstName;
    if (identity.username) user.username = identity.username;
    const tick = applyTime(user.profile, now, this.rules);
    this.save(user);
    return { user, created, tick, acceptedTaps: 0 };
  }

  leaderboard(userId: number, limit = 50) {
    const rows = this.db
      .prepare(
        `SELECT id, username, first_name, total_earned
         FROM users
         ORDER BY total_earned DESC, id ASC
         LIMIT ?`,
      )
      .all(limit) as { id: number; username: string | null; first_name: string; total_earned: number }[];
    const me = this.getUser(userId);
    let rank: number | null = null;
    if (me) {
      const row = this.db
        .prepare(
          `SELECT 1 + COUNT(*) AS rank FROM users
           WHERE total_earned > ? OR (total_earned = ? AND id < ?)`,
        )
        .get(me.profile.totalEarned, me.profile.totalEarned, me.id) as { rank: number };
      rank = row.rank;
    }
    return { rows, me, rank };
  }

  startAd(identity: Identity, type: RewardType, now = Date.now()): AdStartResult & { user?: UserRecord } {
    if (!isRewardType(type)) return { ok: false, reason: 'type' };
    return this.transaction(() => {
      const synced = this.syncInside(identity, now);
      const check = grantReward({ ...synced.user.profile }, type, now, this.rules);
      if (!check.ok) return { ok: false, reason: check.reason === 'type' ? 'type' : 'cap' };
      this.db
        .prepare(`UPDATE ad_claims SET status = 'expired' WHERE user_id = ? AND status = 'pending'`)
        .run(identity.id);
      const claimId = crypto.randomUUID();
      const expiresAt = now + AD_CLAIM_TTL_MS;
      this.db
        .prepare(
          `INSERT INTO ad_claims (id, user_id, reward_type, status, created_at, expires_at, granted_at)
           VALUES (?, ?, ?, 'pending', ?, ?, NULL)`,
        )
        .run(claimId, identity.id, type, now, expiresAt);
      return { ok: true as const, claimId, expiresAt, user: synced.user };
    });
  }

  /**
   * Consumes the user's pending Adsgram session and grants the reward once.
   * `claimId` is required for the client fallback path so a stale session cannot be guessed.
   */
  confirmAd(userId: number, now = Date.now(), claimId?: string): AdGrantResult {
    if (!Number.isSafeInteger(userId) || userId <= 0) return { ok: false, reason: 'no_pending' };
    return this.transaction(() => {
      const row = (
        claimId
          ? this.db
              .prepare(
                `SELECT id, reward_type, expires_at FROM ad_claims
                 WHERE id = ? AND user_id = ? AND status = 'pending'`,
              )
              .get(claimId, userId)
          : this.db
              .prepare(
                `SELECT id, reward_type, expires_at FROM ad_claims
                 WHERE user_id = ? AND status = 'pending'
                 ORDER BY created_at DESC LIMIT 1`,
              )
              .get(userId)
      ) as { id: string; reward_type: string; expires_at: number } | undefined;
      if (!row) return { ok: false, reason: claimId ? 'mismatch' : 'no_pending' };
      if (row.expires_at <= now) {
        this.db.prepare(`UPDATE ad_claims SET status = 'expired' WHERE id = ? AND status = 'pending'`).run(row.id);
        return { ok: false, reason: 'no_pending' };
      }
      if (!isRewardType(row.reward_type)) return { ok: false, reason: 'type' };
      const won = this.db
        .prepare(`UPDATE ad_claims SET status = 'granted', granted_at = ? WHERE id = ? AND status = 'pending'`)
        .run(now, row.id);
      if (!Number(won.changes)) return { ok: false, reason: 'no_pending' };
      const user = this.getUser(userId);
      if (!user) {
        this.db.prepare(`UPDATE ad_claims SET status = 'rejected' WHERE id = ?`).run(row.id);
        return { ok: false, reason: 'no_pending' };
      }
      applyTime(user.profile, now, this.rules);
      const granted = grantReward(user.profile, row.reward_type, now, this.rules);
      if (!granted.ok) {
        this.db.prepare(`UPDATE ad_claims SET status = 'rejected', granted_at = ? WHERE id = ?`).run(now, row.id);
        this.save(user);
        return { ok: false, reason: granted.reason === 'type' ? 'type' : 'cap' };
      }
      this.save(user);
      return { ok: true, type: row.reward_type, coinsGained: granted.coinsGained, user };
    });
  }
}

export function assertUpgrade(id: unknown): UpgradeId {
  if (!isUpgradeId(id)) {
    const error = new Error('bad_upgrade');
    throw error;
  }
  return id;
}
