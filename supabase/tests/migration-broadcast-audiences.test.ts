import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { audienceMatch, counts, recipients, send, type ModelMember, type ModelPlan } from './broadcastAudienceModel';

// Migration 0180 (RO11, broadcast audiences). The rules are tested on an in-memory copy (broadcastAudienceModel.ts); the static checks below
// make sure the SQL still has the expressions that copy mirrors. Nothing here touches a database.
const require = createRequire(import.meta.url);
const { parseFunctions, access } = require('./security-audit/parse-functions.cjs') as {
  parseFunctions: () => { name: string; key: string; file: string; body: string; securityDefiner: boolean; searchPath: string | null }[];
  access: (fn: unknown) => { anon: boolean; authenticated: boolean };
};

const dir = path.resolve(__dirname, '../migrations');
const file = fs.readdirSync(dir).find((f) => f.startsWith('0180_'));
const raw = file ? fs.readFileSync(path.join(dir, file), 'utf8').replace(/\r\n/g, '\n') : '';
const sql = raw.replace(/--.*$/gm, '');

const fns = parseFunctions();
const latest = (name: string) => {
  const matches = fns.filter((f) => f.name === name);
  if (matches.length === 0) throw new Error(`function ${name} not found in the migrations`);
  return matches[matches.length - 1];
};
// Comments out, spaces squeezed, so a test reads the code as one line.
const code = (name: string) => latest(name).body.replace(/--.*$/gm, '').replace(/\s+/g, ' ');
const bodyMd5 = (body: string) => createHash('md5').update(body.replace(/[ \t\n\r\f\v]+/g, ' ').replace(/^ +| +$/g, '')).digest('hex');
const bodyIn = (name: string, migration: string) => {
  const text = fs.readFileSync(path.join(dir, fs.readdirSync(dir).find((f) => f.startsWith(migration)) as string), 'utf8').replace(/\r\n/g, '\n');
  const re = new RegExp(String.raw`create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?` + name + String.raw`\s*\([\s\S]*?\)\s*(?:returns[\s\S]*?)?(\$[a-z_]*\$)`, 'ig');
  let m: RegExpExecArray | null;
  let body: string | null = null;
  while ((m = re.exec(text))) {
    const start = m.index + m[0].length;
    const end = text.indexOf(m[1], start);
    body = text.slice(start, end);
    re.lastIndex = end + m[1].length;
  }
  if (body == null) throw new Error(`${name} not found in ${migration}`);
  return body;
};

const NEW_TARGETS = ['my_plan_ended', 'my_plan_ending', 'my_not_booked', 'gym_plan_ended', 'gym_plan_ending', 'gym_not_booked'];

// ---------- the rules, on the in-memory copy ----------

const TODAY = '2026-12-02';
const plan = (p: Partial<ModelPlan>): ModelPlan => ({ startedAt: '2026-01-01', endedAt: null, scheduledEnd: null, perWeek: 2, ...p });
const member = (id: string, p: Partial<ModelMember> = {}): ModelMember => ({
  id,
  coachId: 'coach-a',
  gymId: 'gym-1',
  today: TODAY,
  plans: [],
  ledger: [],
  bookings: [],
  ...p,
});

describe('plan ended in the last 30 days', () => {
  it('a member with no current plan whose plan ended between 30 days ago and today', () => {
    expect(audienceMatch(member('m', { plans: [plan({ endedAt: '2026-11-02' })] }), 'plan_ended')).toBe(true); // 30 days ago
    expect(audienceMatch(member('m', { plans: [plan({ endedAt: TODAY })] }), 'plan_ended')).toBe(true);
    expect(audienceMatch(member('m', { plans: [plan({ endedAt: '2026-11-01' })] }), 'plan_ended')).toBe(false); // 31 days ago
    expect(audienceMatch(member('m'), 'plan_ended')).toBe(false); // never had a plan
  });

  it('not a member on a plan again, even one that starts later, or one who only changed plan', () => {
    const changed = [plan({ endedAt: '2026-11-20' }), plan({ startedAt: '2026-11-20' })];
    expect(audienceMatch(member('m', { plans: changed }), 'plan_ended')).toBe(false);
    const comingBack = [plan({ endedAt: '2026-11-20' }), plan({ startedAt: '2026-12-10' })];
    expect(audienceMatch(member('m', { plans: comingBack }), 'plan_ended')).toBe(false);
  });

  it('uses the member\'s own gym\'s day', () => {
    const m = member('m', { plans: [plan({ endedAt: '2026-11-02' })] });
    expect(audienceMatch({ ...m, today: '2026-12-03' }, 'plan_ended')).toBe(false);
  });
});

describe('plan ends in the next 14 days', () => {
  it('a current plan whose last day is from today to 14 days ahead', () => {
    expect(audienceMatch(member('m', { plans: [plan({ scheduledEnd: TODAY })] }), 'plan_ending')).toBe(true);
    expect(audienceMatch(member('m', { plans: [plan({ scheduledEnd: '2026-12-16' })] }), 'plan_ending')).toBe(true); // 14 days
    expect(audienceMatch(member('m', { plans: [plan({ scheduledEnd: '2026-12-17' })] }), 'plan_ending')).toBe(false); // 15 days
    expect(audienceMatch(member('m', { plans: [plan({ scheduledEnd: '2026-12-01' })] }), 'plan_ending')).toBe(false); // yesterday
  });

  it('not an ongoing plan, or one already ended', () => {
    expect(audienceMatch(member('m', { plans: [plan({})] }), 'plan_ending')).toBe(false);
    expect(audienceMatch(member('m', { plans: [plan({ endedAt: TODAY, scheduledEnd: TODAY })] }), 'plan_ending')).toBe(false);
  });
});

describe('not booked in 14 days, counting only members who can book', () => {
  const onPlan = [plan({})];

  it('a member on a started plan with weekly credits and nothing booked from 14 days ago onwards', () => {
    expect(audienceMatch(member('m', { plans: onPlan }), 'not_booked')).toBe(true);
    expect(audienceMatch(member('m', { plans: onPlan, bookings: [{ date: '2026-11-17', status: 'booked' }] }), 'not_booked')).toBe(true); // 15 days
  });

  it('not a member with a session in the last 14 days, or one booked ahead, or a waitlist place', () => {
    expect(audienceMatch(member('m', { plans: onPlan, bookings: [{ date: '2026-11-18', status: 'booked' }] }), 'not_booked')).toBe(false); // 14 days
    expect(audienceMatch(member('m', { plans: onPlan, bookings: [{ date: '2026-12-09', status: 'booked' }] }), 'not_booked')).toBe(false);
    expect(audienceMatch(member('m', { plans: onPlan, bookings: [{ date: '2026-12-01', status: 'waitlist' }] }), 'not_booked')).toBe(false);
  });

  it('a cancelled booking does not count as booked', () => {
    expect(audienceMatch(member('m', { plans: onPlan, bookings: [{ date: '2026-12-01', status: 'cancelled' }] }), 'not_booked')).toBe(true);
  });

  it('only members who can book: credits left also count, a plan with no weekly credits or not started yet does not', () => {
    expect(audienceMatch(member('m', { ledger: [5, -2] }), 'not_booked')).toBe(true);
    expect(audienceMatch(member('m', { ledger: [2, -2] }), 'not_booked')).toBe(false);
    expect(audienceMatch(member('m'), 'not_booked')).toBe(false);
    expect(audienceMatch(member('m', { plans: [plan({ perWeek: 0 })] }), 'not_booked')).toBe(false);
    expect(audienceMatch(member('m', { plans: [plan({ startedAt: '2026-12-05' })] }), 'not_booked')).toBe(false);
    expect(audienceMatch(member('m', { plans: [plan({ endedAt: '2026-11-30' })] }), 'not_booked')).toBe(false);
  });

  it('an unknown rule matches nobody', () => {
    expect(audienceMatch(member('m', { plans: onPlan }), 'everyone')).toBe(false);
  });
});

// ---------- who may reach whom ----------

// Coach A at gym 1 has m1 (plan ended), m2 (plan ending) and m5 (plan ended, at gym 2). Coach B at gym 1 has m3 (plan ended) and m4 (not
// booked). m6 is at gym 2 with coach B.
const people: ModelMember[] = [
  member('m1', { plans: [plan({ endedAt: '2026-11-25' })] }),
  member('m2', { plans: [plan({ scheduledEnd: '2026-12-10' })], bookings: [{ date: '2026-12-01', status: 'booked' }] }),
  member('m3', { coachId: 'coach-b', plans: [plan({ endedAt: '2026-11-25' })] }),
  member('m4', { coachId: 'coach-b', plans: [plan({})] }),
  member('m5', { gymId: 'gym-2', plans: [plan({ endedAt: '2026-11-25' })] }),
  member('m6', { coachId: 'coach-b', gymId: 'gym-2', plans: [plan({ endedAt: '2026-11-25' })] }),
];

describe('who each audience reaches (today\'s rules on who a coach may reach are kept)', () => {
  it('"my members" narrowed: the coach\'s own members only, as "my clients" (any gym)', () => {
    expect(recipients(people, 'gym-1', 'coach-a', 'my_plan_ended', null)).toEqual(['m1', 'm5']);
    expect(recipients(people, 'gym-1', 'coach-a', 'my_plan_ending', null)).toEqual(['m2']);
    expect(recipients(people, 'gym-1', 'coach-a', 'my_not_booked', null)).toEqual([]);
    expect(recipients(people, 'gym-1', 'coach-b', 'my_not_booked', null)).toEqual(['m4']);
  });

  it('"whole gym" narrowed: the gym\'s members, other coaches\' too, as "whole gym"', () => {
    expect(recipients(people, 'gym-1', 'coach-a', 'gym_plan_ended', null)).toEqual(['m1', 'm3']);
    expect(recipients(people, 'gym-2', 'coach-a', 'gym_plan_ended', null)).toEqual(['m5', 'm6']);
  });

  it('a narrower audience is always inside the audience it narrows', () => {
    for (const coach of ['coach-a', 'coach-b']) {
      for (const gym of ['gym-1', 'gym-2']) {
        const mine = new Set(recipients(people, gym, coach, 'my_clients', null));
        const wholeGym = new Set(recipients(people, gym, coach, 'gym', null));
        for (const f of ['plan_ended', 'plan_ending', 'not_booked']) {
          for (const id of recipients(people, gym, coach, `my_${f}`, null)) expect(mine.has(id)).toBe(true);
          for (const id of recipients(people, gym, coach, `gym_${f}`, null)) expect(wholeGym.has(id)).toBe(true);
        }
      }
    }
  });

  it('no gym or no coach reaches nobody, and an unknown target reaches nobody', () => {
    expect(recipients(people, null, 'coach-a', 'gym_plan_ended', null)).toEqual([]);
    expect(recipients(people, 'gym-1', null, 'my_plan_ended', null)).toEqual([]);
    expect(recipients(people, 'gym-1', 'coach-a', 'gym_everyone', null)).toEqual([]);
  });

  it('a gym-wide narrowed send messages only the sender\'s own members in the app and emails everyone (D21)', () => {
    expect(send(people, 'gym-1', 'coach-a', 'gym_plan_ended')).toEqual({ everyone: ['m1', 'm3'], inApp: ['m1'] });
    expect(send(people, 'gym-1', 'coach-a', 'my_plan_ended')).toEqual({ everyone: ['m1', 'm5'], inApp: ['m1', 'm5'] });
  });
});

describe('the count matches the send', () => {
  it('each count is the number the send reaches at that moment', () => {
    for (const coach of ['coach-a', 'coach-b']) {
      for (const gym of ['gym-1', 'gym-2']) {
        const c = counts(people, gym, coach);
        for (const f of ['plan_ended', 'plan_ending', 'not_booked'] as const) {
          expect(c[f].mine).toBe(send(people, gym, coach, `my_${f}`).everyone.length);
          expect(c[f].gym).toBe(send(people, gym, coach, `gym_${f}`).everyone.length);
          expect(c[f].gymOwn).toBe(send(people, gym, coach, `gym_${f}`).inApp.length);
        }
      }
    }
  });

  it('a scheduled send reaches whoever matches when it goes out, not when it was counted', () => {
    const before = counts(people, 'gym-1', 'coach-a').plan_ending.mine;
    expect(before).toBe(1);
    const later = people.map((m) => (m.id === 'm2' ? { ...m, plans: [plan({ endedAt: '2026-12-10' })], today: '2026-12-11' } : m));
    expect(send(later, 'gym-1', 'coach-a', 'my_plan_ending').everyone).toEqual([]);
    expect(send(later, 'gym-1', 'coach-a', 'my_plan_ended').everyone).toEqual(['m1', 'm2', 'm5']);
  });
});

// ---------- the SQL has what the copy mirrors ----------

describe('migration 0180', () => {
  it('exists, uses no temporary tables, and has read-only checks in its header with counts', () => {
    expect(file).toBeTruthy();
    expect(sql).not.toMatch(/create\s+(?:temp|temporary)\s+table/i);
    expect(raw).toMatch(/PRE-FLIGHT \(read-only\)/);
    expect(raw).toMatch(/AFTER \(read-only\)/);
    expect(raw).toMatch(/Apply: BEFORE the deploy/);
    expect(raw).toMatch(/count\(\*\) as broadcasts/);
    expect(raw).toMatch(/scheduled_not_sent/);
    expect(raw).toMatch(/count\(\*\) as push_devices/);
  });

  it('guards every function it replaces with its current body, and its own new bodies', () => {
    const guard = /do \$guard\$([\s\S]*?)\$guard\$/.exec(sql)?.[1] ?? '';
    expect(guard).toMatch(/raise exception/);
    for (const [name, from] of [
      ['communication_recipients', '0130'],
      ['create_communication', '0160'],
      ['send_due_communications', '0160'],
      ['register_push_device', '0113'],
    ] as const) {
      const before = bodyMd5(bodyIn(name, from));
      // 0180's own body (0181 redefines communication_recipients later; see migration-broadcast-email-guard.test.ts).
      const after = bodyMd5(bodyIn(name, '0180'));
      expect(latest(name).file, name).toMatch(name === 'communication_recipients' ? /^0181_/ : /^0180_/);
      expect(guard, `${name} before`).toContain(before);
      expect(guard, `${name} after`).toContain(after);
      expect(raw, `${name} header`).toContain(before);
      expect(raw, `${name} header`).toContain(after);
    }
    // The expected live bodies, as 0160's AFTER and the coordinator recorded them.
    expect(guard).toContain('e428390440a2329b9fc8d28635bdc974');
    expect(guard).toContain('b1e2515386a5649c8db9cd57c7daefb8');
    for (const name of ['broadcast_audience_match', 'broadcast_audience_counts', 'member_push_tokens']) {
      expect(guard, name).toContain(bodyMd5(latest(name).body));
      expect(raw, `${name} header`).toContain(bodyMd5(latest(name).body));
    }
  });

  it('adds its two columns only if they are missing, and stops when auth.sessions cannot be read', () => {
    expect(sql).toMatch(/alter table public\.scheduled_communications add column if not exists email_recipients uuid\[\];/);
    expect(sql).toMatch(/alter table public\.push_devices add column if not exists session_id uuid;/);
    const guard = /do \$guard\$([\s\S]*?)\$guard\$/.exec(sql)?.[1] ?? '';
    expect(guard).toContain("if to_regclass('auth.sessions') is null or not has_table_privilege('auth.sessions', 'select') then");
    // The columns come before the functions that write them.
    expect(sql.indexOf('add column if not exists email_recipients')).toBeLessThan(sql.indexOf('create or replace function public.create_communication'));
    expect(sql.indexOf('add column if not exists session_id')).toBeLessThan(sql.indexOf('create or replace function public.register_push_device'));
  });

  it('can be run twice: the check is dropped before it is added, and every function is create or replace', () => {
    expect(sql).toMatch(/drop constraint if exists scheduled_communications_target_type_check;\s*alter table public\.scheduled_communications\s+add constraint scheduled_communications_target_type_check/);
    expect([...sql.matchAll(/create\s+function/gi)]).toHaveLength(0);
    for (const t of ['group', 'all_clients', 'my_clients', 'gym', ...NEW_TARGETS]) expect(sql).toContain(`'${t}'`);
  });

  it('writes no broadcast, chat message or push device outside the functions', () => {
    const outside = sql.replace(/\$fn\$[\s\S]*?\$fn\$|\$\$[\s\S]*?\$\$|\$guard\$[\s\S]*?\$guard\$/g, '');
    expect(outside).not.toMatch(/insert\s+into|update\s+\w|delete\s+from/i);
  });
});

describe('the SQL rules are the copy\'s', () => {
  const match = () => code('broadcast_audience_match');

  it('broadcast_audience_match: plan ended, plan ending, not booked, in the member\'s gym\'s day', () => {
    const body = match();
    expect(body).toContain("when 'plan_ended' then not exists (select 1 from client_memberships cm where cm.client_id = p_member and cm.ended_at is null) and exists (select 1 from client_memberships cm where cm.client_id = p_member and cm.ended_at between d.today - 30 and d.today)");
    expect(body).toContain("when 'plan_ending' then exists ( select 1 from client_memberships cm where cm.client_id = p_member and cm.ended_at is null and cm.scheduled_end between d.today and d.today + 14 )");
    expect(body).toContain("cm.client_id = p_member and cm.ended_at is null and cm.started_at <= d.today and p.credits_per_week > 0");
    expect(body).toContain("or coalesce((select sum(l.delta) from credits_ledger l where l.client_id = p_member), 0) > 0");
    expect(body).toContain("b.client_id = p_member and b.status in ('booked', 'waitlist') and b.booking_date >= d.today - 14");
    expect(body).toContain('else false end, false)');
    expect(body).toContain('public.local_date((select g.timezone from profiles m join gyms g on g.id = m.gym_id where m.id = p_member)) as today');
  });

  it('communication_recipients keeps 0130\'s three targets and narrows "my clients" and "whole gym" for the new six', () => {
    const body = code('communication_recipients');
    expect(body).toContain("(p_target = 'my_clients' and c.coach_id = p_coach)");
    expect(body).toMatch(/client_gym_id\(c\.id\)\s*=\s*p_gym/);
    expect(body).toContain("p_target in ('my_plan_ended', 'my_plan_ending', 'my_not_booked') and c.coach_id = p_coach and public.broadcast_audience_match(c.id, substr(p_target, 4))");
    expect(body).toContain("p_target in ('gym_plan_ended', 'gym_plan_ending', 'gym_not_booked') and p_gym is not null and public.client_gym_id(c.id) = p_gym and public.broadcast_audience_match(c.id, substr(p_target, 5))");
    // substr(p_target, 4) of 'my_plan_ended' and substr(p_target, 5) of 'gym_plan_ended' are the rule names.
    expect('my_plan_ended'.slice(3)).toBe('plan_ended');
    expect('gym_not_booked'.slice(4)).toBe('not_booked');
  });

  it('create_communication: the caller checks are 0160\'s exactly; only the targets and D21\'s whole-gym list change', () => {
    const was = bodyIn('create_communication', '0160').replace(/--.*$/gm, '').replace(/\s+/g, ' ');
    const now = code('create_communication');
    for (const check of [
      "if v_gym is null or auth.uid() is null then raise exception 'Only a coach can send broadcasts'; end if;",
      "if coalesce(trim(p_message), '') = '' then raise exception 'Write a message first'; end if;",
      "if p_channel not in ('message', 'email', 'both') then raise exception 'Unknown channel'; end if;",
      "if p_target = 'group' and not exists (select 1 from client_groups g where g.id = p_group and g.gym_id = v_gym) then raise exception 'Group not found'; end if;",
      "if p_repeat = 'weekly' and p_send_at <= now() then raise exception 'A repeating message needs a first send time in the future'; end if;",
      'v_gym uuid := public.my_gym_id();',
    ]) {
      expect(was, check).toContain(check);
      expect(now, check).toContain(check);
    }
    expect(now).toContain("if p_target not in ('my_clients', 'gym', 'group', 'my_plan_ended', 'my_plan_ending', 'my_not_booked', 'gym_plan_ended', 'gym_plan_ending', 'gym_not_booked') then raise exception 'Unknown audience';");
    expect(now).toContain("(p_target not in ('gym', 'gym_plan_ended', 'gym_plan_ending', 'gym_not_booked') or exists (select 1 from profiles c where c.id = v_client and c.coach_id = auth.uid()))");
    // The recipients list (for the email) is filled before the D21 test, so the email still reaches everyone in the audience.
    expect(now.indexOf('v_recipients := v_recipients || v_client')).toBeLessThan(now.indexOf("p_target not in ('gym'"));
    // A narrower audience is sent once (weekly, the same members would get it every week), and its email list is kept.
    expect(now).toContain("if coalesce(p_repeat, 'none') = 'weekly' and p_target in ('my_plan_ended', 'my_plan_ending', 'my_not_booked', 'gym_plan_ended', 'gym_plan_ending', 'gym_not_booked') then raise exception 'A message to a narrower audience is sent once: it cannot repeat every week';");
    expect(now).toContain("update scheduled_communications set sent_at = now(), email_recipients = case when p_target in ('my_plan_ended', 'my_plan_ending', 'my_not_booked', 'gym_plan_ended', 'gym_plan_ending', 'gym_not_booked') and p_channel in ('email', 'both') then v_recipients end where id = v_id;");
    // Apart from those lines, the body is 0160's.
    const strip = (b: string) =>
      b
        .replace(/if p_target not in \([^)]*\) then raise exception 'Unknown audience';/, '')
        .replace(/and \(p_target (?:<> 'gym'|not in \([^)]*\)) or exists/, 'and (X or exists')
        .replace(/ if coalesce\(p_repeat, 'none'\) = 'weekly' and p_target in \([^)]*\) then raise exception '[^']*'; end if;/, '')
        .replace(/update scheduled_communications set sent_at = now\(\), email_recipients = case [^;]* end where id = v_id;/, 'update scheduled_communications set sent_at = now() where id = v_id;');
    expect(strip(now)).toBe(strip(was));
    expect(access(latest('create_communication'))).toEqual({ anon: false, authenticated: true });
  });

  it('send_due_communications: 0160\'s body, with the gym-wide targets in D21\'s list', () => {
    const was = bodyIn('send_due_communications', '0160').replace(/--.*$/gm, '').replace(/\s+/g, ' ');
    const now = code('send_due_communications');
    expect(now).toContain("where v_comm.target_type not in ('gym', 'all_clients', 'gym_plan_ended', 'gym_plan_ending', 'gym_not_booked') or exists (select 1 from profiles c where c.id = r.id and c.coach_id = v_comm.coach_id)");
    // A narrower one-off send keeps who it reached, worked out by the same function, for the email pass and any retry.
    expect(now).toContain("update scheduled_communications set sent_at = now(), email_recipients = case when v_comm.target_type in ('my_plan_ended', 'my_plan_ending', 'my_not_booked', 'gym_plan_ended', 'gym_plan_ending', 'gym_not_booked') and v_comm.channel in ('email', 'both') then array(select r.id from public.communication_recipients(v_comm.gym_id, v_comm.coach_id, v_comm.target_type, v_comm.target_group_id) as r(id)) end where id = v_comm.id;");
    const strip = (b: string) =>
      b
        .replace(/where v_comm\.target_type not in \([^)]*\)/, 'X')
        .replace(/update scheduled_communications set sent_at = now\(\), email_recipients = case [\s\S]*? end where id = v_comm\.id;/, 'update scheduled_communications set sent_at = now() where id = v_comm.id;');
    expect(strip(now)).toBe(strip(was));
    expect(access(latest('send_due_communications'))).toEqual({ anon: false, authenticated: false });
  });

  it('broadcast_audience_counts counts through communication_recipients, the function the send uses, with D21\'s own-member test', () => {
    const body = code('broadcast_audience_counts');
    expect(body).toContain("if v_gym is null or v_me is null then raise exception 'Only a coach can send broadcasts';");
    expect(body).toContain('v_gym uuid := public.my_gym_id();');
    expect(body).toContain("foreach v_filter in array array['plan_ended', 'plan_ending', 'not_booked']");
    expect(body).toContain("'mine', (select count(*) from public.communication_recipients(v_gym, v_me, 'my_' || v_filter, null))");
    expect(body).toContain("from public.communication_recipients(v_gym, v_me, 'gym_' || v_filter, null) as r(id) left join profiles c on c.id = r.id");
    expect(body).toContain("'gymOwn', count(*) filter (where c.coach_id = v_me)");
    // The send asks communication_recipients with the coach's active gym and the coach, as the count does.
    expect(code('create_communication')).toContain('public.communication_recipients(v_gym, auth.uid(), p_target, p_group)');
    expect(code('send_due_communications')).toContain('public.communication_recipients(v_comm.gym_id, v_comm.coach_id, v_comm.target_type, v_comm.target_group_id)');
  });
});

describe('who can call what', () => {
  it('the helpers are not callable by anyone signed in; the counts are for signed-in users and refuse non-coaches', () => {
    for (const name of ['broadcast_audience_match', 'communication_recipients']) {
      const fn = latest(name);
      expect(fn.securityDefiner, name).toBe(true);
      expect(fn.searchPath, name).toBe('public');
      expect(access(fn), name).toEqual({ anon: false, authenticated: false });
    }
    const counter = latest('broadcast_audience_counts');
    expect(counter.securityDefiner).toBe(true);
    expect(counter.searchPath).toBe('public');
    expect(access(counter)).toEqual({ anon: false, authenticated: true });
    for (const name of ['create_communication', 'send_due_communications']) {
      expect(latest(name).securityDefiner, name).toBe(true);
      expect(latest(name).searchPath, name).toBe('public');
    }
  });

  it('a member has no coach gym, so every broadcast function refuses them (my_gym_id is coach-only)', () => {
    const myGym = code('my_gym_id');
    expect(myGym).toContain("select gym_id from profiles where id = auth.uid() and role = 'coach';");
    expect(code('create_communication')).toContain("if v_gym is null or auth.uid() is null then raise exception 'Only a coach can send broadcasts';");
    expect(code('broadcast_audience_counts')).toContain("if v_gym is null or v_me is null then raise exception 'Only a coach can send broadcasts';");
  });
});

describe('phones only while their sign-in lives (SE21)', () => {
  it('register_push_device is 0113\'s with the session kept; its checks are unchanged', () => {
    const was = bodyIn('register_push_device', '0113').replace(/--.*$/gm, '').replace(/\s+/g, ' ');
    const now = code('register_push_device');
    for (const check of [
      "if v_me is null then raise exception 'Not authorized'; end if;",
      "if v_role is distinct from 'client' then raise exception 'Only members can register a phone for push notifications'; end if;",
      "if p_platform is null or p_platform not in ('ios', 'android') then raise exception 'The platform must be ios or android'; end if;",
      'delete from push_devices where expo_token = p_token and client_id <> v_me;',
    ]) {
      expect(was, check).toContain(check);
      expect(now, check).toContain(check);
    }
    expect(now).toContain("v_session uuid := case when (auth.jwt() ->> 'session_id') ~");
    expect(now).toContain('insert into push_devices (client_id, expo_token, platform, device_name, session_id)');
    expect(now).toContain('session_id = excluded.session_id,');
    const strip = (b: string) =>
      b
        .replace(/ v_session uuid := case [^;]*;/, '')
        .replace('insert into push_devices (client_id, expo_token, platform, device_name, session_id)', 'insert into push_devices (client_id, expo_token, platform, device_name)')
        .replace(", v_session)", ')')
        .replace(' session_id = excluded.session_id,', '');
    expect(strip(now)).toBe(strip(was));
    expect(access(latest('register_push_device'))).toEqual({ anon: false, authenticated: true });
  });

  it('member_push_tokens gives only the member\'s phones whose sign-in session still exists, and only to the server', () => {
    const fn = latest('member_push_tokens');
    expect(fn.file).toMatch(/^0180_/);
    expect(fn.securityDefiner).toBe(true);
    expect(fn.searchPath).toBe('public');
    expect(access(fn)).toEqual({ anon: false, authenticated: false });
    const body = code('member_push_tokens');
    expect(body).toContain('where d.client_id = p_member and d.session_id is not null and exists (select 1 from auth.sessions s where s.id = d.session_id and s.user_id = p_member)');
    expect(body).not.toMatch(/insert|update|delete/i);
  });
});
