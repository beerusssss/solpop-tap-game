import { describe, expect, it } from 'vitest';
import { coefficientOfVariation, scoreUser, type ScoreInput, type TapBatch } from '../src/fraud/scoring.js';

const H = 3600_000;
const NOW = Date.UTC(2026, 11, 8, 12);

function base(batches: TapBatch[], extra: Partial<ScoreInput> = {}): ScoreInput {
  return {
    now: NOW,
    userId: 123_456_789,
    batches,
    isPremium: false,
    languageCode: 'en',
    username: 'alice',
    devicePeers: 0,
    ipPeers: 0,
    walletPeers: 0,
    ...extra,
  };
}

/** Human-ish: a few short sessions per day, irregular taps per 2s batch, pauses. */
function humanBatches(): TapBatch[] {
  const out: TapBatch[] = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let day = 0; day < 5; day++) {
    for (const hour of [8, 13, 21]) {
      let t = NOW - (day + 1) * 24 * H + hour * H;
      for (let i = 0; i < 40; i++) {
        const taps = 4 + Math.floor(rnd() * 12);
        out.push({ atMs: t, taps, accepted: taps });
        t += 1800 + Math.floor(rnd() * 900) + (rnd() < 0.1 ? 15_000 : 0);
      }
    }
  }
  return out;
}

/** Bot-ish: exactly 20 taps every 2000 ms for 6 hours straight. */
function botBatches(): TapBatch[] {
  const out: TapBatch[] = [];
  const start = NOW - 6 * H;
  for (let t = start; t < NOW; t += 2000) out.push({ atMs: t, taps: 20, accepted: 20 });
  return out;
}

describe('humanScore', () => {
  it('scores a normal manual player high with no behaviour flags', () => {
    const r = scoreUser(base(humanBatches()));
    expect(r.flags).toEqual([]);
    expect(r.humanScore).toBe(80);
  });

  it('gives a premium bonus and caps at 100', () => {
    const r = scoreUser(base(humanBatches(), { isPremium: true }));
    expect(r.humanScore).toBe(90);
    expect(r.flags).toContain('premium');
  });

  it('flags a metronome auto-clicker', () => {
    const r = scoreUser(base(botBatches()));
    expect(r.flags).toEqual(expect.arrayContaining(['robotic_rhythm', 'metronome_timing', 'marathon_session', 'impossible_streak']));
    expect(r.humanScore).toBe(0);
  });

  it('flags too few taps as low activity', () => {
    const r = scoreUser(base(humanBatches().slice(0, 5)));
    expect(r.flags).toContain('low_activity');
    expect(r.humanScore).toBe(55);
  });

  it('flags shared device, IP and wallet clusters', () => {
    const r = scoreUser(base(humanBatches(), { devicePeers: 2, ipPeers: 5, walletPeers: 1 }));
    expect(r.flags).toEqual(expect.arrayContaining(['shared_device', 'shared_ip', 'shared_wallet']));
    expect(r.humanScore).toBe(0);
  });

  it('applies Telegram account heuristics', () => {
    const r = scoreUser(base(humanBatches(), { userId: 7_500_000_000, username: null, languageCode: null }));
    expect(r.flags).toEqual(['new_account', 'no_username', 'no_language']);
    expect(r.humanScore).toBe(60);
  });

  it('flags round-the-clock activity and heavy rate limiting', () => {
    const batches: TapBatch[] = [];
    for (let h = 0; h < 24; h++) {
      for (let i = 0; i < 3; i++) {
        const taps = 30 + i * 7;
        batches.push({ atMs: NOW - 2 * 24 * H + h * H + i * 2500, taps, accepted: Math.floor(taps / 3) });
      }
    }
    const r = scoreUser(base(batches));
    expect(r.flags).toEqual(expect.arrayContaining(['round_the_clock', 'rate_limited', 'high_tps']));
  });

  it('computes coefficient of variation', () => {
    expect(coefficientOfVariation([5, 5, 5])).toBe(0);
    expect(coefficientOfVariation([1])).toBeNull();
    expect(coefficientOfVariation([2, 4])).toBeCloseTo(1 / 3);
  });
});
