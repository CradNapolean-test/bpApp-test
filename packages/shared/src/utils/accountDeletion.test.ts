import { describe, expect, it, vi } from 'vitest';
import { DELETE_ACCOUNT_PATH, deleteAccountUrl, isDeleteConfirmed, requestAccountDeletion } from './accountDeletion';

const TOKEN = 'header.payload.signature';
const answer = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

describe('the confirm (the same as the web)', () => {
  it('needs DELETE, in any case, spaces around it ignored', () => {
    expect(isDeleteConfirmed('DELETE')).toBe(true);
    expect(isDeleteConfirmed('  delete ')).toBe(true);
    for (const no of ['', 'DEL', 'DELETE IT', 'yes']) expect(isDeleteConfirmed(no)).toBe(false);
  });
});

describe('the server address', () => {
  it('is the web app\'s delete route', () => {
    expect(deleteAccountUrl('https://app.example.com')).toBe(`https://app.example.com${DELETE_ACCOUNT_PATH}`);
    expect(deleteAccountUrl('https://app.example.com/')).toBe('https://app.example.com/api/phone/delete-account');
    expect(deleteAccountUrl(' https://app.example.com/base/ ')).toBe('https://app.example.com/base/api/phone/delete-account');
    expect(deleteAccountUrl('http://localhost:3000')).toBe('http://localhost:3000/api/phone/delete-account');
  });

  it('is never plain http to another computer, an address with a login or query in it, or nothing', () => {
    for (const bad of [undefined, null, '', 'app.example.com', 'http://app.example.com', 'ftp://app.example.com', 'https://u:p@app.example.com', 'https://app.example.com/?x=1', 'javascript:alert(1)']) {
      expect(deleteAccountUrl(bad as string)).toBeNull();
    }
  });
});

describe('requestAccountDeletion (the phone\'s delete calls the server path)', () => {
  it('posts the confirm to the delete route with the member\'s own access token, and nothing else', async () => {
    const fetch = vi.fn(async () => answer(200, { ok: true }));
    expect(await requestAccountDeletion({ fetch, webUrl: 'https://app.example.com', accessToken: TOKEN, confirmation: 'delete' })).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, { method: string; headers: Record<string, string>; body: string }];
    expect(url).toBe('https://app.example.com/api/phone/delete-account');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    // No member id is ever sent: the server takes who is asking from the token alone.
    expect(JSON.parse(init.body)).toEqual({ confirmation: 'delete' });
  });

  it('asks nothing of the server without the confirm, an address or a token', async () => {
    const fetch = vi.fn(async () => answer(200, { ok: true }));
    expect(await requestAccountDeletion({ fetch, webUrl: 'https://app.example.com', accessToken: TOKEN, confirmation: 'yes' })).toMatchObject({ ok: false, error: 'Type DELETE to confirm' });
    expect(await requestAccountDeletion({ fetch, webUrl: null, accessToken: TOKEN, confirmation: 'DELETE' })).toMatchObject({ ok: false, error: expect.stringMatching(/cannot delete accounts/) });
    // No token in hand (it could not be refreshed offline): nothing is known about the sign-in, so it is "try again", not "sign in again".
    const noToken = await requestAccountDeletion({ fetch, webUrl: 'https://app.example.com', accessToken: null, confirmation: 'DELETE' });
    expect(noToken).toEqual({ ok: false, error: "Couldn't reach the server. Check your connection and try again." });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('only a clear yes from the server counts as deleted', async () => {
    const run = (status: number, body: unknown) =>
      requestAccountDeletion({ fetch: async () => answer(status, body), webUrl: 'https://app.example.com', accessToken: TOKEN, confirmation: 'DELETE' });
    expect(await run(200, { ok: false, error: 'Only member accounts can be deleted here.' })).toEqual({ ok: false, error: 'Only member accounts can be deleted here.' });
    expect(await run(200, 'ok')).toMatchObject({ ok: false });
    expect(await run(403, { ok: false, error: 'Only member accounts can be deleted here. Ask the gym to remove this account.' })).toMatchObject({ ok: false, error: /Only member accounts/ });
    expect(await run(401, { ok: false, error: 'x' })).toEqual({ ok: false, error: 'Your sign-in has ended. Sign in again, then delete your account.', signInAgain: true });
    expect(await run(410, { ok: false, gone: true })).toEqual({ ok: false, error: 'This account no longer exists.', gone: true });
    for (const busy of [503, 502, 504, 429]) {
      expect(await run(busy, { ok: false, error: "Couldn't reach the server. Try again." })).toEqual({ ok: false, error: "Couldn't reach the server. Check your connection and try again." });
    }
    expect(await run(500, null)).toMatchObject({ ok: false, error: /Could not delete your account/ });
    // Only a 401 or a 410 says anything about the account: nothing else asks the app to sign out.
    for (const status of [400, 403, 500, 503]) expect(await run(status, null)).not.toHaveProperty('signInAgain');
  });

  it('a network failure or a timeout is said plainly and never thrown', async () => {
    const offline = await requestAccountDeletion({
      fetch: async () => {
        throw new TypeError('Network request failed');
      },
      webUrl: 'https://app.example.com',
      accessToken: TOKEN,
      confirmation: 'DELETE',
    });
    expect(offline).toEqual({ ok: false, error: "Couldn't reach the server. Check your connection and try again." });

    const slow = await requestAccountDeletion({
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
      webUrl: 'https://app.example.com',
      accessToken: TOKEN,
      confirmation: 'DELETE',
      timeoutMs: 10,
    });
    expect(slow).toMatchObject({ ok: false, error: /Couldn't reach the server/ });
  });

  it('never puts the token in what it answers', async () => {
    const r = await requestAccountDeletion({ fetch: async () => answer(500, { ok: false }), webUrl: 'https://app.example.com', accessToken: TOKEN, confirmation: 'DELETE' });
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
});
