import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { scoreUser, type ScoreResult, type TapBatch } from './scoring.js';

export interface RequestSignals {
  ip: string | null;
  userAgent: string | null;
  platform: string | null;
  isPremium: boolean | null;
  languageCode: string | null;
}

const BATCH_RETENTION_MS = 30 * 24 * 3600 * 1000;
const RESCORE_EVERY_MS = 10 * 60 * 1000;

export function fingerprintHash(salt: string, value: string): string {
  return crypto.createHmac('sha256', salt).update(value).digest('hex').slice(0, 32);
}

export class RiskStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly salt: string,
  ) {}

  /** Stores Telegram/device signals. IPs and user agents are stored only as salted hashes. */
  recordSignals(userId: number, s: RequestSignals, now: number): void {
    this.db
      .prepare(
        `INSERT INTO user_meta (user_id, is_premium, language_code, platform, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           is_premium = COALESCE(excluded.is_premium, user_meta.is_premium),
           language_code = COALESCE(excluded.language_code, user_meta.language_code),
           platform = COALESCE(excluded.platform, user_meta.platform),
           updated_at = excluded.updated_at`,
      )
      .run(userId, s.isPremium === null ? null : s.isPremium ? 1 : 0, s.languageCode, s.platform, now);
    const prints: [string, string][] = [];
    if (s.ip) prints.push(['ip', fingerprintHash(this.salt, `ip:${s.ip}`)]);
    if (s.ip || s.userAgent) {
      prints.push(['device', fingerprintHash(this.salt, `dev:${s.ip ?? ''}|${s.userAgent ?? ''}|${s.platform ?? ''}`)]);
    }
    const upsert = this.db.prepare(
      `INSERT INTO fingerprints (user_id, kind, hash, first_seen, last_seen) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, kind, hash) DO UPDATE SET last_seen = excluded.last_seen`,
    );
    for (const [kind, hash] of prints) upsert.run(userId, kind, hash, now, now);
  }

  recordBatch(userId: number, taps: number, accepted: number, now: number): void {
    if (taps <= 0) return;
    this.db.prepare('INSERT INTO tap_batches (user_id, at_ms, taps, accepted) VALUES (?, ?, ?, ?)').run(userId, now, taps, accepted);
  }

  prune(now: number): void {
    this.db.prepare('DELETE FROM tap_batches WHERE at_ms < ?').run(now - BATCH_RETENTION_MS);
  }

  getWallet(userId: number): string | null {
    const row = this.db.prepare('SELECT address FROM wallets WHERE user_id = ?').get(userId) as { address: string } | undefined;
    return row?.address ?? null;
  }

  setWallet(userId: number, address: string, now: number): void {
    this.db
      .prepare(
        `INSERT INTO wallets (user_id, address, linked_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET address = excluded.address, linked_at = excluded.linked_at`,
      )
      .run(userId, address, now);
  }

  removeWallet(userId: number): void {
    this.db.prepare('DELETE FROM wallets WHERE user_id = ?').run(userId);
  }

  private peers(userId: number, kind: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(DISTINCT f2.user_id) AS n FROM fingerprints f1
         JOIN fingerprints f2 ON f2.kind = f1.kind AND f2.hash = f1.hash AND f2.user_id <> f1.user_id
         WHERE f1.user_id = ? AND f1.kind = ?`,
      )
      .get(userId, kind) as { n: number };
    return Number(row.n);
  }

  private walletPeers(userId: number): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM wallets w1 JOIN wallets w2 ON w2.address = w1.address AND w2.user_id <> w1.user_id
         WHERE w1.user_id = ?`,
      )
      .get(userId) as { n: number };
    return Number(row.n);
  }

  score(userId: number, now: number): ScoreResult {
    const batches = (
      this.db.prepare('SELECT at_ms, taps, accepted FROM tap_batches WHERE user_id = ? ORDER BY at_ms').all(userId) as {
        at_ms: number;
        taps: number;
        accepted: number;
      }[]
    ).map((r): TapBatch => ({ atMs: Number(r.at_ms), taps: Number(r.taps), accepted: Number(r.accepted) }));
    const meta = this.db.prepare('SELECT is_premium, language_code FROM user_meta WHERE user_id = ?').get(userId) as
      | { is_premium: number | null; language_code: string | null }
      | undefined;
    const user = this.db.prepare('SELECT username FROM users WHERE id = ?').get(userId) as { username: string | null } | undefined;
    const result = scoreUser({
      now,
      userId,
      batches,
      isPremium: meta?.is_premium == null ? null : meta.is_premium === 1,
      languageCode: meta?.language_code ?? null,
      username: user?.username ?? null,
      devicePeers: this.peers(userId, 'device'),
      ipPeers: this.peers(userId, 'ip'),
      walletPeers: this.walletPeers(userId),
    });
    this.db
      .prepare(
        `INSERT INTO risk_scores (user_id, human_score, flags, stats, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET human_score = excluded.human_score, flags = excluded.flags,
           stats = excluded.stats, updated_at = excluded.updated_at`,
      )
      .run(userId, result.humanScore, JSON.stringify(result.flags), JSON.stringify(result.stats), now);
    return result;
  }

  /** Re-scores at most every 10 minutes per user. */
  maybeScore(userId: number, now: number): void {
    const row = this.db.prepare('SELECT updated_at FROM risk_scores WHERE user_id = ?').get(userId) as { updated_at: number } | undefined;
    if (row && now - Number(row.updated_at) < RESCORE_EVERY_MS) return;
    this.score(userId, now);
  }

  scoreAll(now: number): number {
    const ids = this.db.prepare('SELECT id FROM users').all() as { id: number }[];
    for (const { id } of ids) this.score(Number(id), now);
    return ids.length;
  }
}
