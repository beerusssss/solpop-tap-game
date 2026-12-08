/**
 * Airdrop allocation math. Review-only: nothing here sends tokens.
 * Pool = poolPct of supply, split pro rata by points among eligible players,
 * each wallet capped at capPct of supply; any excess is redistributed pro rata
 * to uncapped wallets (water-filling).
 */

export interface Candidate {
  userId: number;
  wallet: string | null;
  points: number;
  humanScore: number;
  flags: string[];
}

export interface AllocationOptions {
  supply: number;
  poolPct?: number; // default 5
  capPct?: number; // default 0.05
  threshold?: number; // default 60
  launchPct?: number; // default 25 (portion unlocked at launch)
  vestWeeks?: number; // default 3 (rest unlocks linearly)
  decimals?: number; // rounding of amounts, default 0 (whole tokens)
}

export interface AllocationRow {
  wallet: string;
  userId: number;
  points: number;
  humanScore: number;
  amount: number;
  capped: boolean;
  launchAmount: number;
  vestedAmount: number;
  vestWeeks: number;
  weeklyAmount: number;
}

export interface Excluded {
  userId: number;
  reason: 'no_wallet' | 'low_score' | 'no_points' | 'shared_wallet';
  humanScore: number;
  points: number;
}

export interface AllocationResult {
  rows: AllocationRow[];
  excluded: Excluded[];
  summary: {
    supply: number;
    poolPct: number;
    pool: number;
    capPct: number;
    capPerWallet: number;
    threshold: number;
    candidates: number;
    eligible: number;
    capped: number;
    allocated: number;
    unallocated: number;
    launchPct: number;
    vestWeeks: number;
    launchUnlock: number;
    note: string;
  };
}

function floorTo(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.floor(value * f + 1e-9) / f;
}

/** Water-fill `pool` across weights with a per-item cap. Returns raw (unrounded) shares. */
export function waterFill(weights: number[], pool: number, cap: number): number[] {
  const out = new Array<number>(weights.length).fill(0);
  let active = weights.map((w, i) => i).filter((i) => weights[i] > 0);
  let remaining = pool;
  while (active.length && remaining > 1e-12) {
    const total = active.reduce((a, i) => a + weights[i], 0);
    const capped = active.filter((i) => (remaining * weights[i]) / total > cap - out[i] + 1e-12);
    if (!capped.length) {
      for (const i of active) out[i] += (remaining * weights[i]) / total;
      remaining = 0;
      break;
    }
    for (const i of capped) {
      remaining -= cap - out[i];
      out[i] = cap;
    }
    active = active.filter((i) => !capped.includes(i));
  }
  return out;
}

export function allocate(candidates: Candidate[], options: AllocationOptions): AllocationResult {
  const supply = options.supply;
  if (!Number.isFinite(supply) || supply <= 0) throw new Error('supply must be a positive number');
  const poolPct = options.poolPct ?? 5;
  const capPct = options.capPct ?? 0.05;
  const threshold = options.threshold ?? 60;
  const launchPct = options.launchPct ?? 25;
  const vestWeeks = options.vestWeeks ?? 3;
  const decimals = options.decimals ?? 0;
  const pool = (supply * poolPct) / 100;
  const cap = (supply * capPct) / 100;

  const excluded: Excluded[] = [];
  const walletCount = new Map<string, number>();
  for (const c of candidates) if (c.wallet) walletCount.set(c.wallet, (walletCount.get(c.wallet) ?? 0) + 1);

  const eligible: Candidate[] = [];
  for (const c of candidates) {
    const base = { userId: c.userId, humanScore: c.humanScore, points: c.points };
    if (!c.wallet) excluded.push({ ...base, reason: 'no_wallet' });
    else if ((walletCount.get(c.wallet) ?? 0) > 1 || c.flags.includes('shared_wallet')) excluded.push({ ...base, reason: 'shared_wallet' });
    else if (c.humanScore < threshold) excluded.push({ ...base, reason: 'low_score' });
    else if (!(c.points > 0)) excluded.push({ ...base, reason: 'no_points' });
    else eligible.push(c);
  }

  const shares = waterFill(eligible.map((c) => c.points), pool, cap);
  const rows: AllocationRow[] = eligible
    .map((c, i) => {
      const amount = floorTo(shares[i], decimals);
      const launchAmount = floorTo((amount * launchPct) / 100, decimals);
      const vestedAmount = floorTo(amount - launchAmount, decimals);
      return {
        wallet: c.wallet as string,
        userId: c.userId,
        points: c.points,
        humanScore: c.humanScore,
        amount,
        capped: shares[i] >= cap - 1e-9,
        launchAmount,
        vestedAmount,
        vestWeeks,
        weeklyAmount: vestWeeks > 0 ? floorTo(vestedAmount / vestWeeks, decimals) : vestedAmount,
      };
    })
    .sort((a, b) => b.amount - a.amount || a.userId - b.userId);

  const allocated = floorTo(rows.reduce((a, r) => a + r.amount, 0), decimals);
  return {
    rows,
    excluded,
    summary: {
      supply,
      poolPct,
      pool,
      capPct,
      capPerWallet: cap,
      threshold,
      candidates: candidates.length,
      eligible: rows.length,
      capped: rows.filter((r) => r.capped).length,
      allocated,
      unallocated: floorTo(pool - allocated, Math.max(decimals, 6)),
      launchPct,
      vestWeeks,
      launchUnlock: floorTo(rows.reduce((a, r) => a + r.launchAmount, 0), decimals),
      note: `Review only. No tokens are sent. Suggested schedule: ${launchPct}% of each allocation at launch (after liquidity is deep), the rest in ${vestWeeks} equal weekly unlocks.`,
    },
  };
}

export function toCsv(rows: AllocationRow[]): string {
  const head = 'wallet,user_id,points,human_score,amount,capped,launch_amount,vested_amount,vest_weeks,weekly_amount';
  const lines = rows.map((r) =>
    [r.wallet, r.userId, r.points, r.humanScore, r.amount, r.capped, r.launchAmount, r.vestedAmount, r.vestWeeks, r.weeklyAmount].join(','),
  );
  return [head, ...lines].join('\n') + '\n';
}
