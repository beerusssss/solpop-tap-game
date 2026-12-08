const API = 'https://api.telegram.org';

export async function tgCall(token: string, method: string, body: Record<string, unknown> = {}): Promise<unknown> {
  const response = await fetch(`${API}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json()) as { ok: boolean; description?: string; result?: unknown };
  if (!data.ok) {
    throw new Error(data.description || `Telegram ${method} failed`);
  }
  return data.result;
}

export async function installMenuButton(token: string, webAppUrl: string): Promise<void> {
  if (!token || !webAppUrl) return;
  await tgCall(token, 'setChatMenuButton', {
    menu_button: {
      type: 'web_app',
      text: 'Play now',
      web_app: { url: webAppUrl },
    },
  });
}

export async function lookupUsername(token: string): Promise<string> {
  if (!token) return '';
  const me = (await tgCall(token, 'getMe')) as { username?: string };
  return me.username || '';
}

export function commandName(text: string): string | null {
  const match = text.match(/^\/([a-zA-Z0-9_]+)(?:@\w+)?/);
  return match ? `/${match[1].toLowerCase()}` : null;
}

export function startReplyText(): string {
  return [
    'SolPop',
    '',
    'Tap the neon coin. Stack points. Climb the ranks.',
    '',
    'Points may be considered for a possible future community airdrop. No guarantee, no fixed value.',
  ].join('\n');
}

export async function replyPlay(token: string, chatId: number, webAppUrl: string): Promise<void> {
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text: startReplyText(),
  };
  if (webAppUrl) {
    payload.reply_markup = {
      inline_keyboard: [[{ text: 'Play now', web_app: { url: webAppUrl } }]],
    };
  } else {
    payload.text = `${startReplyText()}\n\nThe game URL is not configured yet.`;
  }
  await tgCall(token, 'sendMessage', payload);
}

export async function handleUpdate(
  update: { message?: { text?: string; chat?: { id?: number } } },
  token: string,
  webAppUrl: string,
): Promise<void> {
  const message = update.message;
  const text = message?.text;
  const chatId = message?.chat?.id;
  if (!text || !chatId) return;
  const command = commandName(text);
  if (command === '/start' || command === '/play') {
    await replyPlay(token, chatId, webAppUrl);
  }
}
