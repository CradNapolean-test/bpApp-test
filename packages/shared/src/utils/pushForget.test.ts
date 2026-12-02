import { describe, expect, it, vi } from 'vitest';
import { FORGET_PUSH_PATH, parsePendingForget, requestPushForget, serializePendingForget, sessionIdFromAccessToken } from './pushForget';

const TOKEN = 'ExponentPushToken[abcdefghij1234567890]';
const SESSION = '0b6f6c1e-3f0a-4d63-9f7e-2a1b3c4d5e6f';

// A token shaped like Supabase's: header.payload.signature, base64url without padding.
const jwt = (claims: object) => {
  const b64 = (s: string) => Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64(JSON.stringify(claims))}.signature`;
};

describe('sessionIdFromAccessToken', () => {
  it('reads the session_id claim of a Supabase access token', () => {
    expect(sessionIdFromAccessToken(jwt({ sub: 'u1', session_id: SESSION, name: 'Zoë' }))).toBe(SESSION);
  });
  it('is null for anything else', () => {
    for (const bad of [null, undefined, '', 'abc', 'a.b', jwt({ sub: 'u1' }), jwt({ session_id: 'not-a-uuid' }), 'a.%%%.c']) {
      expect(sessionIdFromAccessToken(bad as string)).toBeNull();
    }
  });
});

describe('the note kept on the phone', () => {
  it('reads back what was written', () => {
    expect(parsePendingForget(serializePendingForget({ token: TOKEN, sessionId: SESSION }))).toEqual({ token: TOKEN, sessionId: SESSION });
  });
  it('drops anything not shaped right', () => {
    for (const bad of [null, '', 'x', '{}', JSON.stringify({ token: 'junk', sessionId: SESSION }), JSON.stringify({ token: TOKEN, sessionId: 'nope' })]) {
      expect(parsePendingForget(bad)).toBeNull();
    }
  });
});

describe('requestPushForget', () => {
  const pending = { token: TOKEN, sessionId: SESSION };

  it('posts the token and the session to the forget route, and nothing else', async () => {
    const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }));
    expect(await requestPushForget({ fetch, webUrl: 'https://app.example.com/', pending })).toBe(true);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, { method: string; headers: Record<string, string>; body: string }];
    expect(url).toBe(`https://app.example.com${FORGET_PUSH_PATH}`);
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBeUndefined();
    expect(JSON.parse(init.body)).toEqual({ token: TOKEN, sessionId: SESSION });
  });

  it('keeps the note (false) when the server cannot be asked or is busy, and drops it for a note the server says is not valid', async () => {
    const answer = (status: number, body: unknown) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    expect(await requestPushForget({ fetch: answer(503, { ok: false }), webUrl: 'https://app.example.com', pending })).toBe(false);
    // A server without this route sends its sign-in page (200, not the route's JSON): nothing was removed, so the note stays.
    expect(
      await requestPushForget({
        fetch: async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } }),
        webUrl: 'https://app.example.com',
        pending,
      })
    ).toBe(false);
    expect(await requestPushForget({ fetch: answer(307, null), webUrl: 'https://app.example.com', pending })).toBe(false);
    expect(
      await requestPushForget({
        fetch: async () => {
          throw new TypeError('Network request failed');
        },
        webUrl: 'https://app.example.com',
        pending,
      })
    ).toBe(false);
    expect(await requestPushForget({ fetch: vi.fn(), webUrl: null, pending })).toBe(false);
    expect(await requestPushForget({ fetch: answer(400, { ok: false }), webUrl: 'https://app.example.com', pending })).toBe(true);
  });
});
