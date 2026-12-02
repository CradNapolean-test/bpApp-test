import { beforeEach, describe, expect, it, vi } from 'vitest';

// The phone's Delete my account (SE21), with Supabase, email and Sentry replaced: nothing here reaches a real project, deletes anyone or
// sends an email.
const TOKENS: Record<string, { id: string; email: string } | undefined> = {
  'token.member-a': { id: 'member-a', email: 'a@example.com' },
  'token.member-b': { id: 'member-b', email: 'b@example.com' },
  'token.coach-c': { id: 'coach-c', email: 'c@example.com' },
};
const ROLES: Record<string, string> = { 'member-a': 'client', 'member-b': 'client', 'coach-c': 'coach' };

const deletedLogins: string[] = [];
const removedFiles: string[] = [];
const emails: unknown[] = [];
let deleteError: { message: string } | null = null;
let clientHeaders: Record<string, string> = {};

vi.mock('@supabase/supabase-js', () => ({
  createClient: (_url: string, _key: string, options: { global?: { headers?: Record<string, string> } }) => {
    clientHeaders = options.global?.headers ?? {};
    // Row level security as the token's owner: they read only their own profile.
    const me = TOKENS[(clientHeaders.Authorization ?? '').replace(/^Bearer /, '')];
    const query = (table: string) => {
      let id: string | null = null;
      const q = {
        select: () => q,
        eq: (_c: string, v: string) => {
          id = v;
          return q;
        },
        maybeSingle: async () => {
          if (!me || id !== me.id) return { data: null, error: null };
          return { data: table === 'profiles' ? { role: ROLES[id] } : { name: 'Alex Member' }, error: null };
        },
      };
      return q;
    };
    return {
      auth: {
        getUser: async (token: string) =>
          TOKENS[token] ? { data: { user: TOKENS[token] }, error: null } : { data: { user: null }, error: { message: 'invalid JWT' } },
      },
      from: query,
      rpc: async () => ({ data: 'coach@example.com', error: null }),
    };
  },
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    storage: {
      from: (bucket: string) => ({
        list: async (prefix: string) => ({
          data: removedFiles.some((f) => f.startsWith(`${bucket}:${prefix}/`)) ? [] : [{ name: 'photo.jpg' }],
          error: null,
        }),
        remove: async (paths: string[]) => {
          removedFiles.push(...paths.map((p) => `${bucket}:${p}`));
          return { error: null };
        },
      }),
    },
    auth: {
      admin: {
        deleteUser: async (id: string) => {
          if (deleteError) return { error: deleteError };
          deletedLogins.push(id);
          return { error: null };
        },
      },
    },
  }),
}));
vi.mock('@/lib/email', () => ({
  sendBroadcastEmail: async (...args: unknown[]) => {
    emails.push(args);
    return { sent: 1, failed: 0, skipped: false };
  },
  messageToHtml: (t: string) => t,
}));
const captureException = vi.fn();
vi.mock('@sentry/nextjs', () => ({ captureException: (...a: unknown[]) => captureException(...a) }));

import { POST } from './route';

const call = (headers: Record<string, string>, body: unknown) =>
  POST(new Request('https://app.example.com/api/phone/delete-account', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }));

beforeEach(() => {
  deletedLogins.length = 0;
  removedFiles.length = 0;
  emails.length = 0;
  deleteError = null;
  clientHeaders = {};
  captureException.mockReset();
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.example.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
});

describe('POST /api/phone/delete-account', () => {
  it('deletes the signed-in member, the same way the web does: files, login, and a note to the coach', async () => {
    const res = await call({ Authorization: 'Bearer token.member-a' }, { confirmation: 'delete' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(deletedLogins).toEqual(['member-a']);
    expect(removedFiles).toContain('progress-photos:member-a/photo.jpg');
    expect(removedFiles.every((f) => f.includes(':member-a/'))).toBe(true);
    expect(emails).toHaveLength(1);
    expect(JSON.stringify(emails[0])).toMatch(/Alex Member deleted their account/);
    // The member's own client carries their token, so their row level security applies as on the web.
    expect(clientHeaders.Authorization).toBe('Bearer token.member-a');
  });

  it('a member can only delete themselves: an id in the request is ignored', async () => {
    const res = await call({ Authorization: 'Bearer token.member-a' }, { confirmation: 'DELETE', clientId: 'member-b', userId: 'member-b' });
    expect(res.status).toBe(200);
    expect(deletedLogins).toEqual(['member-a']);
  });

  it('refuses without a token, with a malformed one, or one the auth server does not know (forged, expired, account gone)', async () => {
    const cases: Record<string, string>[] = [{}, { Authorization: 'token.member-a' }, { Authorization: 'Basic abc' }, { Authorization: 'Bearer ' }, { Authorization: 'Bearer token.unknown' }];
    for (const headers of cases) {
      const res = await call(headers, { confirmation: 'DELETE' });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ ok: false, error: 'Please sign in again' });
    }
    expect(deletedLogins).toEqual([]);
  });

  it('needs the same confirm as the web', async () => {
    for (const body of [{}, { confirmation: 'yes' }, { confirmation: 1 }, 'not json']) {
      const res = await call({ Authorization: 'Bearer token.member-a' }, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ ok: false, error: 'Type DELETE to confirm' });
    }
    expect(deletedLogins).toEqual([]);
  });

  it('refuses a coach (only member accounts are deleted here)', async () => {
    const res = await call({ Authorization: 'Bearer token.coach-c' }, { confirmation: 'DELETE' });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/Only member accounts/);
    expect(deletedLogins).toEqual([]);
    expect(emails).toEqual([]);
  });

  it('says so when the login could not be deleted', async () => {
    deleteError = { message: 'boom' };
    const res = await call({ Authorization: 'Bearer token.member-a' }, { confirmation: 'DELETE' });
    expect(res.status).toBe(500);
    expect((await res.json()).ok).toBe(false);
  });

  it('never sends the token back or to Sentry', async () => {
    const res = await call({ Authorization: 'Bearer token.member-a' }, { confirmation: 'DELETE' });
    expect(JSON.stringify(await res.json())).not.toContain('token.member-a');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(JSON.stringify(captureException.mock.calls)).not.toContain('token.');
  });
});
