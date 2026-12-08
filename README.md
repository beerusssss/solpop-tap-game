# SolPop

SolPop is a Telegram Mini App tap game in the spirit of Notcoin or Hamster Kombat, with a dark neon look. You tap a coin, spend energy, buy boosts, keep a daily streak, invite friends, and climb a leaderboard.

**Points and a possible airdrop.** Points are in-game points. They may be considered for a possible future community airdrop, with no guarantee and no fixed value. The app says this on every screen and in the bot's `/start` reply.

## What you get

- A big coin that counts every finger (multi-touch). Each tap shows a floating `+N` and calls `Telegram.WebApp.HapticFeedback` when Telegram is available.
- Energy (1,000 to start). One tap spends 1 energy and pays your tap power. Energy refills over time.
- Boosts with prices that climb every level: tap power (+1 per tap), energy tank (+500 max), recharge (+0.5 energy/sec), auto miner (+120 points/hour).
- Offline auto miner, capped at **3 hours**.
- Daily login streak (7 reward steps, then the top reward repeats). Missing a UTC day resets the streak.
- Leaderboard of the top 50 by lifetime points, plus your own rank. Buying boosts does not lower your rank.
- Referrals. The invite link is `https://t.me/<bot>?startapp=ref_<userId>`. When a new player opens it, both of you get 5,000 points once.
- Levels from lifetime points: Bronze, Silver, Gold, Platinum, Diamond, Master, Grandmaster, Legend.
- Optional [Adsgram](https://adsgram.ai) rewarded ads: refill energy, double offline income for 1 hour, or a bonus point drop. Hidden when `ADSGRAM_BLOCK_ID` is empty.

The browser client plays taps immediately, batches them, and syncs about every 2 seconds. The server is the authority: it checks Telegram `initData` on every API call, refills energy itself, and drops taps that exceed energy or the taps-per-second cap.

## Requirements

- Node.js 22.5 or newer (the server uses the built-in `node:sqlite` module)
- A Telegram bot from [@BotFather](https://t.me/BotFather)
- A public HTTPS URL when you want the real Mini App (Telegram will not open plain HTTP)

## One-command start

From a clean checkout, on a normal Linux box:

```bash
bash scripts/up.sh
```

That runs `npm install`, `npm run build`, and `npm start`. The same thing as separate steps:

```bash
npm install
npm run build
npm start
```

`PORT` chooses the port (default `8080`). A `.env` file in the project directory is read on startup. Variables already set in the environment win over `.env`.

Open `http://127.0.0.1:8080` only after you set `DEV_MODE=true` (see below). Without Telegram, and with dev mode off, the API answers 401.

### Environment

Copy the sample and edit it:

```bash
cp .env.example .env
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | HTTP port |
| `DATA_DIR` | `./data` | SQLite file `solpop.sqlite` lives here |
| `DEV_MODE` | `false` | Browser preview login. **Do not enable on a public server.** |
| `SEED_DEMO` | `false` | Fake leaderboard plus a rich Alex profile (id `10001`). Local demos only. Restarting resets those rows. |
| `TELEGRAM_BOT_TOKEN` | empty | Bot token from BotFather. Required for real players. |
| `WEBAPP_URL` | empty | Public HTTPS origin of this server, no path |
| `BOT_USERNAME` | empty | Used in invite links. Filled from `getMe` when the token is set. |
| `INITDATA_MAX_AGE_SEC` | `604800` | How long `initData` stays valid (7 days) |
| `MAX_TAPS_PER_SEC` | `20` | Sustained taps the server will accept. A burst of 3× this is allowed, then the bucket refills. |
| `WEBHOOK_URL` | empty | If set, the server registers a Telegram webhook. Leave empty to use long polling. |
| `TELEGRAM_WEBHOOK_SECRET` | empty | Checked against `X-Telegram-Bot-Api-Secret-Token` |
| `ADSGRAM_BLOCK_ID` | empty | Rewarded block id. Empty hides the ad feature. |
| `ADSGRAM_INTERSTITIAL_BLOCK_ID` | empty | Interstitial block id (`int-…`). |
| `INTERSTITIAL_INTERVAL_MIN` | `0` | Minutes between interstitials. `0` is off. |
| `ADSGRAM_REWARD_SECRET` | empty | Secret in the reward URL. Generated into `DATA_DIR` if a block id is set and this is empty. |
| `REWARD_ADS_PER_DAY` | `20` | Successful rewarded ads per user per UTC day |
| `ALLOW_CLIENT_AD_REWARD` | `false` | If `true`, the client can claim a reward after `show()` resolves, without Adsgram's server callback. Leave this **false**. |
| `PUBLIC_URL` | `WEBAPP_URL` | Host printed in the reward URL at startup |

## Browser preview (no Telegram)

```bash
DEV_MODE=true SEED_DEMO=true BOT_USERNAME=SolPopBot npm start
```

Or put those in `.env`, then `bash scripts/up.sh`.

The page signs in as **Alex** (Telegram-style id `10001`) when `SEED_DEMO=true`. A small Preview chip shows that this is not a Telegram session. Dev logins send `Authorization: dev <id>` and are rejected unless `DEV_MODE=true`. The server never trusts a user id from the request body.

Hot reload while you work on the UI:

```bash
# terminal 1
npm run dev
# terminal 2
npm run dev:web
```

Then open `http://127.0.0.1:5173`. The Vite server proxies `/api` to port 8080.

## Docker

```bash
docker build -t solpop .
docker run --rm -p 8080:8080 \
  -e DEV_MODE=true \
  -e PORT=8080 \
  -v solpop-data:/data \
  solpop
```

Add `-e TELEGRAM_BOT_TOKEN=… -e WEBAPP_URL=https://…` for a real bot. The database is `/data/solpop.sqlite`.

## HTTPS with a Cloudflare tunnel

Telegram Mini Apps must be HTTPS. [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) can do that without opening a port:

```bash
# server already listening on 8080
cloudflared tunnel --url http://127.0.0.1:8080
```

Copy the `https://….trycloudflare.com` URL into:

- `WEBAPP_URL` and `PUBLIC_URL` (restart the server)
- BotFather, as the Mini App URL
- Adsgram, as the app URL and as the host of the reward URL

A quick tunnel URL changes every run. For something stable, create a named Cloudflare tunnel and point a hostname at `http://127.0.0.1:8080`.

## Register the bot in BotFather

1. Open [@BotFather](https://t.me/BotFather) and send `/newbot`. Save the token as `TELEGRAM_BOT_TOKEN`.
2. Send `/mybots`, pick the bot, **Bot Settings → Configure Mini App** (wording can be "Main App"). Enable it and set the URL to your HTTPS origin (`WEBAPP_URL`).
   This is what makes `https://t.me/<bot>?startapp=ref_<userId>` open the game. That link is the **main** Mini App link, not a named `/appname` link.
3. Put the same origin in `WEBAPP_URL` and restart.
4. Start the bot process (next section) so the menu button and `/start` reply are installed.

You can also use `/newapp` if you want a separate named Mini App. SolPop's invite links use the main Mini App form above.

## The bot: long polling or webhook

The game server and the bot are separate jobs, except for webhooks (the server receives those itself).

Both modes:

- call `setChatMenuButton` so the chat menu opens the Mini App with the label **Play now**
- answer `/start` and `/play` with a short English message and an inline `web_app` button, also labeled **Play now**

### Long polling

Leave `WEBHOOK_URL` empty. In a second terminal:

```bash
npm run build   # once, if you have not built yet
npm run bot
```

`npm run bot` uses `tsx`. After a build you can run `node dist/botMain.js` instead. The process calls `deleteWebhook` and then `getUpdates`. Do not run it at the same time as a webhook.

### Webhook

Set:

```bash
WEBHOOK_URL=https://your-host.example
TELEGRAM_WEBHOOK_SECRET=some-long-random-string
TELEGRAM_BOT_TOKEN=...
WEBAPP_URL=https://your-host.example
```

Start only the web server (`npm start`). On boot it calls `setWebhook` to `https://your-host.example/telegram/webhook` and checks the secret header. Do not also run `npm run bot`.

## Adsgram

Ads are optional. With `ADSGRAM_BLOCK_ID` unset, the Earn screen does not show ad buttons.

1. Create a publisher account at [https://partner.adsgram.ai](https://partner.adsgram.ai).
2. Add a platform of type Telegram Mini App and set its URL to your HTTPS Mini App URL.
3. Open the platform and add a block (`+ Block`). Choose type **Reward**. Copy the block id (digits, for example `12345`) into `ADSGRAM_BLOCK_ID`.
4. In that block's **Reward URL** field, paste the URL printed when the server starts:

   ```text
   https://<your-https-host>/api/ads/reward?userid=[userId]&token=<ADSGRAM_REWARD_SECRET>
   ```

   Adsgram replaces `[userId]` with the viewer's Telegram id and sends an HTTPS **GET**. The server checks the token, finds that user's pending "Watch ad" session (it expires after 10 minutes), grants the reward **once**, and rejects a replay. A callback with no pending session does nothing. Set `ADSGRAM_REWARD_SECRET` yourself, or let the server create one and store it in `DATA_DIR/adsgram-reward-secret.txt`. The startup log prints the full URL.

   Adsgram documents this callback for publishers with large traffic (they mention it in the context of apps past about 50k daily users) and does **not** call it for debug impressions. Rewards in this game still wait for that GET unless you explicitly set `ALLOW_CLIENT_AD_REWARD=true`. Leave that flag false on any server you care about: a modified client could claim rewards without watching an ad.

5. Optional interstitial: create a second block of type **Interstitial** (the id looks like `int-123`), set `ADSGRAM_INTERSTITIAL_BLOCK_ID`, and set `INTERSTITIAL_INTERVAL_MIN` to something like `5`. `0` (the default) never shows one. Interstitials pay nothing.
6. Restart the server. The client loads `https://sad.adsgram.ai/js/sad.min.js` and calls `Adsgram.init({ blockId }).show()`.

Rewarded buttons:

| Button | Server reward |
| --- | --- |
| Full tank | Energy set to the current maximum |
| Double miner | Offline (and online passive) income ×2 for 1 hour. Another view extends the timer. |
| Point drop | `2,500 + 200 × tap power` points |

The cap (`REWARD_ADS_PER_DAY`, default 20) counts successful grants per UTC day, not taps on the button.

## Airdrop readiness (review only)

- **Human score.** Every sync logs a tap batch (`tap_batches`). Telegram signals from the signed `initData` (`is_premium`, `language_code`) and salted hashes of IP, user agent and Telegram platform go to `user_meta` and `fingerprints`. `src/fraud/scoring.ts` turns these into `humanScore` 0-100 plus `flags` in `risk_scores`: `low_activity`, `high_tps`, `robotic_rhythm`, `metronome_timing`, `marathon_session`, `impossible_streak`, `round_the_clock`, `rate_limited`, `new_account`, `no_username`, `no_language`, `shared_device`, `shared_ip`, `shared_wallet`, and a `premium` bonus. Scores refresh at most every 10 minutes per player. They never block play.
- **Wallet.** The Earn screen has a Solana wallet card. `POST /api/wallet {address}` takes a base58 key that decodes to 32 bytes, and `DELETE /api/wallet` unlinks it. Each player has one wallet. A wallet used by more than one account is flagged and excluded.
- **Snapshot.** `npm run airdrop:snapshot -- --supply 1000000000 [--threshold 60] [--launch-pct 25] [--vest-weeks 3] [--decimals 0] [--db path] [--out dir]` re-scores everyone. It then writes CSV and JSON files plus a printed summary:
  - The pool is exactly 5% of supply, split pro rata by lifetime points.
  - Eligible players have `humanScore >= threshold` and a wallet.
  - Each wallet is capped at 0.05% of supply, and any excess is redistributed pro rata.
  - The output includes a vesting plan with the launch unlock and weekly unlocks.
  - **It never sends tokens.**
- Set `FINGERPRINT_SALT` to a long random value in production.
- Keep the database on a persistent disk before real players join.

## Tests

```bash
npm test
```

Covers Telegram `initData` HMAC verification (including a tampered user id and an expired `auth_date`) and the tap / energy rules: energy cost, tap-power payout, the per-second bucket, regen, the 3-hour offline cap, boost doubling, upgrade prices, the daily streak, referral bonuses, and one-time Adsgram rewards.

## Anti-cheat, briefly

- Every `/api/*` call except the Adsgram reward GET requires `Authorization: tma <initData>`. The user id is taken from the signed payload only.
- The reward GET requires `token` to match `ADSGRAM_REWARD_SECRET` and a pending session for that user id. The session is marked granted inside a transaction so a second call cannot pay again.
- Taps in a sync are an integer. The server refills a token bucket (`MAX_TAPS_PER_SEC`, burst 3 seconds) and will not spend energy the player does not have.
- `DEV_MODE` is a local switch. It is not a player-facing login.

## Layout

- `src/` — HTTP server, SQLite, game rules, bot
- `web/` — Vite Mini App (static files land in `dist/web`)
- `src/botMain.ts` — long-polling bot
- `test/` — initData, rules, and API tests

The server has no runtime npm dependencies. Production is `node dist/index.js`.
