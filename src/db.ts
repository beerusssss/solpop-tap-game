import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase(filename: string): DatabaseSync {
  if (filename !== ':memory:') {
    fs.mkdirSync(path.dirname(filename), { recursive: true });
  }
  const db = new DatabaseSync(filename);
  if (filename !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL');
  }
  db.exec('PRAGMA busy_timeout = 3000');
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db);
  return db;
}

export function migrate(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      username TEXT,
      first_name TEXT NOT NULL,
      last_name TEXT,
      coins INTEGER NOT NULL DEFAULT 0,
      coin_remainder REAL NOT NULL DEFAULT 0,
      total_earned INTEGER NOT NULL DEFAULT 0,
      energy REAL NOT NULL,
      tap_level INTEGER NOT NULL DEFAULT 0,
      energy_level INTEGER NOT NULL DEFAULT 0,
      regen_level INTEGER NOT NULL DEFAULT 0,
      passive_level INTEGER NOT NULL DEFAULT 0,
      last_tick_ms INTEGER NOT NULL,
      tap_tokens REAL NOT NULL,
      referrer_id INTEGER,
      referral_count INTEGER NOT NULL DEFAULT 0,
      referral_earned INTEGER NOT NULL DEFAULT 0,
      streak INTEGER NOT NULL DEFAULT 0,
      last_claim_day TEXT,
      boost_until_ms INTEGER NOT NULL DEFAULT 0,
      ads_today INTEGER NOT NULL DEFAULT 0,
      ads_day TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_users_earned ON users (total_earned DESC, id ASC);

    CREATE TABLE IF NOT EXISTS ad_claims (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      reward_type TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      granted_at INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_ad_claims_user ON ad_claims (user_id, status, created_at);

    CREATE TABLE IF NOT EXISTS user_meta (
      user_id INTEGER PRIMARY KEY,
      is_premium INTEGER,
      language_code TEXT,
      platform TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tap_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      at_ms INTEGER NOT NULL,
      taps INTEGER NOT NULL,
      accepted INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tap_batches_user ON tap_batches (user_id, at_ms);

    CREATE TABLE IF NOT EXISTS fingerprints (
      user_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      hash TEXT NOT NULL,
      first_seen INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      PRIMARY KEY (user_id, kind, hash)
    );
    CREATE INDEX IF NOT EXISTS idx_fingerprints_hash ON fingerprints (kind, hash);

    CREATE TABLE IF NOT EXISTS wallets (
      user_id INTEGER PRIMARY KEY,
      address TEXT NOT NULL,
      linked_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_wallets_address ON wallets (address);

    CREATE TABLE IF NOT EXISTS risk_scores (
      user_id INTEGER PRIMARY KEY,
      human_score INTEGER NOT NULL,
      flags TEXT NOT NULL,
      stats TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
}
