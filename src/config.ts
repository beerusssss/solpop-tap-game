import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_RULES, type Rules } from './game/logic.js';

export interface Config {
  port: number;
  token: string;
  webAppUrl: string;
  botUsername: string;
  devMode: boolean;
  dataDir: string;
  dbFile: string;
  initDataMaxAge: number;
  adsgramBlockId: string;
  adsgramInterstitialBlockId: string;
  rewardSecret: string;
  interstitialMinutes: number;
  allowClientAdReward: boolean;
  seedDemo: boolean;
  publicUrl: string;
  webhookUrl: string;
  webhookSecret: string;
  rules: Rules;
}

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value == null || value.trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

function int(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value == null || value.trim() === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function resolveRewardSecret(dataDir: string, blockId: string, fromEnv: string): string {
  if (fromEnv) return fromEnv;
  if (!blockId) return '';
  const file = path.join(dataDir, 'adsgram-reward-secret.txt');
  try {
    if (fs.existsSync(file)) {
      const existing = fs.readFileSync(file, 'utf8').trim();
      if (existing) return existing;
    }
  } catch {
    /* generate a new one below */
  }
  const secret = crypto.randomBytes(24).toString('hex');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, `${secret}\n`, { mode: 0o600 });
  return secret;
}

/** Loads `.env` without overriding variables already set in the environment. */
export function loadEnvFile(file = path.resolve(process.cwd(), '.env')): void {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] == null) process.env[key] = value;
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = path.resolve(env.DATA_DIR?.trim() || path.join(process.cwd(), 'data'));
  fs.mkdirSync(dataDir, { recursive: true });
  const blockId = (env.ADSGRAM_BLOCK_ID || '').trim();
  const tapPerSec = int(env.MAX_TAPS_PER_SEC, DEFAULT_RULES.tapPerSec, 1, 60);
  const adCap = int(env.REWARD_ADS_PER_DAY, DEFAULT_RULES.adCap, 0, 500);
  const devMode = bool(env.DEV_MODE, false);
  if (devMode && env.NODE_ENV === 'production') {
    console.warn('DEV_MODE is on while NODE_ENV=production. Browser logins will be accepted.');
  }
  return {
    port: int(env.PORT, 8080, 1, 65535),
    token: normalizeToken(env.TELEGRAM_BOT_TOKEN),
    webAppUrl: (env.WEBAPP_URL || '').trim().replace(/\/$/, ''),
    botUsername: (env.BOT_USERNAME || '').trim().replace(/^@/, ''),
    devMode,
    dataDir,
    dbFile: path.join(dataDir, 'solpop.sqlite'),
    initDataMaxAge: int(env.INITDATA_MAX_AGE_SEC, 7 * 24 * 60 * 60, 0, 365 * 24 * 60 * 60),
    adsgramBlockId: blockId,
    adsgramInterstitialBlockId: (env.ADSGRAM_INTERSTITIAL_BLOCK_ID || '').trim(),
    rewardSecret: resolveRewardSecret(dataDir, blockId, (env.ADSGRAM_REWARD_SECRET || '').trim()),
    interstitialMinutes: int(env.INTERSTITIAL_INTERVAL_MIN, 0, 0, 24 * 60),
    allowClientAdReward: bool(env.ALLOW_CLIENT_AD_REWARD, false),
    seedDemo: bool(env.SEED_DEMO, false),
    publicUrl: (env.PUBLIC_URL || env.WEBAPP_URL || '').trim().replace(/\/$/, ''),
    webhookUrl: (env.WEBHOOK_URL || '').trim().replace(/\/$/, ''),
    webhookSecret: (env.TELEGRAM_WEBHOOK_SECRET || '').trim(),
    rules: {
      tapPerSec,
      tapBucket: Math.min(180, Math.max(15, tapPerSec * 3)),
      maxOfflineMs: DEFAULT_RULES.maxOfflineMs,
      adCap,
      bonusCoinsBase: DEFAULT_RULES.bonusCoinsBase,
    },
  };
}

/** Accepts a pasted token with stray quotes, spaces, a "bot" prefix or "KEY=" prefix. */
export function normalizeToken(raw: string | undefined): string {
  const value = (raw || '').trim();
  const match = value.match(/\d{5,15}:[A-Za-z0-9_-]{30,}/);
  return match ? match[0] : value;
}
