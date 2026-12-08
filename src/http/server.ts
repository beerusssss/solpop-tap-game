import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { verifyInitData } from '../auth/initData.js';
import { safeEqualString } from '../auth/secret.js';
import type { Config } from '../config.js';
import { isRewardType, isUpgradeId } from '../game/logic.js';
import type { GameService, Identity } from '../game/service.js';
import { presentConfig, presentLeaderboard, presentUser } from '../game/view.js';
import { HttpError, readJson } from './body.js';
import { handleUpdate } from '../telegram/bot.js';
import { RiskStore, type RequestSignals } from '../fraud/store.js';
import { isSolanaAddress } from '../wallet/solana.js';
import crypto from 'node:crypto';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

export interface AppDeps {
  config: Config;
  db: DatabaseSync;
  game: GameService;
  botUsername: string;
  webRoot?: string;
  risk?: RiskStore;
}

interface AuthResult {
  identity: Identity;
  signals: RequestSignals;
}

function headerValue(req: http.IncomingMessage, name: string): string | null {
  const v = req.headers[name];
  const s = (Array.isArray(v) ? v[0] : v)?.trim();
  return s ? s.slice(0, 300) : null;
}

/** Client IP: first X-Forwarded-For hop (Render/Cloudflare set it), else the socket address. */
function clientIp(req: http.IncomingMessage): string | null {
  const fwd = headerValue(req, 'x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim() || null;
  return req.socket.remoteAddress ?? null;
}

function riskStore(deps: AppDeps): RiskStore {
  if (!deps.risk) {
    const salt = process.env.FINGERPRINT_SALT?.trim() || crypto.createHash('sha256').update(`solpop-fp:${deps.config.token || 'dev'}`).digest('hex');
    deps.risk = new RiskStore(deps.db, salt);
  }
  return deps.risk;
}

function send(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    ...headers,
  });
  res.end(payload);
}

function authenticate(req: http.IncomingMessage, config: Config): AuthResult {
  const base = { ip: clientIp(req), userAgent: headerValue(req, 'user-agent'), platform: headerValue(req, 'x-tg-platform')?.slice(0, 32) ?? null };
  const header = req.headers.authorization || '';
  if (header.startsWith('tma ')) {
    if (!config.token) throw new HttpError(401, 'bot_token_missing');
    const verified = verifyInitData(header.slice(4).trim(), config.token, Math.floor(Date.now() / 1000), config.initDataMaxAge);
    if (!verified) throw new HttpError(401, 'bad_init_data');
    return {
      identity: {
        id: verified.user.id,
        firstName: verified.user.first_name,
        lastName: verified.user.last_name ?? null,
        username: verified.user.username ?? null,
        startParam: verified.startParam,
      },
      signals: { ...base, isPremium: verified.user.is_premium === true, languageCode: verified.user.language_code ?? null },
    };
  }
  if (config.devMode && header.startsWith('dev ')) {
    const id = Number(header.slice(4).trim());
    if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(401, 'bad_dev_user');
    const nameHeader = req.headers['x-dev-name'];
    const name = (Array.isArray(nameHeader) ? nameHeader[0] : nameHeader)?.trim() || 'Player';
    const startHeader = req.headers['x-dev-start'];
    const startParam = (Array.isArray(startHeader) ? startHeader[0] : startHeader)?.trim() || null;
    return { identity: { id, firstName: name.slice(0, 64), username: null, startParam }, signals: { ...base, isPremium: null, languageCode: null } };
  }
  throw new HttpError(401, 'unauthorized');
}

function envelope(deps: AppDeps, result: { user: import('../game/service.js').UserRecord; tick: { passiveGained: number; offlineMs: number }; acceptedTaps: number }, now: number) {
  return {
    user: { ...presentUser(result.user, deps.config, deps.botUsername, now), wallet: riskStore(deps).getWallet(result.user.id) },
    passiveGained: result.tick.passiveGained,
    offlineMs: result.tick.offlineMs,
    acceptedTaps: result.acceptedTaps,
    serverTime: now,
    config: presentConfig(deps.config),
  };
}

function resolveWebRoot(explicit?: string): string {
  if (explicit) return explicit;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.join(here, 'web'), path.join(here, '..', 'web'), path.join(here, '..', '..', 'dist', 'web')];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'index.html'))) return candidate;
  }
  return candidates[0];
}

async function serveStatic(res: http.ServerResponse, webRoot: string, pathname: string): Promise<void> {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(webRoot, rel);
  if (!file.startsWith(path.resolve(webRoot))) {
    send(res, 403, { error: 'forbidden' });
    return;
  }
  let target = file;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    if (path.extname(rel)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    target = path.join(webRoot, 'index.html');
  }
  if (!fs.existsSync(target)) {
    res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('UI is not built. Run npm run build.');
    return;
  }
  const ext = path.extname(target);
  const cache = ext === '.html' ? 'no-cache' : rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600';
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': cache,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  });
  fs.createReadStream(target).pipe(res);
}

export function createApp(deps: AppDeps): http.Server {
  const webRoot = resolveWebRoot(deps.webRoot);
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathName = url.pathname;
      if (req.method === 'GET' && pathName === '/health') {
        send(res, 200, { ok: true });
        return;
      }
      if (req.method === 'GET' && pathName === '/api/ads/reward') {
        await handleReward(deps, url, res);
        return;
      }
      if (req.method === 'POST' && pathName === '/telegram/webhook') {
        await handleWebhook(deps, req, res);
        return;
      }
      if (pathName.startsWith('/api/')) {
        await handleApi(deps, req, res, pathName);
        return;
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (req.method === 'HEAD') {
          res.writeHead(200);
          res.end();
          return;
        }
        await serveStatic(res, webRoot, pathName);
        return;
      }
      send(res, 405, { error: 'method_not_allowed' });
    } catch (error) {
      if (error instanceof HttpError) {
        send(res, error.status, { error: error.message });
        return;
      }
      console.error(error instanceof Error ? error.message : 'request failed');
      if (!res.headersSent) send(res, 500, { error: 'server_error' });
    }
  });
}

async function handleWebhook(deps: AppDeps, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (!deps.config.token) throw new HttpError(404, 'not_found');
  if (deps.config.webhookSecret) {
    const got = req.headers['x-telegram-bot-api-secret-token'];
    const value = Array.isArray(got) ? got[0] : got || '';
    if (!safeEqualString(value, deps.config.webhookSecret)) throw new HttpError(401, 'bad_webhook');
  }
  const update = (await readJson(req)) as { message?: { text?: string; chat?: { id?: number } } };
  await handleUpdate(update, deps.config.token, deps.config.webAppUrl);
  send(res, 200, { ok: true });
}

async function handleReward(deps: AppDeps, url: URL, res: http.ServerResponse): Promise<void> {
  if (!deps.config.rewardSecret) throw new HttpError(503, 'reward_not_configured');
  const token = url.searchParams.get('token') || '';
  if (!safeEqualString(token, deps.config.rewardSecret)) throw new HttpError(403, 'bad_token');
  const userId = Number(url.searchParams.get('userid') || url.searchParams.get('userId'));
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new HttpError(400, 'bad_user');
  const result = deps.game.confirmAd(userId, Date.now());
  if (!result.ok) {
    send(res, result.reason === 'cap' ? 429 : 409, { ok: false, reason: result.reason });
    return;
  }
  console.log(`adsgram reward granted type=${result.type}`);
  send(res, 200, { ok: true, type: result.type });
}

async function handleApi(deps: AppDeps, req: http.IncomingMessage, res: http.ServerResponse, pathName: string): Promise<void> {
  const { identity, signals } = authenticate(req, deps.config);
  const now = Date.now();
  const risk = riskStore(deps);
  const afterSync = (userId: number, taps: number, accepted: number) => {
    try {
      risk.recordSignals(userId, signals, now);
      risk.recordBatch(userId, taps, accepted, now);
      risk.maybeScore(userId, now);
      if (Math.random() < 0.002) risk.prune(now);
    } catch (error) {
      console.warn(`risk scoring failed: ${error instanceof Error ? error.message : 'unknown'}`);
    }
  };
  if (req.method === 'GET' && pathName === '/api/me') {
    const result = deps.game.sync(identity, 0, now);
    afterSync(identity.id, 0, 0);
    send(res, 200, envelope(deps, result, now));
    return;
  }
  if (req.method === 'POST' && pathName === '/api/wallet') {
    const body = (await readJson(req)) as { address?: unknown };
    const address = typeof body.address === 'string' ? body.address.trim() : '';
    if (!isSolanaAddress(address)) throw new HttpError(400, 'bad_address');
    const result = deps.game.sync(identity, 0, now);
    risk.setWallet(identity.id, address, now);
    afterSync(identity.id, 0, 0);
    risk.score(identity.id, now);
    send(res, 200, envelope(deps, result, now));
    return;
  }
  if (req.method === 'DELETE' && pathName === '/api/wallet') {
    const result = deps.game.sync(identity, 0, now);
    risk.removeWallet(identity.id);
    risk.score(identity.id, now);
    send(res, 200, envelope(deps, result, now));
    return;
  }
  if (req.method === 'POST' && pathName === '/api/sync') {
    const body = (await readJson(req)) as { taps?: unknown };
    const taps = body.taps == null ? 0 : body.taps;
    if (typeof taps !== 'number' || !Number.isInteger(taps) || taps < 0 || taps > 10_000) {
      throw new HttpError(400, 'bad_taps');
    }
    const result = deps.game.sync(identity, taps, now);
    afterSync(identity.id, taps, result.acceptedTaps);
    send(res, 200, envelope(deps, result, now));
    return;
  }
  if (req.method === 'POST' && pathName === '/api/upgrade') {
    const body = (await readJson(req)) as { id?: unknown };
    if (!isUpgradeId(body.id)) throw new HttpError(400, 'bad_upgrade');
    const result = deps.game.upgrade(identity, body.id, now);
    const status = result.result.ok ? 200 : 400;
    send(res, status, { ...envelope(deps, result, now), upgrade: result.result });
    return;
  }
  if (req.method === 'POST' && pathName === '/api/daily') {
    await readJson(req);
    const result = deps.game.daily(identity, now);
    const status = result.result.ok ? 200 : 400;
    send(res, status, { ...envelope(deps, result, now), daily: result.result });
    return;
  }
  if (req.method === 'GET' && pathName === '/api/leaderboard') {
    deps.game.sync(identity, 0, now);
    const board = deps.game.leaderboard(identity.id, 50);
    send(res, 200, presentLeaderboard(board.rows, board.me, board.rank));
    return;
  }
  if (req.method === 'POST' && pathName === '/api/ads/start') {
    if (!deps.config.adsgramBlockId) throw new HttpError(404, 'ads_disabled');
    const body = (await readJson(req)) as { type?: unknown };
    if (!isRewardType(body.type)) throw new HttpError(400, 'bad_reward');
    const started = deps.game.startAd(identity, body.type, now);
    if (!started.ok) throw new HttpError(started.reason === 'cap' ? 429 : 400, started.reason);
    send(res, 200, { claimId: started.claimId, expiresAt: started.expiresAt });
    return;
  }
  if (req.method === 'POST' && pathName === '/api/ads/client-reward') {
    if (!deps.config.allowClientAdReward) throw new HttpError(403, 'client_reward_disabled');
    const body = (await readJson(req)) as { claimId?: unknown };
    if (typeof body.claimId !== 'string' || body.claimId.length < 8) throw new HttpError(400, 'bad_claim');
    const result = deps.game.confirmAd(identity.id, now, body.claimId);
    if (!result.ok) throw new HttpError(result.reason === 'cap' ? 429 : 409, result.reason);
    const synced = deps.game.sync(identity, 0, now);
    send(res, 200, { ...envelope(deps, synced, now), reward: { type: result.type, coinsGained: result.coinsGained } });
    return;
  }
  throw new HttpError(404, 'not_found');
}
