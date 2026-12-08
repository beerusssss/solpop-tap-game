export const MAX_OFFLINE_MS = 3 * 60 * 60 * 1000;
export const REFERRAL_BONUS = 5_000;
export const AD_CLAIM_TTL_MS = 10 * 60 * 1000;
export const BOOST_MS = 60 * 60 * 1000;

export const DAILY_REWARDS = [500, 1_000, 2_500, 5_000, 8_000, 12_000, 20_000] as const;

export const LEVELS = [
  { name: 'Bronze', min: 0 },
  { name: 'Silver', min: 5_000 },
  { name: 'Gold', min: 25_000 },
  { name: 'Platinum', min: 100_000 },
  { name: 'Diamond', min: 500_000 },
  { name: 'Master', min: 2_000_000 },
  { name: 'Grandmaster', min: 10_000_000 },
  { name: 'Legend', min: 50_000_000 },
] as const;

export type UpgradeId = 'tap' | 'energy' | 'regen' | 'passive';
export type RewardType = 'energy' | 'boost' | 'coins';

export interface UpgradeSpec {
  id: UpgradeId;
  name: string;
  blurb: string;
  detail: string;
  base: number;
  growth: number;
  maxLevel: number;
}

export const UPGRADES: Record<UpgradeId, UpgradeSpec> = {
  tap: {
    id: 'tap',
    name: 'Tap Power',
    blurb: 'More points every tap',
    detail: '+1 point per tap',
    base: 100,
    growth: 1.65,
    maxLevel: 50,
  },
  energy: {
    id: 'energy',
    name: 'Energy Tank',
    blurb: 'A deeper pool of taps',
    detail: '+500 max energy',
    base: 250,
    growth: 1.55,
    maxLevel: 40,
  },
  regen: {
    id: 'regen',
    name: 'Recharge',
    blurb: 'Energy returns faster',
    detail: '+0.5 energy / sec',
    base: 300,
    growth: 1.6,
    maxLevel: 30,
  },
  passive: {
    id: 'passive',
    name: 'Auto Miner',
    blurb: 'Earn while you are away',
    detail: '+120 points / hour',
    base: 500,
    growth: 1.72,
    maxLevel: 40,
  },
};

export const UPGRADE_IDS: UpgradeId[] = ['tap', 'energy', 'regen', 'passive'];

export interface Rules {
  tapPerSec: number;
  tapBucket: number;
  maxOfflineMs: number;
  adCap: number;
  bonusCoinsBase: number;
}

export const DEFAULT_RULES: Rules = {
  tapPerSec: 20,
  tapBucket: 60,
  maxOfflineMs: MAX_OFFLINE_MS,
  adCap: 20,
  bonusCoinsBase: 2_500,
};

export interface Profile {
  coins: number;
  coinRemainder: number;
  totalEarned: number;
  energy: number;
  tapLevel: number;
  energyLevel: number;
  regenLevel: number;
  passiveLevel: number;
  lastTickMs: number;
  tapTokens: number;
  referrerId: number | null;
  referralCount: number;
  referralEarned: number;
  streak: number;
  lastClaimDay: string | null;
  boostUntilMs: number;
  adsToday: number;
  adsDay: string | null;
}

export interface Derived {
  tapPower: number;
  maxEnergy: number;
  regenPerSec: number;
  passivePerHour: number;
}

export function derived(p: Pick<Profile, 'tapLevel' | 'energyLevel' | 'regenLevel' | 'passiveLevel'>): Derived {
  return {
    tapPower: 1 + p.tapLevel,
    maxEnergy: 1000 + p.energyLevel * 500,
    regenPerSec: 1 + p.regenLevel * 0.5,
    passivePerHour: p.passiveLevel * 120,
  };
}

export function freshProfile(now: number, rules: Rules = DEFAULT_RULES): Profile {
  const profile: Profile = {
    coins: 0,
    coinRemainder: 0,
    totalEarned: 0,
    energy: 0,
    tapLevel: 0,
    energyLevel: 0,
    regenLevel: 0,
    passiveLevel: 0,
    lastTickMs: now,
    tapTokens: rules.tapBucket,
    referrerId: null,
    referralCount: 0,
    referralEarned: 0,
    streak: 0,
    lastClaimDay: null,
    boostUntilMs: 0,
    adsToday: 0,
    adsDay: null,
  };
  profile.energy = derived(profile).maxEnergy;
  return profile;
}

export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function shiftUtcDay(day: string, delta: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

export function levelOf(p: Profile, id: UpgradeId): number {
  if (id === 'tap') return p.tapLevel;
  if (id === 'energy') return p.energyLevel;
  if (id === 'regen') return p.regenLevel;
  return p.passiveLevel;
}

function setLevel(p: Profile, id: UpgradeId, level: number): void {
  if (id === 'tap') p.tapLevel = level;
  else if (id === 'energy') p.energyLevel = level;
  else if (id === 'regen') p.regenLevel = level;
  else p.passiveLevel = level;
}

/** Adds fractional points. Lifetime total only increases. Returns whole points gained. */
export function addCoins(p: Profile, amount: number): number {
  if (!(amount > 0) || !Number.isFinite(amount)) return 0;
  const raw = p.coinRemainder + amount;
  const whole = Math.floor(raw + 1e-6);
  p.coinRemainder = raw - whole;
  if (p.coinRemainder < 1e-9) p.coinRemainder = 0;
  p.coins += whole;
  p.totalEarned += whole;
  return whole;
}

export function upgradePrice(id: UpgradeId, level: number): number {
  const spec = UPGRADES[id];
  return Math.ceil(spec.base * Math.pow(spec.growth, level));
}

export function upgradeEffect(id: UpgradeId, level: number): string {
  if (id === 'tap') return `${1 + level} / tap`;
  if (id === 'energy') return `${(1000 + level * 500).toLocaleString('en-US')} energy`;
  if (id === 'regen') return `${(1 + level * 0.5).toFixed(1)} / sec`;
  return `${(level * 120).toLocaleString('en-US')} / hr`;
}

export function levelProgress(totalEarned: number): {
  name: string;
  index: number;
  min: number;
  next: number | null;
  progress: number;
} {
  let index = 0;
  for (let i = 0; i < LEVELS.length; i++) {
    if (totalEarned >= LEVELS[i].min) index = i;
  }
  const current = LEVELS[index];
  const next = LEVELS[index + 1];
  if (!next) {
    return { name: current.name, index, min: current.min, next: null, progress: 1 };
  }
  const span = next.min - current.min;
  const progress = span <= 0 ? 1 : Math.min(1, Math.max(0, (totalEarned - current.min) / span));
  return { name: current.name, index, min: current.min, next: next.min, progress };
}

export interface TickResult {
  passiveGained: number;
  offlineMs: number;
}

/**
 * Applies energy regen, offline passive income (capped), and tap-token refill.
 * Mutates `profile` and moves `lastTickMs` to `now`.
 */
export function applyTime(p: Profile, now: number, rules: Rules = DEFAULT_RULES): TickResult {
  const elapsed = Math.max(0, now - p.lastTickMs);
  const stats = derived(p);
  if (p.energy > stats.maxEnergy) p.energy = stats.maxEnergy;
  if (elapsed > 0) {
    p.energy = Math.min(stats.maxEnergy, p.energy + (elapsed / 1000) * stats.regenPerSec);
  }
  if (p.energy < 0) p.energy = 0;

  const offlineMs = Math.min(elapsed, rules.maxOfflineMs);
  let boostedMs = 0;
  if (p.boostUntilMs > p.lastTickMs && offlineMs > 0) {
    const boostEnd = Math.min(p.boostUntilMs, p.lastTickMs + offlineMs);
    boostedMs = Math.max(0, boostEnd - p.lastTickMs);
  }
  const normalMs = offlineMs - boostedMs;
  const amount = (stats.passivePerHour * (normalMs + boostedMs * 2)) / 3_600_000;
  const passiveGained = addCoins(p, amount);

  if (elapsed > 0) {
    p.tapTokens = Math.min(rules.tapBucket, p.tapTokens + (elapsed / 1000) * rules.tapPerSec);
  }
  p.lastTickMs = now;
  return { passiveGained, offlineMs };
}

/** Spends 1 energy and 1 token per accepted tap. Returns how many taps counted. */
export function applyTaps(p: Profile, requested: number): number {
  if (!Number.isInteger(requested) || requested <= 0) return 0;
  const stats = derived(p);
  const byTokens = Math.floor(p.tapTokens);
  const byEnergy = Math.floor(p.energy);
  const accepted = Math.min(requested, byTokens, byEnergy);
  if (accepted <= 0) return 0;
  p.tapTokens -= accepted;
  p.energy -= accepted;
  if (p.energy < 0) p.energy = 0;
  addCoins(p, accepted * stats.tapPower);
  return accepted;
}

export type FailReason = 'maxed' | 'funds' | 'claimed' | 'cap' | 'type';

export function applyUpgrade(p: Profile, id: UpgradeId): { ok: true; price: number } | { ok: false; reason: 'maxed' | 'funds' } {
  const spec = UPGRADES[id];
  const level = levelOf(p, id);
  if (level >= spec.maxLevel) return { ok: false, reason: 'maxed' };
  const price = upgradePrice(id, level);
  if (p.coins < price) return { ok: false, reason: 'funds' };
  p.coins -= price;
  setLevel(p, id, level + 1);
  if (id === 'energy') p.energy += 500;
  const stats = derived(p);
  if (p.energy > stats.maxEnergy) p.energy = stats.maxEnergy;
  return { ok: true, price };
}

export function nextStreak(p: Profile, now: number): number {
  const today = utcDay(now);
  if (p.lastClaimDay === today) return p.streak;
  if (p.lastClaimDay && p.lastClaimDay === shiftUtcDay(today, -1)) return p.streak + 1;
  return 1;
}

export function dailyRewardForStreak(streak: number): number {
  const index = Math.min(Math.max(streak, 1), DAILY_REWARDS.length) - 1;
  return DAILY_REWARDS[index];
}

export function claimDaily(
  p: Profile,
  now: number,
): { ok: true; reward: number; streak: number } | { ok: false; reason: 'claimed' } {
  const today = utcDay(now);
  if (p.lastClaimDay === today) return { ok: false, reason: 'claimed' };
  const streak = nextStreak(p, now);
  const reward = dailyRewardForStreak(streak);
  p.streak = streak;
  p.lastClaimDay = today;
  addCoins(p, reward);
  return { ok: true, reward, streak };
}

export function adsUsed(p: Profile, now: number): number {
  return p.adsDay === utcDay(now) ? p.adsToday : 0;
}

export function adBonusCoins(p: Profile, rules: Rules = DEFAULT_RULES): number {
  return rules.bonusCoinsBase + derived(p).tapPower * 200;
}

export function grantReward(
  p: Profile,
  type: RewardType,
  now: number,
  rules: Rules = DEFAULT_RULES,
): { ok: true; coinsGained: number } | { ok: false; reason: 'cap' | 'type' } {
  if (type !== 'energy' && type !== 'boost' && type !== 'coins') return { ok: false, reason: 'type' };
  const used = adsUsed(p, now);
  if (used >= rules.adCap) return { ok: false, reason: 'cap' };
  p.adsDay = utcDay(now);
  p.adsToday = used + 1;
  if (type === 'energy') {
    p.energy = derived(p).maxEnergy;
    return { ok: true, coinsGained: 0 };
  }
  if (type === 'boost') {
    p.boostUntilMs = Math.max(now, p.boostUntilMs) + BOOST_MS;
    return { ok: true, coinsGained: 0 };
  }
  const gained = addCoins(p, adBonusCoins(p, rules));
  return { ok: true, coinsGained: gained };
}

export function isRewardType(value: unknown): value is RewardType {
  return value === 'energy' || value === 'boost' || value === 'coins';
}

export function isUpgradeId(value: unknown): value is UpgradeId {
  return value === 'tap' || value === 'energy' || value === 'regen' || value === 'passive';
}
