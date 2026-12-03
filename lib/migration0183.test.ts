import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Migration 0183 can't run here (no database in the tests), so its shape is checked as text: the md5 guard matches 0176's body and the
// body in this file, the function stays locked down, and only the thread-reading part of coach_follow_through changed.

function readSql(file: string): string {
  return readFileSync(join(__dirname, '..', 'supabase', 'migrations', file), 'utf8').replace(/\r\n/g, '\n');
}

const sql = readSql('0183_follow_through_own_coach_messages.sql');
const code = sql.replace(/--.*$/gm, '');
const sql0176 = readSql('0176_owner_reports_follow_through_coach_change.sql');

// The function's body as the database stores it (prosrc), comments included.
function bodyOf(text: string, name: string): string {
  const start = text.search(new RegExp(`create (or replace )?function public\\.${name}\\(`));
  expect(start).toBeGreaterThan(-1);
  const open = text.indexOf('$', text.indexOf('\nas $', start));
  const tag = text.slice(open, text.indexOf('$', open + 1) + 1);
  return text.slice(open + tag.length, text.indexOf(tag, open + tag.length));
}

// The same squeeze the guard uses: md5(btrim(regexp_replace(prosrc, '\s+', ' ', 'g'))).
function md5Of(body: string): string {
  return createHash('md5').update(body.replace(/\s+/g, ' ').trim()).digest('hex');
}

const withoutComments = (body: string) => body.replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim();

describe('migration 0183, coach follow-through reads only the member and their own coach', () => {
  const was = md5Of(bodyOf(sql0176, 'coach_follow_through'));
  const now = md5Of(bodyOf(sql, 'coach_follow_through'));

  it("guards on 0176's body (was) and this file's (now), and names both in PRE-FLIGHT and AFTER", () => {
    expect(was).toBe('943e26e6511fdb39b47580577f978fc6');
    expect(code).toContain(`v_md5 not in ('${was}', '${now}')`);
    expect(sql).toContain(`-- Expected before: one row, ${was} (0176's body), true, {search_path=public}.`);
    expect(sql).toContain(`-- Expected after: one row, ${now} (this file's body), true, {search_path=public}.`);
  });

  it('is still security definer with a fixed search path, and only signed-in users can run it', () => {
    const start = code.indexOf('create or replace function public.coach_follow_through(p_gym uuid)');
    const header = code.slice(start, code.indexOf('as $fn$', start));
    expect(header).toContain('security definer');
    expect(header).toContain('set search_path = public');
    expect(code).toContain('revoke execute on function public.coach_follow_through(uuid) from public, anon;');
    expect(code).toContain('grant execute on function public.coach_follow_through(uuid) to authenticated;');
  });

  it('keeps only the member\'s own messages and their own coach\'s, after working out bulk over every message', () => {
    const b = withoutComments(bodyOf(sql, 'coach_follow_through'));
    expect(b).toContain(
      'from ( select cm.id, cm.client_id, cm.sender_id, cm.created_at, (cm.sender_id = cm.client_id) as from_member, ' +
        '(cm.sender_id <> cm.client_id and count(*) over (partition by cm.sender_id, cm.created_at) > 1) as bulk ' +
        'from chat_messages cm where cm.client_id in (select gm.id from gym_members gm) ) a ' +
        'join gym_members gm on gm.id = a.client_id where a.from_member or a.sender_id = gm.coach_id ) m0'
    );
  });

  it("changes nothing else in 0176's code: the permission check, check-ins, waiting, replies and what it hands out", () => {
    const before = withoutComments(bodyOf(sql0176, 'coach_follow_through'));
    const after = withoutComments(bodyOf(sql, 'coach_follow_through'));
    const oldMsgs =
      'from ( select cm.id, cm.client_id, cm.sender_id, cm.created_at, (cm.sender_id = cm.client_id) as from_member, ' +
      '(cm.sender_id <> cm.client_id and count(*) over (partition by cm.sender_id, cm.created_at) > 1) as bulk ' +
      'from chat_messages cm where cm.client_id in (select gm.id from gym_members gm) ) m0';
    const newMsgs =
      'from ( select a.id, a.client_id, a.sender_id, a.created_at, a.from_member, a.bulk from ( select cm.id, cm.client_id, cm.sender_id, ' +
      'cm.created_at, (cm.sender_id = cm.client_id) as from_member, ' +
      '(cm.sender_id <> cm.client_id and count(*) over (partition by cm.sender_id, cm.created_at) > 1) as bulk ' +
      'from chat_messages cm where cm.client_id in (select gm.id from gym_members gm) ) a ' +
      'join gym_members gm on gm.id = a.client_id where a.from_member or a.sender_id = gm.coach_id ) m0';
    expect(before).toContain(oldMsgs);
    expect(after).toBe(before.replace(oldMsgs, newMsgs));
  });

  it('stops before changing anything when the function is not the expected one', () => {
    const guardEnd = code.indexOf('$guard$;', code.indexOf('do $guard$') + 10);
    expect(guardEnd).toBeGreaterThan(-1);
    expect(guardEnd).toBeLessThan(code.indexOf('create or replace function public.coach_follow_through'));
    expect(code).toContain("raise exception 'coach_follow_through is missing or has more than one version, so nothing was changed.';");
  });
});
