import { describe, expect, it, vi } from 'vitest';
import { buildExpoMessages, EXPO_MAX_IN_FLIGHT, EXPO_PUSH_URL, inBatches, isExpoPushToken, PUSH_BODY_MAX, sendExpoPush, summariseTickets } from './expoPush';

// The first four blocks are the same cases as packages/shared/src/utils/expoPush.test.ts: the web's sender and the phone share these rules.
const T1 = 'ExponentPushToken[abcdefghij1234567890]';
const T2 = 'ExpoPushToken[zzzzzzzzzzzzzzzzzzzzzz]';

describe('isExpoPushToken', () => {
  it('accepts both spellings', () => {
    expect(isExpoPushToken(T1)).toBe(true);
    expect(isExpoPushToken(T2)).toBe(true);
  });
  it('refuses anything else', () => {
    for (const bad of ['', 'abc', 'ExponentPushToken[]', 'ExponentPushToken[short]', "ExponentPushToken[abc'; drop table x;--]", 'ExponentPushToken[' + 'a'.repeat(101) + ']', 42, null, undefined]) {
      expect(isExpoPushToken(bad)).toBe(false);
    }
  });
});

describe('buildExpoMessages', () => {
  it('makes one message per phone, with the link as data', () => {
    const msgs = buildExpoMessages([T1, T2], { title: 'Your coach messaged you', body: 'Hi there', url: '/dashboard?open=messages' });
    expect(msgs).toHaveLength(2);
    expect(msgs[0]).toMatchObject({ to: T1, title: 'Your coach messaged you', body: 'Hi there', data: { url: '/dashboard?open=messages' }, sound: 'default', priority: 'high', channelId: 'default' });
  });
  it('defaults the link to the dashboard', () => {
    expect(buildExpoMessages([T1], { title: 't', body: 'b' })[0].data.url).toBe('/dashboard');
  });
  it('leaves out bad tokens and sends each phone once', () => {
    expect(buildExpoMessages(['junk', T1, T1], { title: 't', body: 'b' }).map((m) => m.to)).toEqual([T1]);
  });
  it('sends nothing when there are no phones', () => {
    expect(buildExpoMessages([], { title: 't', body: 'b' })).toEqual([]);
  });
  it('cuts a long message to a few lines, ending in dots', () => {
    const body = buildExpoMessages([T1], { title: 't', body: 'x'.repeat(500) })[0].body;
    expect(body).toHaveLength(PUSH_BODY_MAX);
    expect(body.endsWith('...')).toBe(true);
  });
  it('trims spaces and leaves short text alone', () => {
    expect(buildExpoMessages([T1], { title: '  Hello ', body: ' hi ' })[0]).toMatchObject({ title: 'Hello', body: 'hi' });
  });
});

describe('inBatches', () => {
  it('splits into groups of at most 100', () => {
    const sizes = inBatches(Array.from({ length: 250 }, (_, i) => i)).map((b) => b.length);
    expect(sizes).toEqual([100, 100, 50]);
  });
  it('gives nothing for nothing', () => {
    expect(inBatches([])).toEqual([]);
  });
});

describe('summariseTickets', () => {
  it('counts the sent ones', () => {
    expect(summariseTickets([T1, T2], [{ status: 'ok', id: 'a' }, { status: 'ok', id: 'b' }])).toEqual({ sent: 2, failed: 0, deadTokens: [] });
  });
  it('forgets a phone Expo says is gone, and only that one', () => {
    const r = summariseTickets([T1, T2], [{ status: 'error', message: 'x', details: { error: 'DeviceNotRegistered' } }, { status: 'error', message: 'y', details: { error: 'MessageRateExceeded' } }]);
    expect(r).toEqual({ sent: 0, failed: 2, deadTokens: [T1] });
  });
  it('treats an answer that does not match as all failed, forgetting nothing', () => {
    expect(summariseTickets([T1, T2], [{ status: 'ok' }])).toEqual({ sent: 0, failed: 2, deadTokens: [] });
    expect(summariseTickets([T1], { errors: [{ code: 'x' }] })).toEqual({ sent: 0, failed: 1, deadTokens: [] });
    expect(summariseTickets([T1], null)).toEqual({ sent: 0, failed: 1, deadTokens: [] });
  });
  it('copes with a null ticket', () => {
    expect(summariseTickets([T1], [null])).toEqual({ sent: 0, failed: 1, deadTokens: [] });
  });
});

// ---------- the sender (web only) ----------

const token = (i: number) => `ExponentPushToken[device${String(i).padStart(6, '0')}abcd]`;
const okTickets = (n: number) => Array.from({ length: n }, (_, i) => ({ status: 'ok', id: `r${i}` }));
const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
type Init = { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal };
// The pause before a retry, made instant here.
const sleep = async () => {};

describe('sendExpoPush', () => {
  it('posts to Expo in batches of at most 100, one request after another', async () => {
    const sizes: number[] = [];
    let inFlight = 0;
    let most = 0;
    const fetch = vi.fn(async (url: string, init: Init) => {
      expect(url).toBe(EXPO_PUSH_URL);
      inFlight += 1;
      most = Math.max(most, inFlight);
      const batch = JSON.parse(init.body) as unknown[];
      sizes.push(batch.length);
      await new Promise((r) => setTimeout(r, 1));
      inFlight -= 1;
      return reply(200, { data: okTickets(batch.length) });
    });
    const tokens = Array.from({ length: 250 }, (_, i) => token(i));
    const r = await sendExpoPush(tokens, { title: 'New message from your coach', body: 'Hi', url: '/dashboard?open=messages' }, { fetch });
    expect(sizes).toEqual([100, 100, 50]);
    expect(most).toBe(1);
    expect(r).toEqual({ sent: 250, failed: 0, deadTokens: [], reasons: {} });
    const first = (fetch.mock.calls[0] as unknown as [string, Init])[1];
    expect(first.method).toBe('POST');
    expect(first.headers['Content-Type']).toBe('application/json');
    expect(first.headers.Authorization).toBeUndefined();
    expect(JSON.parse(first.body)[0]).toMatchObject({ to: token(0), title: 'New message from your coach', data: { url: '/dashboard?open=messages' } });
  });

  it('hands back the tokens Expo says are dead (DeviceNotRegistered), counting failures by kind only', async () => {
    const fetch = async () =>
      reply(200, {
        data: [
          { status: 'error', message: `"${T1}" is not a registered push notification recipient`, details: { error: 'DeviceNotRegistered' } },
          { status: 'error', message: 'slow down', details: { error: 'MessageRateExceeded' } },
        ],
      });
    const r = await sendExpoPush([T1, T2], { title: 't', body: 'b' }, { fetch });
    expect(r).toEqual({ sent: 0, failed: 2, deadTokens: [T1], reasons: { DeviceNotRegistered: 1, MessageRateExceeded: 1 } });
    expect(JSON.stringify(r.reasons)).not.toContain('PushToken');
  });

  it('counts a refused request, a network failure and a timeout as failed, forgets nothing, and never throws', async () => {
    expect(await sendExpoPush([T1, T2], { title: 't', body: 'b' }, { fetch: async () => reply(429, { errors: [{ code: 'TOO_MANY_REQUESTS' }] }), sleep })).toEqual({
      sent: 0,
      failed: 2,
      deadTokens: [],
      reasons: { 'expo-429': 2 },
    });
    expect(
      await sendExpoPush([T1], { title: 't', body: 'b' }, {
        fetch: async () => {
          throw new TypeError('fetch failed');
        },
      })
    ).toEqual({ sent: 0, failed: 1, deadTokens: [], reasons: { network: 1 } });
    const hang = (_url: string, init: Init) =>
      new Promise<never>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    expect(await sendExpoPush([T1], { title: 't', body: 'b' }, { fetch: hang, timeoutMs: 5 })).toEqual({ sent: 0, failed: 1, deadTokens: [], reasons: { network: 1 } });
    expect(await sendExpoPush([T1], { title: 't', body: 'b' }, { fetch: async () => reply(200, 'nonsense') })).toMatchObject({ sent: 0, failed: 1, deadTokens: [] });
  });

  it('a later batch still goes when an earlier one fails', async () => {
    let call = 0;
    const fetch = async (_url: string, init: Init) => {
      call += 1;
      if (call === 1) return reply(500, null);
      return reply(200, { data: okTickets((JSON.parse(init.body) as unknown[]).length) });
    };
    const r = await sendExpoPush(Array.from({ length: 150 }, (_, i) => token(i)), { title: 't', body: 'b' }, { fetch, sleep });
    expect(r).toMatchObject({ sent: 50, failed: 100, reasons: { 'expo-500': 100 } });
  });

  it('"too many requests" or "unavailable" is tried again after a pause, twice at most', async () => {
    const pauses: number[] = [];
    const wait = async (ms: number) => {
      pauses.push(ms);
    };
    const answers = [reply(429, null), reply(503, null), reply(200, { data: okTickets(1) })];
    const fetch = vi.fn(async () => answers.shift() ?? reply(200, { data: okTickets(1) }));
    expect(await sendExpoPush([T1], { title: 't', body: 'b' }, { fetch, sleep: wait })).toEqual({ sent: 1, failed: 0, deadTokens: [], reasons: {} });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(pauses).toEqual([1000, 2000]);

    const busy = vi.fn(async () => reply(429, null));
    expect(await sendExpoPush([T1], { title: 't', body: 'b' }, { fetch: busy, sleep })).toEqual({ sent: 0, failed: 1, deadTokens: [], reasons: { 'expo-429': 1 } });
    expect(busy).toHaveBeenCalledTimes(3);

    const broken = vi.fn(async () => reply(400, null));
    await sendExpoPush([T1], { title: 't', body: 'b' }, { fetch: broken, sleep });
    expect(broken).toHaveBeenCalledTimes(1);
  });

  it(`never has more than ${EXPO_MAX_IN_FLIGHT} requests at Expo at once, however many members are told at the same time`, async () => {
    let inFlight = 0;
    let most = 0;
    const fetch = async () => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 2));
      inFlight -= 1;
      return reply(200, { data: okTickets(1) });
    };
    const results = await Promise.all(Array.from({ length: 40 }, (_, i) => sendExpoPush([token(i)], { title: 't', body: 'b' }, { fetch, sleep })));
    expect(results.every((r) => r.sent === 1)).toBe(true);
    expect(most).toBe(EXPO_MAX_IN_FLIGHT);
  });

  it('sends the Expo access token only when one is set', async () => {
    const fetch = vi.fn(async () => reply(200, { data: okTickets(1) }));
    await sendExpoPush([T1], { title: 't', body: 'b' }, { fetch, accessToken: 'expo-access' });
    expect((fetch.mock.calls[0] as unknown as [string, Init])[1].headers.Authorization).toBe('Bearer expo-access');
  });

  it('asks nothing of Expo when there are no plausible tokens', async () => {
    const fetch = vi.fn();
    expect(await sendExpoPush(['junk'], { title: 't', body: 'b' }, { fetch })).toEqual({ sent: 0, failed: 0, deadTokens: [], reasons: {} });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('the twin in packages/shared stays the same', () => {
  it('the token rule, messages, batches and ticket reading are written the same in both', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const web = readFileSync(join(__dirname, 'expoPush.ts'), 'utf8');
    const shared = readFileSync(join(__dirname, '..', 'packages', 'shared', 'src', 'utils', 'expoPush.ts'), 'utf8');
    const part = (text: string, from: string, to: string) => {
      const start = text.indexOf(from);
      const end = text.indexOf(to, start);
      expect(start, from).toBeGreaterThanOrEqual(0);
      expect(end, to).toBeGreaterThan(start);
      return text.slice(start, end).replace(/\/\/.*$/gm, '').replace(/\s+/g, ' ');
    };
    for (const [from, to] of [
      ['export function isExpoPushToken', 'export type PushPayload'],
      ['export type ExpoMessage', 'export function inBatches'],
      ['export function inBatches', 'export type TicketSummary'],
      ['export function summariseTickets', '// ----------'],
    ]) {
      expect(part(web, from, to), from).toBe(part(shared, from, to));
    }
    for (const constant of ["EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'", 'EXPO_BATCH_SIZE = 100', 'PUSH_TITLE_MAX = 80', 'PUSH_BODY_MAX = 200']) {
      expect(web).toContain(constant);
      expect(shared).toContain(constant);
    }
  });
});
