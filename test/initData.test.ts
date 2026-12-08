import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { signInitData, verifyInitData } from '../src/auth/initData.js';

const TOKEN = '123456:TEST_TOKEN';

function oracleHash(fields: Record<string, string>, botToken: string): string {
  const entries = Object.entries(fields).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const dataCheckString = entries.map(([key, value]) => `${key}=${value}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  return crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex');
}

describe('Telegram initData', () => {
  const now = 1_700_000_000;

  it('accepts a hash built the way Telegram specifies', () => {
    const fields = {
      auth_date: String(now),
      query_id: 'AAE',
      start_param: 'ref_5',
      user: JSON.stringify({ id: 77, first_name: 'An', username: 'an' }),
    };
    const signed = signInitData(fields, TOKEN);
    const params = new URLSearchParams(signed);
    expect(params.get('hash')).toBe(oracleHash(fields, TOKEN));
    const verified = verifyInitData(signed, TOKEN, now, 120);
    expect(verified?.user.id).toBe(77);
    expect(verified?.user.username).toBe('an');
    expect(verified?.startParam).toBe('ref_5');
    expect(verified?.queryId).toBe('AAE');
  });

  it('accepts unicode names after query-string encoding', () => {
    const signed = signInitData(
      {
        auth_date: String(now),
        user: JSON.stringify({ id: 9, first_name: 'Ánh' }),
      },
      TOKEN,
    );
    expect(verifyInitData(signed, TOKEN, now, 30)?.user.first_name).toBe('Ánh');
  });

  it('rejects a tampered user id', () => {
    const signed = signInitData(
      {
        auth_date: String(now),
        user: JSON.stringify({ id: 77, first_name: 'An' }),
      },
      TOKEN,
    );
    const params = new URLSearchParams(signed);
    params.set('user', JSON.stringify({ id: 78, first_name: 'An' }));
    expect(verifyInitData(params.toString(), TOKEN, now, 120)).toBeNull();
  });

  it('rejects the wrong bot token, a missing hash, and expired or future auth_date', () => {
    const signed = signInitData(
      {
        auth_date: String(now),
        user: JSON.stringify({ id: 1, first_name: 'A' }),
      },
      TOKEN,
    );
    expect(verifyInitData(signed, 'other-token', now, 120)).toBeNull();
    const stripped = new URLSearchParams(signed);
    stripped.delete('hash');
    expect(verifyInitData(stripped.toString(), TOKEN, now, 120)).toBeNull();
    const stale = signInitData(
      { auth_date: '100', user: JSON.stringify({ id: 1, first_name: 'A' }) },
      TOKEN,
    );
    expect(verifyInitData(stale, TOKEN, 10_000, 50)).toBeNull();
    const future = signInitData(
      { auth_date: String(now + 600), user: JSON.stringify({ id: 1, first_name: 'A' }) },
      TOKEN,
    );
    expect(verifyInitData(future, TOKEN, now, 86_400)).toBeNull();
  });
});
