import { beforeEach, describe, expect, it, vi } from 'vitest';

// The web's Delete my account after the SE21 move of its core into lib/deleteSignedInMember.ts: the same confirm, checks and clean-up.
// The database and email are replaced; nothing is deleted.
let signedIn: { id: string; email: string } | null = null;
const roles: Record<string, { role: string; coach_id?: string }> = {
  'member-a': { role: 'client', coach_id: 'coach-c' },
  'member-b': { role: 'client', coach_id: 'coach-d' },
  'coach-c': { role: 'coach' },
};
const deletedLogins: string[] = [];

function table(scopedTo: () => string | null) {
  let id: string | null = null;
  const q = {
    select: () => q,
    eq: (_c: string, v: string) => {
      id = v;
      return q;
    },
    maybeSingle: async () => {
      const allowed = scopedTo();
      if (!id || (allowed !== '*' && id !== allowed)) return { data: null };
      return { data: roles[id] ?? null };
    },
  };
  return q;
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: signedIn } }) },
    from: () => table(() => signedIn?.id ?? null),
    rpc: async () => ({ data: null }),
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => table(() => '*'),
    storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ error: null }) }) },
    auth: {
      admin: {
        deleteUser: async (id: string) => {
          deletedLogins.push(id);
          return { error: null };
        },
      },
    },
  }),
}));
vi.mock('@/lib/email', () => ({ sendBroadcastEmail: vi.fn(), messageToHtml: (t: string) => t }));

import { deleteMemberAsCoach, deleteMyAccount } from './deleteAccount';

beforeEach(() => {
  signedIn = null;
  deletedLogins.length = 0;
});

describe('deleteMyAccount (web)', () => {
  it('deletes the signed-in member after DELETE is typed', async () => {
    signedIn = { id: 'member-a', email: 'a@example.com' };
    expect(await deleteMyAccount('nope')).toEqual({ ok: false, error: 'Type DELETE to confirm' });
    expect(await deleteMyAccount(' delete ')).toEqual({ ok: true });
    expect(deletedLogins).toEqual(['member-a']);
  });

  it('refuses when signed out, and refuses a coach', async () => {
    expect(await deleteMyAccount('DELETE')).toEqual({ ok: false, error: 'Please sign in again' });
    signedIn = { id: 'coach-c', email: 'c@example.com' };
    expect(await deleteMyAccount('DELETE')).toMatchObject({ ok: false, error: /Only member accounts/ });
    expect(deletedLogins).toEqual([]);
  });
});

describe('deleteMemberAsCoach (unchanged)', () => {
  it('only the member\'s own coach can delete them', async () => {
    signedIn = { id: 'coach-c', email: 'c@example.com' };
    expect(await deleteMemberAsCoach('member-b', 'DELETE')).toMatchObject({ ok: false });
    expect(await deleteMemberAsCoach('member-a', 'DELETE')).toEqual({ ok: true });
    expect(deletedLogins).toEqual(['member-a']);
  });
});
