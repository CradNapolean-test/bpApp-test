import { beforeEach, describe, expect, it, vi } from 'vitest';

// The Broadcasts server action and its counts, with the database replaced: nothing here reaches a real project or sends anything.
const createClient = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/server', () => ({ createClient }));
vi.mock('./gymGuard', () => ({ checkActiveGym: async () => null }));
vi.mock('./coach', () => ({ resolveScopingGymId: async () => 'gym-1' }));
vi.mock('@/lib/email', () => ({ sendPersonalisedEmails: vi.fn() }));
vi.mock('@/lib/emailRecord', () => ({ recordEmailOutcome: vi.fn() }));

import { composeCommunication, getAudienceCounts } from './communications';

type Rpc = (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;
const rpcCalls: { name: string; args?: Record<string, unknown> }[] = [];

function database(rpc: Rpc, headCount = 4) {
  const query: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in']) query[m] = () => query;
  query.then = (resolve: (r: unknown) => unknown) => Promise.resolve({ count: headCount, data: [], error: null }).then(resolve);
  createClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: 'coach-1', email: 'coach@example.com' } } }) },
    from: () => query,
    rpc: async (name: string, args?: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      return rpc(name, args);
    },
  });
}

const sent: Rpc = async () => ({ data: { id: 'b1', sent_now: true, recipients: [] }, error: null });
const base = { message: 'Come back soon', sendAt: new Date().toISOString(), channel: 'message' as const, repeat: 'none' as const };

beforeEach(() => {
  createClient.mockReset();
  rpcCalls.length = 0;
});

describe('composeCommunication with a narrower audience (RO11)', () => {
  it('sends the scope and the rule as one target, so the database works out who matches as it sends', async () => {
    database(sent);
    expect(await composeCommunication({ ...base, target: 'gym', filter: 'plan_ended' })).toMatchObject({ ok: true });
    expect(await composeCommunication({ ...base, target: 'my_clients', filter: 'not_booked' })).toMatchObject({ ok: true });
    expect(rpcCalls.map((c) => [c.name, c.args?.p_target, c.args?.p_group])).toEqual([
      ['create_communication', 'gym_plan_ended', null],
      ['create_communication', 'my_not_booked', null],
    ]);
  });

  it('without a rule the target is today\'s', async () => {
    database(sent);
    await composeCommunication({ ...base, target: 'gym' });
    await composeCommunication({ ...base, target: 'group', groupId: 'g1', filter: null });
    expect(rpcCalls.map((c) => [c.args?.p_target, c.args?.p_group])).toEqual([
      ['gym', null],
      ['group', 'g1'],
    ]);
  });

  it('refuses a rule on a group, an unknown rule, an unknown scope, or a weekly repeat of a narrower audience, before asking the database', async () => {
    database(sent);
    for (const input of [
      { target: 'gym' as const, filter: 'not_booked' as const, repeat: 'weekly' as const },
      { target: 'group' as const, groupId: 'g1', filter: 'plan_ended' as const },
      { target: 'gym' as const, filter: 'everyone' as never },
      { target: 'gym_plan_ended' as never },
    ]) {
      expect(await composeCommunication({ ...base, ...input })).toMatchObject({ ok: false });
    }
    expect(rpcCalls).toEqual([]);
  });
});

describe('getAudienceCounts', () => {
  const counts = { plan_ended: { mine: 2, gym: 5, gymOwn: 1 }, plan_ending: { mine: 0, gym: 1, gymOwn: 0 }, not_booked: { mine: 3, gym: 9, gymOwn: 3 } };

  it('asks the database for the narrower audiences\' counts (the same function the send uses)', async () => {
    database(async (name) => (name === 'broadcast_audience_counts' ? { data: counts, error: null } : { data: null, error: null }));
    expect(await getAudienceCounts()).toEqual({ mine: 4, gym: 4, mineAtGym: 4, filters: counts });
  });

  it('before migration 0180 (no such function) the narrower audiences are simply not offered', async () => {
    database(async () => ({ data: null, error: { message: 'Could not find the function public.broadcast_audience_counts', code: 'PGRST202' } }));
    expect(await getAudienceCounts()).toEqual({ mine: 4, gym: 4, mineAtGym: 4, filters: null });
  });

  it('a malformed answer is not trusted', async () => {
    database(async () => ({ data: { plan_ended: { mine: 1 } }, error: null }));
    expect((await getAudienceCounts()).filters).toBeNull();
  });
});
