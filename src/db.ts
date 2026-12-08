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
  `);
}
