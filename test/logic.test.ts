import { describe, expect, it } from 'vitest';
import {
  DAILY_REWARDS,
  DEFAULT_RULES,
  applyTime,
  applyTaps,
  applyUpgrade,
  claimDaily,
  derived,
  freshProfile,
  grantReward,
  upgradePrice,
} from '../src/game/logic.js';

const t0 = Date.UTC(2026, 5, 1, 12, 0, 0);

describe('tap and energy', () => {
  it('pays tap power and spends one energy per accepted tap', () => {
    const profile = freshProfile(t0);
    profile.tapLevel = 3;
    expect(derived(profile).tapPower).toBe(4);
    expect(applyTaps(profile, 2)).toBe(2);
    expect(profile.coins).toBe(8);
    expect(profile.totalEarned).toBe(8);
    expect(profile.energy).toBe(998);
  });

  it('never spends more taps than energy or the rate bucket', () => {
    const profile = freshProfile(t0);
    profile.energy = 4;
    expect(applyTaps(profile, 10)).toBe(4);
    expect(profile.coins).toBe(4);
    expect(profile.energy).toBe(0);
    expect(applyTaps(profile, 1)).toBe(0);

    const burst = freshProfile(t0);
    expect(applyTaps(burst, 10_000)).toBe(DEFAULT_RULES.tapBucket);
    expect(applyTaps(burst, 10)).toBe(0);
    applyTime(burst, t0 + 1000);
    expect(applyTaps(burst, 100)).toBe(DEFAULT_RULES.tapPerSec);
    expect(burst.coins).toBe(DEFAULT_RULES.tapBucket + DEFAULT_RULES.tapPerSec);
  });

  it('regenerates energy up to the current maximum', () => {
    const profile = freshProfile(t0);
    profile.energy = 990;
    applyTime(profile, t0 + 50_000);
    expect(profile.energy).toBe(1000);
  });

  it('caps offline passive income at 3 hours and doubles it while a boost is active', () => {
    const profile = freshProfile(t0);
    profile.passiveLevel = 10;
    expect(derived(profile).passivePerHour).toBe(1200);
    const capped = applyTime(profile, t0 + 10 * 60 * 60 * 1000);
    expect(capped.passiveGained).toBe(3600);
    expect(capped.offlineMs).toBe(3 * 60 * 60 * 1000);
    expect(profile.coins).toBe(3600);

    const boosted = freshProfile(t0);
    boosted.passiveLevel = 10;
    boosted.boostUntilMs = t0 + 5 * 60 * 60 * 1000;
    expect(applyTime(boosted, t0 + 10 * 60 * 60 * 1000).passiveGained).toBe(7200);

    const partial = freshProfile(t0);
    partial.passiveLevel = 10;
    partial.boostUntilMs = t0 + 30 * 60 * 1000;
    expect(applyTime(partial, t0 + 60 * 60 * 1000).passiveGained).toBe(1800);
  });

  it('keeps fractional passive income until it becomes a whole point', () => {
    const profile = freshProfile(t0);
    profile.passiveLevel = 10;
    applyTime(profile, t0 + 1000);
    expect(profile.coins).toBe(0);
    expect(profile.coinRemainder).toBeGreaterThan(0.3);
    applyTime(profile, t0 + 3000);
    expect(profile.coins).toBe(1);
  });

  it('raises upgrade prices and does not reduce lifetime points when spending', () => {
    expect(upgradePrice('tap', 0)).toBe(100);
    expect(upgradePrice('tap', 1)).toBeGreaterThan(upgradePrice('tap', 0));
    expect(upgradePrice('tap', 5)).toBeGreaterThan(upgradePrice('tap', 1));

    const profile = freshProfile(t0);
    profile.coins = 100;
    profile.totalEarned = 100;
    expect(applyUpgrade(profile, 'tap')).toEqual({ ok: true, price: 100 });
    expect(profile.tapLevel).toBe(1);
    expect(profile.coins).toBe(0);
    expect(profile.totalEarned).toBe(100);
    expect(derived(profile).tapPower).toBe(2);
    expect(applyUpgrade(profile, 'tap').ok).toBe(false);

    const tank = freshProfile(t0);
    tank.coins = 1000;
    tank.energy = 1000;
    expect(applyUpgrade(tank, 'energy').ok).toBe(true);
    expect(derived(tank).maxEnergy).toBe(1500);
    expect(tank.energy).toBe(1500);
  });

  it('advances, blocks, and resets the daily streak', () => {
    const profile = freshProfile(t0);
    const first = claimDaily(profile, t0);
    expect(first).toEqual({ ok: true, reward: DAILY_REWARDS[0], streak: 1 });
    expect(claimDaily(profile, t0 + 60_000)).toEqual({ ok: false, reason: 'claimed' });
    expect(profile.coins).toBe(DAILY_REWARDS[0]);

    const second = claimDaily(profile, t0 + 24 * 60 * 60 * 1000);
    expect(second).toEqual({ ok: true, reward: DAILY_REWARDS[1], streak: 2 });

    const skipped = claimDaily(profile, t0 + 3 * 24 * 60 * 60 * 1000);
    expect(skipped).toEqual({ ok: true, reward: DAILY_REWARDS[0], streak: 1 });
  });

  it('refills energy from an ad and enforces the daily cap', () => {
    const profile = freshProfile(t0);
    profile.energy = 10;
    expect(grantReward(profile, 'energy', t0)).toEqual({ ok: true, coinsGained: 0 });
    expect(profile.energy).toBe(1000);
    expect(grantReward(profile, 'boost', t0).ok).toBe(true);
    expect(profile.boostUntilMs).toBe(t0 + 60 * 60 * 1000);

    const capped = freshProfile(t0);
    for (let i = 0; i < DEFAULT_RULES.adCap; i++) {
      expect(grantReward(capped, 'coins', t0).ok).toBe(true);
    }
    expect(grantReward(capped, 'coins', t0)).toEqual({ ok: false, reason: 'cap' });
    expect(capped.coins).toBe(DEFAULT_RULES.adCap * (DEFAULT_RULES.bonusCoinsBase + 200));
  });
});
