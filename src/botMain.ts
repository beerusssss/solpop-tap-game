import { loadConfig, loadEnvFile } from './config.js';
import { handleUpdate, installMenuButton, tgCall } from './telegram/bot.js';

loadEnvFile();
const config = loadConfig();
if (!config.token) {
  console.error('TELEGRAM_BOT_TOKEN is required to run the bot.');
  process.exit(1);
}
if (!config.webAppUrl) {
  console.error('WEBAPP_URL is required so the Play now button can open the Mini App.');
  process.exit(1);
}

await tgCall(config.token, 'deleteWebhook', { drop_pending_updates: false });
await installMenuButton(config.token, config.webAppUrl);
console.log('Chat menu button set to Play now.');
console.log('Long polling for /start and /play. Stop this process if you use WEBHOOK_URL on the server instead.');

let offset = 0;
let stopped = false;
process.on('SIGINT', () => {
  stopped = true;
});
process.on('SIGTERM', () => {
  stopped = true;
});

while (!stopped) {
  try {
    const updates = (await tgCall(config.token, 'getUpdates', {
      offset,
      timeout: 50,
      allowed_updates: ['message'],
    })) as { update_id: number; message?: { text?: string; chat?: { id?: number } } }[];
    for (const update of updates) {
      offset = update.update_id + 1;
      try {
        await handleUpdate(update, config.token, config.webAppUrl);
      } catch (error) {
        console.warn(`Update failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
    }
  } catch (error) {
    console.warn(`getUpdates failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
