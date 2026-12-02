import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// Migration 0181 (Build 10, the coordinator's review of 0180): a coach writing scheduled_communications directly writes only their own
// broadcasts and never the kept email list, and a group broadcast reaches only its own gym's group. Static checks on the SQL text; nothing
// here touches a database, so the trigger is never run (the "written out" test below is a copy of its rule, not the trigger itself).
const require = createRequire(import.meta.url);
const { parseFunctions, access } = require('./security-audit/parse-functions.cjs') as {
  parseFunctions: () => { name: string; key: string; file: string; body: string; securityDefiner: boolean; searchPath: string | null }[];
  access: (fn: unknown) => { anon: boolean; authenticated: boolean };
};

const dir = path.resolve(__dirname, '../migrations');
const read = (prefix: string) => fs.readFileSync(path.join(dir, fs.readdirSync(dir).find((f) => f.startsWith(prefix)) as string), 'utf8').replace(/\r\n/g, '\n');
const file = fs.readdirSync(dir).find((f) => f.startsWith('0181_'));
const raw = file ? read('0181_') : '';
const sql = raw.replace(/--.*$/gm, '');

const fns = parseFunctions();
const latest = (name: string) => {
  const matches = fns.filter((f) => f.name === name);
  if (matches.length === 0) throw new Error(`function ${name} not found in the migrations`);
  return matches[matches.length - 1];
};
const squeeze = (b: string) => b.replace(/--.*$/gm, '').replace(/\s+/g, ' ');
const code = (name: string) => squeeze(latest(name).body);
const bodyMd5 = (body: string) => createHash('md5').update(body.replace(/[ \t\n\r\f\v]+/g, ' ').replace(/^ +| +$/g, '')).digest('hex');
const bodyIn = (name: string, migration: string) => {
  const text = read(migration);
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

describe('migration 0181', () => {
  it('exists, says to apply it before the deploy, uses no temporary tables, and has read-only checks with counts', () => {
    expect(file).toBeTruthy();
    expect(sql).not.toMatch(/create\s+(?:temp|temporary)\s+table/i);
    expect(raw).toMatch(/PRE-FLIGHT \(read-only\)/);
    expect(raw).toMatch(/AFTER \(read-only\)/);
    expect(raw).toMatch(/Apply: BEFORE the deploy/);
    expect(raw).toMatch(/count\(\*\) as broadcasts/);
    expect(raw).toMatch(/scheduled_not_sent/);
    expect(raw).toMatch(/count\(\*\) as push_devices/);
  });

  it('guards communication_recipients with 0180\'s body (the live one) and its own, and its new trigger function', () => {
    const guard = /do \$guard\$([\s\S]*?)\$guard\$/.exec(sql)?.[1] ?? '';
    expect(guard).toMatch(/raise exception/);
    const before = bodyMd5(bodyIn('communication_recipients', '0180'));
    const after = bodyMd5(latest('communication_recipients').body);
    expect(before).toBe('cdf03447a1c0a05a74f071e205843cfd');
    expect(latest('communication_recipients').file).toMatch(/^0181_/);
    for (const md5 of [before, after, bodyMd5(latest('scheduled_communications_write_guard').body)]) {
      expect(guard).toContain(md5);
      expect(raw).toContain(md5);
    }
  });

  it('can be run twice and writes no data', () => {
    expect(sql).toMatch(/drop trigger if exists scheduled_communications_write_guard on public\.scheduled_communications;\s*create trigger scheduled_communications_write_guard/);
    expect([...sql.matchAll(/create\s+function/gi)]).toHaveLength(0);
    const outside = sql.replace(/\$fn\$[\s\S]*?\$fn\$|\$guard\$[\s\S]*?\$guard\$/g, '');
    expect(outside).not.toMatch(/insert\s+into|update\s+\w+\s+set|delete\s+from/i);
  });
});

describe('direct writes: your own broadcasts only, and never the kept email list', () => {
  it('the trigger, for a signed-in or signed-out caller: a new row is their own and has no kept list; an update is to their own row, keeps its coach and its list', () => {
    const body = code('scheduled_communications_write_guard');
    expect(body).toContain("if current_user in ('authenticated', 'anon') then if tg_op = 'INSERT' then");
    expect(body).toContain("if new.coach_id is distinct from auth.uid() then raise exception 'A broadcast is written by the coach who sends it'; end if; if new.email_recipients is not null then raise exception 'email_recipients is written by the send functions only'; end if;");
    expect(body).toContain("elsif tg_op = 'UPDATE' then if old.coach_id is distinct from auth.uid() then raise exception 'Only the coach who wrote a broadcast can change it'; end if; if new.coach_id is distinct from old.coach_id then raise exception 'A broadcast keeps the coach who wrote it'; end if; if new.email_recipients is distinct from old.email_recipients then raise exception 'email_recipients is written by the send functions only'; end if;");
    expect(body).toContain('return new;');
    expect(sql).toMatch(/create trigger scheduled_communications_write_guard\s+before insert or update on public\.scheduled_communications\s+for each row execute function public\.scheduled_communications_write_guard\(\);/);
  });

  it('the trigger function sees who is really writing (security invoker), and nobody can call it', () => {
    const fn = latest('scheduled_communications_write_guard');
    expect(fn.securityDefiner).toBe(false);
    expect(sql).toMatch(/security invoker/);
    expect(fn.searchPath).toBe('public');
    expect(access(fn)).toEqual({ anon: false, authenticated: false });
  });

  it('the two send functions write it as their owner (security definer), so the trigger lets them', () => {
    for (const name of ['create_communication', 'send_due_communications']) {
      expect(latest(name).securityDefiner, name).toBe(true);
      expect(code(name), name).toMatch(/email_recipients = case/);
    }
  });

  it('a copy of the rule, case by case (the SQL above is what runs; this only spells out what it means)', () => {
    type Row = { coach: string; list: string[] | null };
    const allows = (role: string, caller: string | null, op: 'INSERT' | 'UPDATE', before: Row | null, after: Row) => {
      if (!['authenticated', 'anon'].includes(role)) return true;
      if (op === 'INSERT') return after.coach === caller && after.list === null;
      return before!.coach === caller && after.coach === before!.coach && JSON.stringify(after.list) === JSON.stringify(before!.list);
    };
    const mine = { coach: 'coach-a', list: null };
    expect(allows('authenticated', 'coach-a', 'INSERT', null, { coach: 'coach-a', list: ['someone'] })).toBe(false);
    expect(allows('authenticated', 'coach-a', 'INSERT', null, { coach: 'coach-b', list: null })).toBe(false);
    expect(allows('authenticated', 'coach-a', 'UPDATE', { coach: 'coach-b', list: null }, { coach: 'coach-b', list: null })).toBe(false);
    expect(allows('authenticated', 'coach-a', 'UPDATE', mine, { coach: 'coach-b', list: null })).toBe(false);
    expect(allows('authenticated', 'coach-a', 'UPDATE', mine, { coach: 'coach-a', list: ['x'] })).toBe(false);
    expect(allows('anon', null, 'INSERT', null, { coach: 'coach-a', list: null })).toBe(false);
    expect(allows('authenticated', 'coach-a', 'INSERT', null, mine)).toBe(true); // a coach's own row, as before
    expect(allows('authenticated', 'coach-a', 'UPDATE', mine, mine)).toBe(true); // e.g. recording the email outcome of a send-now
    expect(allows('postgres', null, 'UPDATE', mine, { coach: 'coach-a', list: ['a'] })).toBe(true); // inside the send functions
    expect(allows('service_role', null, 'UPDATE', mine, mine)).toBe(true); // the job
  });

  it('the app\'s only direct write (the email outcome of a send-now) is on the coach\'s own new row, so the trigger allows it', () => {
    const compose = fs.readFileSync(path.resolve(__dirname, '../../lib/data/communications.ts'), 'utf8');
    expect(compose).toMatch(/await recordEmailOutcome\(supabase, result\.id, sent, 0\);/);
    const record = fs.readFileSync(path.resolve(__dirname, '../../lib/emailRecord.ts'), 'utf8');
    expect(record).not.toMatch(/coach_id|email_recipients/);
  });
});

describe('a group broadcast reaches only its own gym\'s group', () => {
  it('communication_recipients needs the group to be the broadcast\'s gym\'s; everything else is 0180\'s', () => {
    const now = code('communication_recipients');
    expect(now).toContain("p_target = 'group' and exists (select 1 from client_groups g where g.id = p_group and g.gym_id = p_gym) and exists (select 1 from client_group_members m where m.group_id = p_group and m.client_id = c.id)");
    const was = squeeze(bodyIn('communication_recipients', '0180'));
    expect(now.replace(' and exists (select 1 from client_groups g where g.id = p_group and g.gym_id = p_gym)', '')).toBe(was);
    expect(latest('communication_recipients').securityDefiner).toBe(true);
    expect(latest('communication_recipients').searchPath).toBe('public');
    expect(access(latest('communication_recipients'))).toEqual({ anon: false, authenticated: false });
  });

  it('every caller passes the broadcast\'s own gym', () => {
    expect(code('create_communication')).toContain('public.communication_recipients(v_gym, auth.uid(), p_target, p_group)');
    expect(code('send_due_communications')).toContain('public.communication_recipients(v_comm.gym_id, v_comm.coach_id, v_comm.target_type, v_comm.target_group_id)');
  });
});
