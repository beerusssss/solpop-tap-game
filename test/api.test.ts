import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { signInitData } from '../src/auth/initData.js';
import type { Config } from '../src/config.js';
import { openDatabase } from '../src/db.js';
import { DEFAULT_RULES } from '../src/game/logic.js';
import { GameService } from '../src/game/service.js';
import { createApp } from '../src/http/server.js';

const TOKEN = '999:TOKEN';

function config(overrides: Partial<Config> = {}): Config {
  return {
    port: 0,
    token: TOKEN,
    webAppUrl: 'https://example.test',
    botUsername: 'SolPopBot',
    devMode: true,
    dataDir: '/tmp',
    dbFile: ':memory:',
    initDataMaxAge: 86_400,
    adsgramBlockId: '12345',
    adsgramInterstitialBlockId: '',
    rewardSecret: 's3cret',
    interstitialMinutes: 0,
    allowClientAdReward: false,
    seedDemo: false,
    publicUrl: 'https://example.test',
    webhookUrl: '',
    webhookSecret: '',
    rules: DEFAULT_RULES,
    ...overrides,
  };
}

const open: Server[] = [];

async function start(cfg = config()) {
  const db = openDatabase(':memory:');
  const game = new GameService(db, cfg.rules);
  const server = createApp({ config: cfg, db, game, botUsername: cfg.botUsername, webRoot: '/tmp/solpop-no-ui' });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  open.push(server);
  const port = (server.address() as AddressInfo).port;
  return { port, db };
}

afterEach(async () => {
  await Promise.all(open.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

describe('HTTP API', () => {
  it('rejects missing and tampered initData and trusts the signed user id', async () => {
    const { port } = await start();
    const base = `http://127.0.0.1:${port}`;
    const anon = await fetch(`${base}/api/me`);
    expect(anon.status).toBe(401);

    const now = Math.floor(Date.now() / 1000);
    const good = signInitData(
      {
        auth_date: String(now),
        user: JSON.stringify({ id: 77, first_name: 'An' }),
      },
      TOKEN,
    );
    const ok = await fetch(`${base}/api/me`, { headers: { authorization: `tma ${good}` } });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { user: { id: number; coins: number } };
    expect(body.user.id).toBe(77);

    const params = new URLSearchParams(good);
    params.set('user', JSON.stringify({ id: 78, first_name: 'An' }));
    const tampered = await fetch(`${base}/api/me`, { headers: { authorization: `tma ${params.toString()}` } });
    expect(tampered.status).toBe(401);
  });

  it('caps a tap batch by energy and the server bucket', async () => {
    const { port } = await start();
    const base = `http://127.0.0.1:${port}`;
    const headers = { authorization: 'dev 42', 'content-type': 'application/json', 'x-dev-name': 'Sam' };
    const first = await fetch(`${base}/api/sync`, { method: 'POST', headers, body: JSON.stringify({ taps: 5, id: 999 }) });
    expect(first.status).toBe(200);
    const modest = (await first.json()) as { acceptedTaps: number; user: { id: number; coins: number; energy: number } };
    expect(modest.user.id).toBe(42);
    expect(modest.acceptedTaps).toBe(5);
    expect(modest.user.coins).toBe(5);
    expect(modest.user.energy).toBe(995);

    const flooded = await fetch(`${base}/api/sync`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ taps: 10_000 }),
    });
    const burst = (await flooded.json()) as { acceptedTaps: number; user: { coins: number } };
    expect(burst.acceptedTaps).toBeLessThanOrEqual(DEFAULT_RULES.tapBucket);
    expect(burst.user.coins).toBe(5 + burst.acceptedTaps);
    expect(burst.acceptedTaps).toBeGreaterThan(0);
    expect(burst.acceptedTaps).toBeLessThan(10_000);
  });

  it('grants a reward from the Adsgram callback once and blocks the client fallback', async () => {
    const { port } = await start();
    const base = `http://127.0.0.1:${port}`;
    const headers = { authorization: 'dev 5', 'content-type': 'application/json' };
    const started = await fetch(`${base}/api/ads/start`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ type: 'coins' }),
    });
    expect(started.status).toBe(200);
    const bad = await fetch(`${base}/api/ads/reward?userid=5&token=nope`);
    expect(bad.status).toBe(403);
    const granted = await fetch(`${base}/api/ads/reward?userid=5&token=s3cret`);
    expect(granted.status).toBe(200);
    const replay = await fetch(`${base}/api/ads/reward?userid=5&token=s3cret`);
    expect(replay.status).toBe(409);
    const me = await fetch(`${base}/api/me`, { headers });
    const body = (await me.json()) as { user: { coins: number; adsToday: number } };
    expect(body.user.coins).toBe(DEFAULT_RULES.bonusCoinsBase + 200);
    expect(body.user.adsToday).toBe(1);

    const client = await fetch(`${base}/api/ads/client-reward`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ claimId: 'not-allowed' }),
    });
    expect(client.status).toBe(403);
  });
});
