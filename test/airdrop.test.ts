import { describe, expect, it } from 'vitest';
import { allocate, toCsv, waterFill, type Candidate } from '../src/airdrop/allocate.js';

const W = (n: number) => `Wallet${String(n).padStart(4, '0')}`;
function c(userId: number, points: number, extra: Partial<Candidate> = {}): Candidate {
  return { userId, wallet: W(userId), points, humanScore: 80, flags: [], ...extra };
}

describe('waterFill', () => {
  it('splits pro rata when nobody hits the cap', () => {
    expect(waterFill([1, 3], 100, 1000)).toEqual([25, 75]);
  });
  it('caps a whale and redistributes the excess pro rata', () => {
    const out = waterFill([90, 5, 5], 100, 40);
    expect(out[0]).toBe(40);
    expect(out[1]).toBeCloseTo(30);
    expect(out[2]).toBeCloseTo(30);
  });
  it('cascades caps and leaves the rest unallocated when everyone is capped', () => {
    const out = waterFill([1, 1], 100, 30);
    expect(out).toEqual([30, 30]);
  });
});

describe('allocate', () => {
  const supply = 1_000_000_000;

  it('uses exactly 5% of supply and a 0.05% per-wallet cap', () => {
    const players = Array.from({ length: 200 }, (_, i) => c(i + 1, 1000 + i));
    const r = allocate(players, { supply });
    expect(r.summary.pool).toBe(50_000_000);
    expect(r.summary.capPerWallet).toBe(500_000);
    expect(r.summary.eligible).toBe(200);
    expect(r.summary.allocated).toBeLessThanOrEqual(50_000_000);
    expect(50_000_000 - r.summary.allocated).toBeLessThan(200); // only rounding dust
    expect(Math.max(...r.rows.map((x) => x.amount))).toBeLessThanOrEqual(500_000);
  });

  it('caps whales at 0.05% and gives the excess to everyone else pro rata', () => {
    const players = [c(1, 1_000_000), ...Array.from({ length: 199 }, (_, i) => c(i + 2, 1000))];
    const r = allocate(players, { supply });
    const whale = r.rows.find((x) => x.userId === 1)!;
    expect(whale.amount).toBe(500_000);
    expect(whale.capped).toBe(true);
    const others = r.rows.filter((x) => x.userId !== 1);
    // 49.5M shared equally by 199 equal players
    for (const o of others) expect(o.amount).toBe(Math.floor(49_500_000 / 199));
  });

  it('leaves tokens unallocated when there are too few wallets to absorb the pool', () => {
    const r = allocate([c(1, 10), c(2, 20)], { supply });
    expect(r.rows.map((x) => x.amount)).toEqual([500_000, 500_000]);
    expect(r.summary.unallocated).toBe(49_000_000);
  });

  it('excludes low scores, missing wallets, zero points and shared wallets', () => {
    const r = allocate(
      [
        c(1, 100),
        c(2, 100, { humanScore: 59 }),
        c(3, 100, { wallet: null }),
        c(4, 0),
        c(5, 100, { wallet: 'Same' }),
        c(6, 100, { wallet: 'Same' }),
        c(7, 100, { flags: ['shared_wallet'] }),
      ],
      { supply: 1_000_000 },
    );
    expect(r.rows.map((x) => x.userId)).toEqual([1]);
    const reasons = Object.fromEntries(r.excluded.map((e) => [e.userId, e.reason]));
    expect(reasons).toEqual({ 2: 'low_score', 3: 'no_wallet', 4: 'no_points', 5: 'shared_wallet', 6: 'shared_wallet', 7: 'shared_wallet' });
  });

  it('respects a custom threshold', () => {
    const r = allocate([c(1, 100, { humanScore: 50 })], { supply, threshold: 40 });
    expect(r.rows).toHaveLength(1);
  });

  it('adds a vesting plan: launch share now, the rest in weekly unlocks', () => {
    const r = allocate([...Array.from({ length: 100 }, (_, i) => c(i + 1, 1))], { supply, launchPct: 20, vestWeeks: 4 });
    const row = r.rows[0];
    expect(row.amount).toBe(500_000);
    expect(row.launchAmount).toBe(100_000);
    expect(row.vestedAmount).toBe(400_000);
    expect(row.weeklyAmount).toBe(100_000);
    expect(r.summary.launchUnlock).toBe(10_000_000);
    expect(r.summary.note).toMatch(/No tokens are sent/);
  });

  it('writes a CSV with a header row', () => {
    const r = allocate([c(1, 1)], { supply: 1000 });
    const csv = toCsv(r.rows).trim().split('\n');
    expect(csv[0]).toBe('wallet,user_id,points,human_score,amount,capped,launch_amount,vested_amount,vest_weeks,weekly_amount');
    expect(csv[1].startsWith('Wallet0001,1,1,80,0.5') || csv[1].startsWith('Wallet0001,1,1,80,0,')).toBe(true);
  });

  it('rejects a bad supply', () => {
    expect(() => allocate([], { supply: 0 })).toThrow();
  });
});
