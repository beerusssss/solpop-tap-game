import { loadConfig, loadEnvFile } from './config.js';
import { openDatabase } from './db.js';
import { seedDemo } from './game/seed.js';
import { GameService } from './game/service.js';
import { createApp } from './http/server.js';
import { installMenuButton, lookupUsername, tgCall } from './telegram/bot.js';

loadEnvFile();
const config = loadConfig();
const db = openDatabase(config.dbFile);
if (config.seedDemo) seedDemo(db);
const game = new GameService(db, config.rules);

let botUsername = config.botUsername;
if (!botUsername && config.token) {
  try {
    botUsername = await lookupUsername(config.token);
  } catch (error) {
    console.warn(`Could not resolve bot username: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}

const server = createApp({ config, db, game, botUsername });
server.listen(config.port, () => {
  console.log(`SolPop listening on http://127.0.0.1:${config.port}`);
  console.log(`Dev preview: ${config.devMode ? 'on' : 'off'}`);
  console.log(`Adsgram: ${config.adsgramBlockId ? 'on' : 'off (set ADSGRAM_BLOCK_ID to show rewarded ads)'}`);
  if (config.adsgramBlockId) {
    const host = config.publicUrl || `http://127.0.0.1:${config.port}`;
    console.log('Paste this Reward URL into the Adsgram block (Reward URL field):');
    console.log(`${host}/api/ads/reward?userid=[userId]&token=${config.rewardSecret}`);
    console.log(`Interstitials: ${config.adsgramInterstitialBlockId && config.interstitialMinutes > 0 ? `every ${config.interstitialMinutes} min` : 'off'}`);
    console.log(`Client-side ad rewards: ${config.allowClientAdReward ? 'ON (insecure)' : 'off'}`);
  }
  if (!config.token) console.log('TELEGRAM_BOT_TOKEN is empty. Real Mini App logins will be rejected.');
  else {
    const valid = /^\d{5,15}:[A-Za-z0-9_-]{30,}$/.test(config.token);
    console.log(`Bot token: ${valid ? `bot id ${config.token.split(':')[0]}, format ok` : `format INVALID (length ${config.token.length}; expected <digits>:<secret> from BotFather)`}, username ${botUsername || 'unresolved'}`);
  }
});

if (config.token && config.webAppUrl) {
  installMenuButton(config.token, config.webAppUrl).catch((error) => {
    console.warn(`Menu button was not updated: ${error instanceof Error ? error.message : 'unknown error'}`);
  });
}

if (config.token && config.webhookUrl) {
  tgCall(config.token, 'setWebhook', {
    url: `${config.webhookUrl}/telegram/webhook`,
    secret_token: config.webhookSecret || undefined,
    allowed_updates: ['message'],
    drop_pending_updates: false,
  }).then(() => {
    console.log(`Webhook set to ${config.webhookUrl}/telegram/webhook`);
  }).catch((error) => {
    console.warn(`Webhook was not set: ${error instanceof Error ? error.message : 'unknown error'}`);
  });
}

function shutdown() {
  server.close();
  try {
    db.close();
  } catch {
    /* already closed */
  }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
