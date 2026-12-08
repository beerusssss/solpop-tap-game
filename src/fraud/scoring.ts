/**
 * Human-likeness scoring for airdrop eligibility. Pure functions, no I/O.
 * The score never blocks play; it is only used when building an airdrop snapshot.
 */

export interface TapBatch {
  atMs: number;
  taps: number; // taps the client reported in this sync
  accepted: number; // taps the server accepted
}

export interface ScoreInput {
  now: number;
  batches: TapBatch[]; // any order; sorted internally
  isPremium: boolean | null;
  languageCode: string | null;
  username: string | null;
  userId: number;
  devicePeers: number; // other accounts seen on the same device fingerprint
  ipPeers: number; // other accounts seen on the same IP
  walletPeers: number; // other accounts that linked the same wallet
}

export interface ScoreResult {
  humanScore: number; // 0-100
  flags: string[];
  stats: ScoreStats;
}

export interface ScoreStats {
  tapBatches: number;
  totalTaps: number;
  medianTps: number;
  tapCv: number | null;
  gapCv: number | null;
  droppedRatio: number;
  longestSessionMin: number;
  longestNonstopMin: number;
  activeHours7d: number;
}

export const SCORE_BASE = 80;
export const SESSION_GAP_MS = 5 * 60 * 1000;
export const NONSTOP_GAP_MS = 10 * 1000;
/** Telegram ids above this were issued roughly from 2024 on (heuristic only). */
export const NEW_ACCOUNT_ID = 7_000_000_000;

export const PENALTY: Record<string, number> = {
  low_activity: 25,
  high_tps: 25,
  robotic_rhythm: 30,
  metronome_timing: 15,
  marathon_session: 20,
  impossible_streak: 20,
  round_the_clock: 20,
  rate_limited: 15,
  new_account: 10,
  no_username: 5,
  no_language: 5,
  shared_device: 35,
  shared_ip: 10,
  shared_wallet: 40,
};
export const PREMIUM_BONUS = 10;

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function coefficientOfVariation(values: number[]): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (mean <= 0) return null;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance) / mean;
}

export function computeStats(batchesIn: TapBatch[], now: number): ScoreStats {
  const batches = batchesIn.filter((b) => b.taps > 0).sort((a, b) => a.atMs - b.atMs);
  const totalTaps = batches.reduce((a, b) => a + b.taps, 0);
  const dropped = batches.reduce((a, b) => a + Math.max(0, b.taps - b.accepted), 0);

  const gaps: number[] = [];
  const tps: number[] = [];
  const tapsInWindow: number[] = [];
  let longestSession = 0;
  let longestNonstop = 0;
  let sessionStart = batches[0]?.atMs ?? 0;
  let nonstopStart = sessionStart;
  let nonstopTaps = batches[0]?.taps ?? 0;
  let longestNonstopTps = 0;
  for (let i = 1; i < batches.length; i++) {
    const gap = batches[i].atMs - batches[i - 1].atMs;
    if (gap > SESSION_GAP_MS) sessionStart = batches[i].atMs;
    longestSession = Math.max(longestSession, batches[i].atMs - sessionStart);
    if (gap > NONSTOP_GAP_MS) {
      nonstopStart = batches[i].atMs;
      nonstopTaps = 0;
    }
    nonstopTaps += batches[i].taps;
    const span = batches[i].atMs - nonstopStart;
    if (span > longestNonstop) {
      longestNonstop = span;
      longestNonstopTps = span > 0 ? nonstopTaps / (span / 1000) : 0;
    }
    if (gap > 0 && gap <= NONSTOP_GAP_MS) {
      gaps.push(gap);
      tps.push(batches[i].taps / (gap / 1000));
      tapsInWindow.push(batches[i].taps);
    }
  }

  const weekAgo = now - 7 * 24 * 3600 * 1000;
  const hours = new Set<number>();
  for (const b of batches) if (b.atMs >= weekAgo) hours.add(new Date(b.atMs).getUTCHours());

  return {
    tapBatches: batches.length,
    totalTaps,
    medianTps: Math.round(median(tps) * 100) / 100,
    tapCv: tapsInWindow.length >= 30 ? coefficientOfVariation(tapsInWindow) : null,
    gapCv: gaps.length >= 150 ? coefficientOfVariation(gaps) : null,
    droppedRatio: totalTaps > 0 ? dropped / totalTaps : 0,
    longestSessionMin: Math.round(longestSession / 60000),
    longestNonstopMin: longestNonstopTps >= 8 ? Math.round(longestNonstop / 60000) : 0,
    activeHours7d: hours.size,
  };
}

export function scoreUser(input: ScoreInput): ScoreResult {
  const stats = computeStats(input.batches, input.now);
  const flags: string[] = [];
  if (stats.tapBatches < 20) flags.push('low_activity');
  if (stats.medianTps > 12) flags.push('high_tps');
  if (stats.tapCv !== null && stats.tapCv < 0.08) flags.push('robotic_rhythm');
  if (stats.gapCv !== null && stats.gapCv < 0.05) flags.push('metronome_timing');
  if (stats.longestSessionMin > 180) flags.push('marathon_session');
  if (stats.longestNonstopMin >= 10) flags.push('impossible_streak');
  if (stats.activeHours7d >= 20) flags.push('round_the_clock');
  if (stats.totalTaps > 500 && stats.droppedRatio > 0.3) flags.push('rate_limited');
  if (input.userId > NEW_ACCOUNT_ID) flags.push('new_account');
  if (!input.username) flags.push('no_username');
  if (!input.languageCode) flags.push('no_language');
  if (input.devicePeers >= 1) flags.push('shared_device');
  if (input.ipPeers >= 3) flags.push('shared_ip');
  if (input.walletPeers >= 1) flags.push('shared_wallet');

  let score = SCORE_BASE;
  for (const flag of flags) score -= PENALTY[flag] ?? 0;
  if (input.isPremium) {
    score += PREMIUM_BONUS;
    flags.push('premium');
  }
  return { humanScore: Math.max(0, Math.min(100, Math.round(score))), flags, stats };
}
