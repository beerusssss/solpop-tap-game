import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db.js';
import { DEFAULT_RULES } from '../src/game/logic.js';
import { GameService } from '../src/game/service.js';
import { createApp } from '../src/http/server.js';
import { isSolanaAddress } from '../src/wallet/solana.js';
import type { Config } from '../src/config.js';

describe('isSolanaAddress', () => {
  it('accepts real 32-byte base58 keys', () => {
    expect(isSolanaAddress('11111111111111111111111111111111')).toBe(true); // system program
    expect(isSolanaAddress('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')).toBe(true);
    expect(isSolanaAddress('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')).toBe(true);
  });
  it('rejects bad characters, wrong lengths and non-strings', () => {
    expect(isSolanaAddress('0xabc')).toBe(false);
    expect(isSolanaAddress('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1O')).toBe(false); // O not in alphabet
    expect(isSolanaAddress('abc')).toBe(false);
    expect(isSolanaAddress('zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz')).toBe(false); // > 32 bytes
    expect(isSolanaAddress(42)).toBe(false);
  });
});

describe('wallet API + risk tables', () => {
  it('links a wallet, flags the same wallet on two accounts, and records tap batches', async () => {
    const cfg = {
      port: 0, token: '', webAppUrl: '', botUsername: '', devMode: true, dataDir: '/tmp', dbFile: ':memory:',
      initDataMaxAge: 86_400, adsgramBlockId: '', adsgramInterstitialBlockId: '', rewardSecret: '', interstitialMinutes: 0,
      allowClientAdReward: false, seedDemo: false, publicUrl: '', webhookUrl: '', webhookSecret: '', rules: DEFAULT_RULES,
    } as Config;
    const db = openDatabase(':memory:');
    const server = createApp({ config: cfg, db, game: new GameService(db, cfg.rules), botUsername: '', webRoot: '/tmp/none' });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const as = (id: number) => ({ authorization: `dev ${id}`, 'content-type': 'application/json', 'x-tg-platform': 'ios' });
    const addr = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    try {
      const bad = await fetch(`${base}/api/wallet`, { method: 'POST', headers: as(1), body: JSON.stringify({ address: 'nope' }) });
      expect(bad.status).toBe(400);
      const ok = await fetch(`${base}/api/wallet`, { method: 'POST', headers: as(1), body: JSON.stringify({ address: addr }) });
      expect(ok.status).toBe(200);
      expect((await ok.json()).user.wallet).toBe(addr);
      await fetch(`${base}/api/wallet`, { method: 'POST', headers: as(2), body: JSON.stringify({ address: addr }) });
      await fetch(`${base}/api/sync`, { method: 'POST', headers: as(1), body: JSON.stringify({ taps: 5 }) });

      const risk = db.prepare('SELECT flags FROM risk_scores WHERE user_id = 2').get() as { flags: string };
      expect(JSON.parse(risk.flags)).toEqual(expect.arrayContaining(['shared_wallet', 'shared_device']));
      const batches = db.prepare('SELECT COUNT(*) AS n FROM tap_batches WHERE user_id = 1').get() as { n: number };
      expect(Number(batches.n)).toBe(1);
      const prints = db.prepare("SELECT COUNT(*) AS n FROM fingerprints WHERE kind = 'ip'").get() as { n: number };
      expect(Number(prints.n)).toBe(2);

      const del = await fetch(`${base}/api/wallet`, { method: 'DELETE', headers: as(1) });
      expect((await del.json()).user.wallet).toBeNull();
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
