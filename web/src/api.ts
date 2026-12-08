import type { BoardResponse, Session, SyncResponse } from './types';
import { telegramPlatform } from './telegram';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
  }
}

export function createApi(session: Session) {
  async function request<T>(path: string, method = 'GET', body?: unknown, accept: number[] = [200]): Promise<T> {
    const headers: Record<string, string> = { 'x-tg-platform': telegramPlatform() };
    if (session.kind === 'tma') headers.authorization = `tma ${session.initData}`;
    else {
      headers.authorization = `dev ${session.id}`;
      headers['x-dev-name'] = session.name;
    }
    if (body !== undefined) headers['content-type'] = 'application/json';
    let response: Response;
    try {
      response = await fetch(path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError('offline', 0, null);
    }
    const data = await response.json().catch(() => ({}));
    if (!accept.includes(response.status)) {
      const message = typeof data?.error === 'string' ? data.error : 'request_failed';
      throw new ApiError(message, response.status, data);
    }
    return data as T;
  }

  return {
    me: () => request<SyncResponse>('/api/me'),
    sync: (taps: number) => request<SyncResponse>('/api/sync', 'POST', { taps }),
    upgrade: (id: string) => request<SyncResponse>('/api/upgrade', 'POST', { id }, [200, 400]),
    daily: () => request<SyncResponse>('/api/daily', 'POST', {}, [200, 400]),
    linkWallet: (address: string) => request<SyncResponse>('/api/wallet', 'POST', { address }),
    unlinkWallet: () => request<SyncResponse>('/api/wallet', 'DELETE'),
    leaderboard: () => request<BoardResponse>('/api/leaderboard'),
    adStart: (type: string) => request<{ claimId: string; expiresAt: number }>('/api/ads/start', 'POST', { type }),
    adClient: (claimId: string) => request<SyncResponse>('/api/ads/client-reward', 'POST', { claimId }),
  };
}

export type Api = ReturnType<typeof createApi>;
