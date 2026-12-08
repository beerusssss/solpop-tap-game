import crypto from 'node:crypto';

export interface TelegramWebUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  language_code?: string;
  is_premium?: boolean;
}

export interface VerifiedInitData {
  user: TelegramWebUser;
  authDate: number;
  startParam: string | null;
  queryId: string | null;
}

function safeEqualHex(calculatedHex: string, providedHex: string): boolean {
  if (!/^[0-9a-fA-F]+$/.test(providedHex)) return false;
  const a = Buffer.from(calculatedHex, 'hex');
  const b = Buffer.from(providedHex, 'hex');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Validates Telegram Mini App initData.
 * secret_key = HMAC_SHA256(key "WebAppData", message bot token)
 * hash = hex(HMAC_SHA256(key secret_key, message data_check_string))
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export function verifyInitData(
  initData: string,
  botToken: string,
  nowSec = Math.floor(Date.now() / 1000),
  maxAgeSec = 7 * 24 * 60 * 60,
): VerifiedInitData | null {
  if (!initData || !botToken) return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(initData);
  } catch {
    return null;
  }
  const hash = params.get('hash');
  if (!hash) return null;

  const entries: [string, string][] = [];
  for (const [key, value] of params.entries()) {
    if (key === 'hash') continue;
    entries.push([key, value]);
  }
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const dataCheckString = entries.map(([key, value]) => `${key}=${value}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calculated = crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex');
  if (!safeEqualHex(calculated, hash)) return null;

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate)) return null;
  if (maxAgeSec >= 0) {
    if (nowSec - authDate > maxAgeSec) return null;
    if (authDate - nowSec > 60) return null;
  }

  const userRaw = params.get('user');
  if (!userRaw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(userRaw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const record = parsed as Record<string, unknown>;
  const id = record.id;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null;
  const firstName = typeof record.first_name === 'string' && record.first_name.trim() ? record.first_name : 'Player';

  return {
    user: {
      id,
      first_name: firstName,
      last_name: typeof record.last_name === 'string' ? record.last_name : undefined,
      username: typeof record.username === 'string' ? record.username : undefined,
      photo_url: typeof record.photo_url === 'string' ? record.photo_url : undefined,
      language_code: typeof record.language_code === 'string' ? record.language_code : undefined,
      is_premium: record.is_premium === true,
    },
    authDate,
    startParam: params.get('start_param'),
    queryId: params.get('query_id'),
  };
}

/** Test helper. Produces a query string whose hash matches `verifyInitData`. */
export function signInitData(fields: Record<string, string>, botToken: string): string {
  const entries = Object.entries(fields)
    .filter(([key]) => key !== 'hash')
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const dataCheckString = entries.map(([key, value]) => `${key}=${value}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex');
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'hash') continue;
    params.set(key, value);
  }
  params.set('hash', hash);
  return params.toString();
}
