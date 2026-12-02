import { beforeEach, describe, expect, it, vi } from 'vitest';

// The daily broadcast job's email pass, with the database and email replaced: nothing is sent or written anywhere real.
type Row = Record<string, unknown>;
let dueRows: Row[] = [];
let missingKeptColumn = false;
const recipientCalls: Row[] = [];
const emailed: string[][] = [];
const selects: string[] = [];
// Who each profile id is (role, coach, gym). Members m1 to m3 are coach-1's at gym-1 unless listed.
const people: Record<string, { role: string; coach_id: string | null; gym_id: string | null }> = {
  'other-gym': { role: 'client', coach_id: 'coach-9', gym_id: 'gym-2' },
  'other-coach': { role: 'client', coach_id: 'coach-2', gym_id: 'gym-1' },
  'mine-elsewhere': { role: 'client', coach_id: 'coach-1', gym_id: 'gym-2' },
  'a-coach': { role: 'coach', coach_id: null, gym_id: 'gym-1' },
};
const who = (id: string) => people[id] ?? { role: 'client', coach_id: 'coach-1', gym_id: 'gym-1' };

function scheduled() {
  let columns = '';
  const q: Record<string, unknown> = {};
  q.select = (c: string) => {
    columns = c;
    selects.push(c);
    return q;
  };
  for (const m of ['in', 'is', 'not', 'gte', 'eq', 'update']) q[m] = () => q;
  q.then = (resolve: (r: unknown) => unknown) =>
    Promise.resolve(
      missingKeptColumn && columns.includes('email_recipients')
        ? { data: null, error: { code: '42703', message: 'column scheduled_communications.email_recipients does not exist' } }
        : { data: dueRows.map((r) => (missingKeptColumn ? { ...r, email_recipients: undefined } : r)), error: null }
    ).then(resolve);
  return q;
}

function profiles() {
  let ids: string[] = [];
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.in = (_c: string, v: string[]) => {
    ids = v;
    return q;
  };
  q.then = (resolve: (r: unknown) => unknown) =>
    Promise.resolve({ data: ids.map((id) => ({ id, email: `${id}@example.com`, ...who(id), client_profiles: { name: id, email_notifications_enabled: true } })), error: null }).then(resolve);
  return q;
}

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: Row) => {
      if (name === 'send_due_communications') return { data: 0, error: null };
      recipientCalls.push(args);
      return { data: ['m2', 'm3'], error: null };
    },
    from: (table: string) => (table === 'scheduled_communications' ? scheduled() : profiles()),
  }),
}));
vi.mock('@/lib/cronAuth', () => ({ isAuthorizedCron: () => true }));
vi.mock('@/lib/jobRuns', () => ({ recordJobRun: async () => {} }));
vi.mock('@/lib/emailRecord', () => ({ recordEmailOutcome: async () => {} }));
vi.mock('@/lib/email', () => ({
  sendPersonalisedEmails: async (people: { email: string }[]) => {
    emailed.push(people.map((p) => p.email));
    return { sent: people.length, failed: 0, skipped: false };
  },
}));

import { GET } from './route';

const row = (id: string, target: string, kept: string[] | null): Row => ({
  id,
  coach_id: 'coach-1',
  gym_id: 'gym-1',
  message: 'Hello',
  target_type: target,
  target_group_id: null,
  sent_at: new Date().toISOString(),
  email_sent_at: null,
  email_attempts: 0,
  email_recipients: kept,
});

beforeEach(() => {
  dueRows = [];
  missingKeptColumn = false;
  recipientCalls.length = 0;
  emailed.length = 0;
  selects.length = 0;
});

describe('/api/cron/send-communications email pass (RO11)', () => {
  it('a narrower audience is emailed the list kept when it was sent, not whoever matches today', async () => {
    dueRows = [row('b1', 'gym_plan_ending', ['m1'])];
    await GET(new Request('https://app.example.com/api/cron/send-communications'));
    expect(recipientCalls).toEqual([]);
    expect(emailed).toEqual([['m1@example.com']]);
  });

  it('every other broadcast works out its list as before', async () => {
    dueRows = [row('b2', 'gym', null)];
    await GET(new Request('https://app.example.com/api/cron/send-communications'));
    expect(recipientCalls).toEqual([{ p_gym: 'gym-1', p_coach: 'coach-1', p_target: 'gym', p_group: null }]);
    expect(emailed).toEqual([['m2@example.com', 'm3@example.com']]);
  });

  it('before migration 0180 (no kept list column) it reads without it and works out the list as before', async () => {
    missingKeptColumn = true;
    dueRows = [row('b3', 'my_clients', null)];
    await GET(new Request('https://app.example.com/api/cron/send-communications'));
    expect(selects.at(-1)).not.toContain('email_recipients');
    expect(recipientCalls).toHaveLength(1);
    expect(emailed).toEqual([['m2@example.com', 'm3@example.com']]);
  });

  it('a kept list only emails members in that audience\'s scope (a second line of defence; 0181 stops anyone but the send functions writing it)', async () => {
    dueRows = [
      row('b4', 'gym_not_booked', ['m1', 'other-coach', 'other-gym', 'mine-elsewhere', 'a-coach']),
      row('b5', 'my_plan_ended', ['m1', 'other-coach', 'other-gym', 'mine-elsewhere', 'a-coach']),
    ];
    await GET(new Request('https://app.example.com/api/cron/send-communications'));
    expect(recipientCalls).toEqual([]);
    // The whole gym, narrowed: members of the broadcast's gym. My members, narrowed: the coach's own, at any gym. Never a coach.
    expect(emailed).toEqual([
      ['m1@example.com', 'other-coach@example.com'],
      ['m1@example.com', 'mine-elsewhere@example.com'],
    ]);
  });

  it('a list on a broadcast that is not a narrower audience is ignored, and its list worked out as before', async () => {
    dueRows = [row('b6', 'gym', ['other-gym'])];
    await GET(new Request('https://app.example.com/api/cron/send-communications'));
    expect(recipientCalls).toHaveLength(1);
    expect(emailed).toEqual([['m2@example.com', 'm3@example.com']]);
  });
});
