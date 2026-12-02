import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// web-push, the database and Sentry are replaced: nothing here can send a real push.
const sendNotification = vi.fn();
const setVapidDetails = vi.fn();
vi.mock('web-push', () => ({ default: { sendNotification: (...a: unknown[]) => sendNotification(...a), setVapidDetails: (...a: unknown[]) => setVapidDetails(...a) } }));

const captureMessage = vi.fn();
const captureException = vi.fn();
vi.mock('@sentry/nextjs', () => ({ captureMessage: (...a: unknown[]) => captureMessage(...a), captureException: (...a: unknown[]) => captureException(...a) }));

let subscriptions: { endpoint: string; p256dh: string; auth: string }[] = [];
const deletedEndpoints: string[] = [];
// The member's phones (SE21), by member id: what member_push_tokens (migration 0180) answers, which is only phones whose sign-in is live.
let phones: Record<string, string[]> = {};
let phoneReadError: { message: string; code?: string } | null = null;
let webReadError: { message: string } | null = null;
const deletedPhones: { clientId: string; tokens: string[] }[] = [];
const tablesRead: string[] = [];
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: { p_member: string }) => {
      tablesRead.push(name);
      if (name !== 'member_push_tokens') return { data: null, error: { message: `unexpected ${name}` } };
      return phoneReadError ? { data: null, error: phoneReadError } : { data: phones[args.p_member] ?? [], error: null };
    },
    from: (table: string) => {
      if (table === 'push_devices') {
        return {
          select: () => ({
            eq: async (_column: string, clientId: string) => {
              tablesRead.push(table);
              return phoneReadError ? { data: null, error: phoneReadError } : { data: (phones[clientId] ?? []).map((expo_token) => ({ expo_token })), error: null };
            },
          }),
          delete: () => ({
            eq: (_column: string, clientId: string) => ({
              in: async (_c: string, tokens: string[]) => {
                deletedPhones.push({ clientId, tokens });
                return { error: null };
              },
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: async () => {
            tablesRead.push(table);
            return webReadError ? { data: null, error: webReadError } : { data: subscriptions, error: null };
          },
        }),
        delete: () => ({
          eq: async (_column: string, endpoint: string) => {
            deletedEndpoints.push(endpoint);
            return { error: null };
          },
        }),
      };
    },
  }),
}));

// Expo's push service, replaced: nothing is sent to a real phone.
const expoFetch = vi.fn();
vi.stubGlobal('fetch', (...a: unknown[]) => expoFetch(...a));
const PHONE_1 = 'ExponentPushToken[phoneone1234567890]';
const PHONE_2 = 'ExponentPushToken[phonetwo1234567890]';
const expoAnswer = (tickets: unknown[]) => ({ ok: true, status: 200, json: async () => ({ data: tickets }) });

import { pushQuietly, reportPushResult, sendPushToClient, sendPushToCoach } from './push';

const ENV_KEYS = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT', 'SUPPORT_EMAIL'];
const env = process.env as Record<string, string | undefined>;
const saved: Record<string, string | undefined> = {};

const sub = (n: number) => ({ endpoint: `https://push.example/${n}`, p256dh: 'p', auth: 'a' });

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = env[k];
  for (const k of ENV_KEYS) delete env[k];
  env.VAPID_PUBLIC_KEY = 'pub';
  env.VAPID_PRIVATE_KEY = 'priv';
  env.SUPPORT_EMAIL = 'help@example.com';
  subscriptions = [sub(1), sub(2)];
  deletedEndpoints.length = 0;
  phones = {};
  phoneReadError = null;
  webReadError = null;
  deletedPhones.length = 0;
  tablesRead.length = 0;
  expoFetch.mockReset();
  delete env.EXPO_ACCESS_TOKEN;
  sendNotification.mockReset();
  setVapidDetails.mockReset();
  captureMessage.mockReset();
  captureException.mockReset();
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete env[k];
    else env[k] = saved[k];
  }
});

describe('configuration', () => {
  it('uses SUPPORT_EMAIL as the contact and never a personal default', async () => {
    sendNotification.mockResolvedValue({});
    await sendPushToClient('c1', { title: 't', body: 'b' });
    expect(setVapidDetails).toHaveBeenCalledWith('mailto:help@example.com', 'pub', 'priv');
    expect(JSON.stringify(setVapidDetails.mock.calls)).not.toMatch(/gmail/i);
  });

  it('with no contact it sends nothing, says so, and warns Sentry', async () => {
    delete env.SUPPORT_EMAIL;
    const result = await sendPushToClient('c1', { title: 't', body: 'b' });
    expect(result).toEqual({ sent: 0, failed: 0, skipped: true, reason: 'no-contact', reasons: {} });
    expect(sendNotification).not.toHaveBeenCalled();
    expect(captureMessage.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('with no keys it sends nothing', async () => {
    delete env.VAPID_PRIVATE_KEY;
    expect(await sendPushToClient('c1', { title: 't', body: 'b' })).toMatchObject({ skipped: true, reason: 'not-configured' });
  });
});

describe('sending', () => {
  it('counts what went, to a coach too', async () => {
    sendNotification.mockResolvedValue({});
    expect(await sendPushToClient('c1', { title: 't', body: 'b' })).toEqual({ sent: 2, failed: 0, skipped: false, reasons: {} });
    expect(await sendPushToCoach('coach1', { title: 't', body: 'b' })).toMatchObject({ sent: 2 });
  });

  it('puts the tag in the payload so a phone replaces earlier notifications', async () => {
    sendNotification.mockResolvedValue({});
    await sendPushToCoach('coach1', { title: 'New message from Alex', body: 'Open the app to read it', url: '/x', tag: 'chat-1' });
    const body = JSON.parse(sendNotification.mock.calls[0][1] as string);
    expect(body).toEqual({ title: 'New message from Alex', body: 'Open the app to read it', url: '/x', tag: 'chat-1' });
  });

  it('counts failures by HTTP status, never by endpoint', async () => {
    sendNotification.mockRejectedValueOnce({ statusCode: 429 }).mockRejectedValueOnce(new Error('socket hang up'));
    const result = await sendPushToClient('c1', { title: 't', body: 'b' });
    expect(result).toEqual({ sent: 0, failed: 2, skipped: false, reasons: { '429': 1, network: 1 } });
    expect(JSON.stringify(result)).not.toContain('push.example');
  });

  it('prunes a subscription the push service says is gone', async () => {
    sendNotification.mockRejectedValueOnce({ statusCode: 410 }).mockResolvedValueOnce({});
    const result = await sendPushToClient('c1', { title: 't', body: 'b' });
    expect(result).toMatchObject({ sent: 1, failed: 1, reasons: { '410': 1 } });
    expect(deletedEndpoints).toEqual(['https://push.example/1']);
  });

  it('has nothing to do for someone with no devices', async () => {
    subscriptions = [];
    expect(await sendPushToClient('c1', { title: 't', body: 'b' })).toEqual({ sent: 0, failed: 0, skipped: false, reasons: {} });
  });
});

describe('reporting failures', () => {
  it('reports real failures with counts and statuses and no endpoints', () => {
    reportPushResult('chat', { sent: 1, failed: 2, skipped: false, reasons: { '429': 2 } });
    expect(captureMessage).toHaveBeenCalledTimes(1);
    const reported = JSON.stringify(captureMessage.mock.calls[0]);
    expect(reported).toContain('"429":2');
    expect(reported).not.toContain('https://');
  });

  it('does not report a dead subscription being cleaned up, or a clean send', () => {
    reportPushResult('chat', { sent: 1, failed: 1, skipped: false, reasons: { '410': 1 } });
    reportPushResult('chat', { sent: 3, failed: 0, skipped: false, reasons: {} });
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it('pushQuietly returns the result, reports, and never throws', async () => {
    sendNotification.mockRejectedValue({ statusCode: 500 });
    const result = await pushQuietly('cron', () => sendPushToClient('c1', { title: 't', body: 'b' }));
    expect(result).toMatchObject({ failed: 2 });
    expect(captureMessage).toHaveBeenCalled();

    const crashed = await pushQuietly('cron', async () => {
      throw new Error('db down');
    });
    expect(crashed).toBeNull();
    expect(captureException).toHaveBeenCalledTimes(1);
  });
});

describe('phones (SE21): the same entry point reaches the member\'s phones through Expo', () => {
  it('a member\'s browsers and phones are both sent to, and counted together', async () => {
    sendNotification.mockResolvedValue({});
    phones = { c1: [PHONE_1, PHONE_2] };
    expoFetch.mockResolvedValue(expoAnswer([{ status: 'ok', id: 'a' }, { status: 'ok', id: 'b' }]));
    const result = await sendPushToClient('c1', { title: 'New message from your coach', body: 'Hi', url: '/dashboard?open=messages', tag: 'chat-c1' });
    expect(result).toEqual({ sent: 4, failed: 0, skipped: false, reasons: {} });
    expect(expoFetch).toHaveBeenCalledTimes(1);
    const [url, init] = expoFetch.mock.calls[0] as [string, { body: string; headers: Record<string, string> }];
    expect(url).toBe('https://exp.host/--/api/v2/push/send');
    const messages = JSON.parse(init.body);
    expect(messages.map((m: { to: string }) => m.to)).toEqual([PHONE_1, PHONE_2]);
    expect(messages[0]).toMatchObject({ title: 'New message from your coach', body: 'Hi', data: { url: '/dashboard?open=messages' } });
    expect(init.headers.Authorization).toBeUndefined();
  });

  it('phones are sent to even while browser push is switched off (they need no VAPID keys)', async () => {
    delete env.SUPPORT_EMAIL;
    phones = { c1: [PHONE_1] };
    expoFetch.mockResolvedValue(expoAnswer([{ status: 'ok', id: 'a' }]));
    expect(await sendPushToClient('c1', { title: 't', body: 'b' })).toEqual({ sent: 1, failed: 0, skipped: false, reasons: {} });
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('a phone Expo says is gone (DeviceNotRegistered) is removed for that member, and is not reported as a problem', async () => {
    sendNotification.mockResolvedValue({});
    phones = { c1: [PHONE_1, PHONE_2] };
    expoFetch.mockResolvedValue(
      expoAnswer([{ status: 'error', message: `"${PHONE_1}" is not a registered push notification recipient`, details: { error: 'DeviceNotRegistered' } }, { status: 'ok', id: 'b' }])
    );
    const result = await pushQuietly('chat', () => sendPushToClient('c1', { title: 't', body: 'b' }));
    expect(result).toEqual({ sent: 3, failed: 1, skipped: false, reasons: { DeviceNotRegistered: 1 } });
    expect(deletedPhones).toEqual([{ clientId: 'c1', tokens: [PHONE_1] }]);
    expect(captureMessage).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain('PushToken');
  });

  it('a phone failure never stops the browser send or throws, and is reported without a token', async () => {
    sendNotification.mockResolvedValue({});
    phones = { c1: [PHONE_1] };
    expoFetch.mockRejectedValue(new TypeError('fetch failed'));
    const result = await pushQuietly('credits added', () => sendPushToClient('c1', { title: 't', body: 'b' }));
    expect(result).toEqual({ sent: 2, failed: 1, skipped: false, reasons: { network: 1 } });
    expect(captureMessage).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(captureMessage.mock.calls)).not.toContain('PushToken');
    expect(deletedPhones).toEqual([]);

    expoFetch.mockResolvedValue({ ok: false, status: 429, json: async () => ({ errors: [{ code: 'TOO_MANY_REQUESTS' }] }) });
    expect(await sendPushToClient('c1', { title: 't', body: 'b' })).toMatchObject({ sent: 2, failed: 1, reasons: { 'expo-429': 1 } });

    phoneReadError = { message: 'db down' };
    expect(await sendPushToClient('c1', { title: 't', body: 'b' })).toMatchObject({ sent: 2, failed: 1, reasons: { 'phone-lookup': 1 } });
  });

  it('when the browser read fails the phones still go, and pushQuietly reports it and never throws', async () => {
    phones = { c1: [PHONE_1] };
    expoFetch.mockResolvedValue(expoAnswer([{ status: 'ok', id: 'a' }]));
    webReadError = { message: 'db down' };
    const result = await pushQuietly('chat', () => sendPushToClient('c1', { title: 't', body: 'b' }));
    expect(result).toBeNull();
    expect(captureException).toHaveBeenCalledTimes(1);
    expect(expoFetch).toHaveBeenCalledTimes(1);
  });

  it('the member\'s setting: a phone with push turned off (its row removed) gets nothing, and Expo is not asked', async () => {
    sendNotification.mockResolvedValue({});
    phones = { c1: [] };
    expect(await sendPushToClient('c1', { title: 't', body: 'b' })).toEqual({ sent: 2, failed: 0, skipped: false, reasons: {} });
    expect(expoFetch).not.toHaveBeenCalled();
    delete env.SUPPORT_EMAIL;
    expect(await sendPushToClient('c1', { title: 't', body: 'b' })).toMatchObject({ sent: 0, skipped: true, reason: 'no-contact' });
  });

  it('a coach gets browser push only (the phone app is for members)', async () => {
    sendNotification.mockResolvedValue({});
    phones = { coach1: [PHONE_1] };
    expect(await sendPushToCoach('coach1', { title: 't', body: 'b' })).toMatchObject({ sent: 2 });
    expect(tablesRead).not.toContain('member_push_tokens');
    expect(expoFetch).not.toHaveBeenCalled();
  });

  it('sends the Expo access token when the owner sets one', async () => {
    env.EXPO_ACCESS_TOKEN = 'expo-secret';
    sendNotification.mockResolvedValue({});
    phones = { c1: [PHONE_1] };
    expoFetch.mockResolvedValue(expoAnswer([{ status: 'ok', id: 'a' }]));
    await sendPushToClient('c1', { title: 't', body: 'b' });
    expect((expoFetch.mock.calls[0] as [string, { headers: Record<string, string> }])[1].headers.Authorization).toBe('Bearer expo-secret');
  });
});

describe('phones (SE21): privacy and the order of applying', () => {
  it('a phone shows who a message is from, not what it says, when the caller gives a phone body; the browser gets the text', async () => {
    sendNotification.mockResolvedValue({});
    phones = { c1: [PHONE_1] };
    expoFetch.mockResolvedValue(expoAnswer([{ status: 'ok', id: 'a' }]));
    await sendPushToClient('c1', { title: 'New message from your coach', body: 'See you at 6, bring your belt', phoneBody: 'Open the app to read it.', url: '/dashboard?open=messages' });
    const phoneMessage = JSON.parse((expoFetch.mock.calls[0] as [string, { body: string }])[1].body)[0];
    expect(phoneMessage).toMatchObject({ title: 'New message from your coach', body: 'Open the app to read it.' });
    expect(JSON.stringify(phoneMessage)).not.toContain('belt');
    expect(JSON.parse(sendNotification.mock.calls[0][1] as string).body).toBe('See you at 6, bring your belt');
  });

  it('before migration 0180 (no member_push_tokens) no phone is sent to, quietly, and browsers are as before', async () => {
    sendNotification.mockResolvedValue({});
    phoneReadError = { message: 'Could not find the function public.member_push_tokens(p_member) in the schema cache', code: 'PGRST202' };
    const result = await pushQuietly('chat', () => sendPushToClient('c1', { title: 't', body: 'b' }));
    expect(result).toEqual({ sent: 2, failed: 0, skipped: false, reasons: {} });
    expect(expoFetch).not.toHaveBeenCalled();
    expect(captureMessage).not.toHaveBeenCalled();
  });
});
