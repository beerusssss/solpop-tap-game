/**
 * Admin-only airdrop snapshot. REVIEW ONLY: this script never sends tokens.
 *
 *   npm run airdrop:snapshot -- --supply 1000000000 [--threshold 60] [--launch-pct 25]
 *        [--vest-weeks 3] [--decimals 0] [--db ./data/solpop.sqlite] [--out ./airdrop-out]
 *
 * Pool is fixed at 5% of total supply; per-wallet cap is 0.05% of total supply.
 */
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../src/db.js';
import { RiskStore } from '../src/fraud/store.js';
import { allocate, toCsv, type Candidate } from '../src/airdrop/allocate.js';
import crypto from 'node:crypto';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function num(name: string, fallback?: number): number {
  const raw = arg(name);
  if (raw === undefined) {
    if (fallback === undefined) throw new Error(`--${name} is required`);
    return fallback;
  }
  const v = Number(raw.replace(/_/g, ''));
  if (!Number.isFinite(v) || v < 0) throw new Error(`--${name} must be a number`);
  return v;
}

const supply = num('supply');
if (supply <= 0) throw new Error('--supply must be > 0');
const threshold = num('threshold', Number(process.env.AIRDROP_MIN_SCORE || 60));
const launchPct = num('launch-pct', 25);
const vestWeeks = num('vest-weeks', 3);
const decimals = num('decimals', 0);
const dataDir = path.resolve(process.env.DATA_DIR?.trim() || 'data');
const dbFile = path.resolve(arg('db') || path.join(dataDir, 'solpop.sqlite'));
const outDir = path.resolve(arg('out') || 'airdrop-out');
if (!fs.existsSync(dbFile)) throw new Error(`database not found: ${dbFile}`);

const db = openDatabase(dbFile);
const salt = process.env.FINGERPRINT_SALT?.trim() || crypto.createHash('sha256').update(`solpop-fp:${process.env.TELEGRAM_BOT_TOKEN || 'dev'}`).digest('hex');
const risk = new RiskStore(db, salt);
const now = Date.now();
const scored = risk.scoreAll(now);

const rows = db
  .prepare(
    `SELECT u.id AS id, u.total_earned AS points, w.address AS wallet, r.human_score AS score, r.flags AS flags
     FROM users u LEFT JOIN wallets w ON w.user_id = u.id LEFT JOIN risk_scores r ON r.user_id = u.id`,
  )
  .all() as { id: number; points: number; wallet: string | null; score: number | null; flags: string | null }[];

const candidates: Candidate[] = rows.map((r) => ({
  userId: Number(r.id),
  wallet: r.wallet,
  points: Number(r.points),
  humanScore: Number(r.score ?? 0),
  flags: r.flags ? (JSON.parse(r.flags) as string[]) : [],
}));

const result = allocate(candidates, { supply, poolPct: 5, capPct: 0.05, threshold, launchPct, vestWeeks, decimals });
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
const csvFile = path.join(outDir, `airdrop-${stamp}.csv`);
const jsonFile = path.join(outDir, `airdrop-${stamp}.json`);
fs.writeFileSync(csvFile, toCsv(result.rows));
fs.writeFileSync(
  jsonFile,
  JSON.stringify({ generatedAt: new Date(now).toISOString(), reviewOnly: true, summary: result.summary, rows: result.rows, excluded: result.excluded }, null, 2),
);

const s = result.summary;
const reasons = result.excluded.reduce<Record<string, number>>((acc, e) => ((acc[e.reason] = (acc[e.reason] ?? 0) + 1), acc), {});
console.log('SolPop airdrop snapshot (REVIEW ONLY, nothing was sent)');
console.log(`players scored:     ${scored}`);
console.log(`total supply:       ${s.supply}`);
console.log(`pool (5%):          ${s.pool}`);
console.log(`cap per wallet:     ${s.capPerWallet} (0.05% of supply)`);
console.log(`min human score:    ${s.threshold}`);
console.log(`eligible wallets:   ${s.eligible} (capped: ${s.capped})`);
console.log(`allocated:          ${s.allocated}`);
console.log(`unallocated:        ${s.unallocated}`);
console.log(`unlock at launch:   ${s.launchUnlock} (${s.launchPct}%), rest over ${s.vestWeeks} weeks`);
console.log(`excluded:           ${JSON.stringify(reasons)}`);
console.log(`CSV:  ${csvFile}`);
console.log(`JSON: ${jsonFile}`);
db.close();
