import { beforeEach, describe, expect, it, vi } from 'vitest';

// The phone's "finish removing my push registration" (SE21), with the database replaced: nothing real is removed.
const removed: { token: string; sessionId: string }[] = [];
let failWith: { message: string } | null = null;
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      expect(table).toBe('push_devices');
      const filters: Record<string, string> = {};
      const q = {
        delete: () => q,
        eq: (column: string, value: string) => {
          filters[column] = value;
          if (column === 'session_id') {
            if (!failWith) removed.push({ token: filters.expo_token, sessionId: value });
            return Promise.resolve({ error: failWith });
          }
          return q;
        },
      };
      return q;
    },
  }),
}));
vi.mock('@sentry/nextjs', () => ({ captureMessage: vi.fn() }));
let allowed = true;
vi.mock('@/lib/rateLimit', () => ({
  HOUR: 3600,
  clientIpKey: () => 'ip-hash',
  adminRateStore: () => ({}),
  takeToken: async () => ({ allowed, remaining: allowed ? 1 : 0, retryAfterSeconds: 60 }),
}));

import { POST } from './route';

const TOKEN = 'ExponentPushToken[abcdefghij1234567890]';
const SESSION = '0b6f6c1e-3f0a-4d63-9f7e-2a1b3c4d5e6f';
const call = (body: unknown) =>
  POST(new Request('https://app.example.com/api/phone/forget-push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) }));

beforeEach(() => {
  removed.length = 0;
  failWith = null;
  allowed = true;
});

describe('POST /api/phone/forget-push', () => {
  it('removes only the registration matching both the phone\'s token and the session it registered under', async () => {
    const res = await call({ token: TOKEN, sessionId: SESSION, clientId: 'someone-else' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(removed).toEqual([{ token: TOKEN, sessionId: SESSION }]);
  });

  it('refuses anything without a real-looking token and session, removing nothing', async () => {
    for (const body of [{}, { token: TOKEN }, { sessionId: SESSION }, { token: 'junk', sessionId: SESSION }, { token: TOKEN, sessionId: 'x' }, 'not json']) {
      expect((await call(body)).status).toBe(400);
    }
    expect(removed).toEqual([]);
  });

  it('is limited per address, and refuses an oversized body, removing nothing', async () => {
    allowed = false;
    const limited = await call({ token: TOKEN, sessionId: SESSION });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60');
    allowed = true;
    expect((await call(`{"token":"${TOKEN}","sessionId":"${SESSION}","pad":"${'x'.repeat(2000)}"}`)).status).toBe(400);
    const big = await POST(new Request('https://app.example.com/api/phone/forget-push', { method: 'POST', headers: { 'Content-Length': '5000' }, body: '{}' }));
    expect(big.status).toBe(413);
    expect(removed).toEqual([]);
  });

  it('says to try again later when the database is not reachable, and never echoes the token', async () => {
    failWith = { message: 'db down' };
    const res = await call({ token: TOKEN, sessionId: SESSION });
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain('PushToken');
  });
});
