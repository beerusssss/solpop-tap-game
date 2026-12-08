import type { Config } from '../config.js';
import {
  DAILY_REWARDS,
  REFERRAL_BONUS,
  UPGRADE_IDS,
  adBonusCoins,
  adsUsed,
  dailyRewardForStreak,
  derived,
  levelOf,
  levelProgress,
  nextStreak,
  upgradeEffect,
  upgradePrice,
  utcDay,
  UPGRADES,
} from './logic.js';
import type { UserRecord } from './service.js';

export const DISCLAIMER = 'In-game points. They may be considered for a possible future community airdrop, with no guarantee and no fixed value.';

export function presentUser(user: UserRecord, config: Config, botUsername: string, now: number) {
  const p = user.profile;
  const stats = derived(p);
  const level = levelProgress(p.totalEarned);
  const today = utcDay(now);
  const claimedToday = p.lastClaimDay === today;
  const upcomingStreak = claimedToday ? p.streak : nextStreak(p, now);
  const link = botUsername ? `https://t.me/${botUsername}?startapp=ref_${user.id}` : null;
  return {
    id: user.id,
    name: user.firstName,
    username: user.username,
    coins: p.coins,
    totalEarned: p.totalEarned,
    energy: Math.floor(p.energy),
    energyExact: p.energy,
    maxEnergy: stats.maxEnergy,
    regenPerSec: stats.regenPerSec,
    tapPower: stats.tapPower,
    passivePerHour: stats.passivePerHour,
    tapTokens: p.tapTokens,
    level,
    streak: p.streak,
    claimedToday,
    upcomingStreak,
    nextDailyReward: dailyRewardForStreak(upcomingStreak),
    dailyRewards: DAILY_REWARDS,
    boostUntilMs: p.boostUntilMs,
    boostActive: p.boostUntilMs > now,
    adsToday: adsUsed(p, now),
    adsCap: config.rules.adCap,
    adBonusCoins: adBonusCoins(p, config.rules),
    referral: {
      count: p.referralCount,
      earned: p.referralEarned,
      bonus: REFERRAL_BONUS,
      link,
      code: `ref_${user.id}`,
    },
    upgrades: UPGRADE_IDS.map((id) => {
      const levelNow = levelOf(p, id);
      const maxed = levelNow >= UPGRADES[id].maxLevel;
      return {
        id,
        name: UPGRADES[id].name,
        blurb: UPGRADES[id].blurb,
        detail: UPGRADES[id].detail,
        level: levelNow,
        maxLevel: UPGRADES[id].maxLevel,
        price: maxed ? 0 : upgradePrice(id, levelNow),
        maxed,
        current: upgradeEffect(id, levelNow),
        next: maxed ? null : upgradeEffect(id, levelNow + 1),
      };
    }),
  };
}

export function presentConfig(config: Config) {
  const interstitialBlockId = config.adsgramInterstitialBlockId || null;
  const minutes = interstitialBlockId ? config.interstitialMinutes : 0;
  return {
    disclaimer: DISCLAIMER,
    devMode: config.devMode,
    tapPerSec: config.rules.tapPerSec,
    tapBucket: config.rules.tapBucket,
    ads: {
      enabled: Boolean(config.adsgramBlockId),
      blockId: config.adsgramBlockId || null,
      interstitialBlockId,
      interstitialMinutes: minutes,
      clientFallback: config.allowClientAdReward,
      dailyCap: config.rules.adCap,
    },
  };
}

export function presentLeaderboard(
  rows: { id: number; username: string | null; first_name: string; total_earned: number }[],
  me: UserRecord | null,
  rank: number | null,
) {
  return {
    top: rows.map((row, index) => {
      const level = levelProgress(row.total_earned);
      return {
        rank: index + 1,
        id: row.id,
        name: row.first_name,
        username: row.username,
        totalEarned: row.total_earned,
        level: level.name,
        levelIndex: level.index,
      };
    }),
    me: me
      ? {
          rank,
          id: me.id,
          name: me.firstName,
          totalEarned: me.profile.totalEarned,
          level: levelProgress(me.profile.totalEarned).name,
        }
      : null,
  };
}
