import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Migration 0182 can't run here (no database in the tests), so its shape is checked as text: the md5 guards match the bodies in the file,
// the functions are locked down, and the session notes table is for the gym's coaches only.

const sql = readFileSync(join(__dirname, '..', 'supabase', 'migrations', '0182_coach_only_session_notes_and_unread.sql'), 'utf8').replace(
  /\r\n/g,
  '\n'
);
const code = sql.replace(/--.*$/gm, '');

function functionBlock(name: string): string {
  const start = code.search(new RegExp(`create (or replace )?function public\\.${name}\\(`));
  expect(start).toBeGreaterThan(-1);
  const open = code.indexOf('$', code.indexOf('\nas $', start));
  const tag = code.slice(open, code.indexOf('$', open + 1) + 1);
  return code.slice(start, code.indexOf(`${tag};`, open + tag.length) + tag.length + 1);
}

// The same squeeze the guard uses: md5(btrim(regexp_replace(prosrc, '\s+', ' ', 'g'))). Read from the file with its comments, as the
// database stores the body.
function bodyMd5(name: string): string {
  const start = sql.search(new RegExp(`create (or replace )?function public\\.${name}\\(`));
  const open = sql.indexOf('$', sql.indexOf('\nas $', start));
  const tag = sql.slice(open, sql.indexOf('$', open + 1) + 1);
  const body = sql.slice(open + tag.length, sql.indexOf(tag, open + tag.length));
  return createHash('md5').update(body.replace(/\s+/g, ' ').trim()).digest('hex');
}

describe('migration 0182, session notes for coaches only', () => {
  it('guards the trigger function with the md5 of the body in this file, and names it in the AFTER section', () => {
    const md5 = bodyMd5('classes_move_coach_note');
    expect(code).toContain(`v_md5 <> '${md5}'`);
    expect(sql).toContain(`-- Expected: one row, ${md5}, true, {search_path=public}, false.`);
  });

  it('the trigger function is security definer with a fixed search path, and nobody can call it', () => {
    const block = functionBlock('classes_move_coach_note');
    expect(block).toContain('security definer');
    expect(block).toContain('set search_path = public');
    expect(code).toContain('revoke execute on function public.classes_move_coach_note() from public, anon, authenticated;');
  });

  it('only the coaches of the session\'s gym can read or write a note, and signed-out callers have no access at all', () => {
    expect(code).toMatch(/alter table public\.class_coach_notes enable row level security;/);
    const policies = code.match(/create policy[\s\S]*?;/g) ?? [];
    expect(policies).toHaveLength(1);
    expect(policies[0]).toContain('on public.class_coach_notes for all');
    expect(policies[0]).toContain('to authenticated');
    const test = 'exists (select 1 from public.classes c where c.id = class_coach_notes.class_id and c.gym_id = public.my_gym_id())';
    expect(policies[0]).toContain(`using (${test})`);
    expect(policies[0]).toContain(`with check (${test})`);
    expect(code).toContain('revoke all on table public.class_coach_notes from public, anon, authenticated;');
    expect(code).toContain('grant select, insert, update, delete on table public.class_coach_notes to authenticated;');
  });

  it('keeps classes.coach_note (the released phone app selects every column) but empties it, after copying the notes', () => {
    expect(code).not.toMatch(/alter table (public\.)?classes[^;]*drop/i);
    expect(code).not.toMatch(/revoke[^;]*on (table )?(public\.)?classes\b/i);
    const copy = code.indexOf('insert into public.class_coach_notes (class_id, note)');
    const empty = code.indexOf('update public.classes set coach_note = null where coach_note is not null;');
    expect(copy).toBeGreaterThan(-1);
    expect(empty).toBeGreaterThan(copy);
    expect(code.slice(copy, empty)).toContain('on conflict (class_id) do nothing');
  });

  it('the copy runs after the guard, and the API is told to reload at the end', () => {
    expect(code.indexOf('$guard$;')).toBeLessThan(code.indexOf('create table if not exists public.class_coach_notes'));
    expect(code.trimEnd().endsWith("notify pgrst, 'reload schema';")).toBe(true);
  });

  it('moves a note still written to the column, after the row exists, and never wipes a saved note for an empty one', () => {
    expect(code).toMatch(/after insert or update of coach_note on public\.classes\s+for each row\s+when \(new\.coach_note is not null\)/);
    const block = functionBlock('classes_move_coach_note');
    expect(block).toContain("if nullif(btrim(new.coach_note), '') is not null then");
    expect(block).not.toMatch(/delete from class_coach_notes/);
    expect(block).toContain('update classes set coach_note = null where id = new.id;');
  });
});

describe('migration 0182, unread and Needs reply follow the member and their own coach', () => {
  it('guards both replaced functions with their latest migration\'s md5 and this file\'s', () => {
    expect(code).toContain(`('coach_unread_total', '6c16fbada6fe80de82db906120aaf9a9', '${bodyMd5('coach_unread_total')}')`);
    expect(code).toContain(`('get_coach_chat_overview', '2c3904972ac9cd552d9b88a1c004c04a', '${bodyMd5('get_coach_chat_overview')}')`);
    expect(sql).toContain(`coach_unread_total ${bodyMd5('coach_unread_total')}, get_coach_chat_overview ${bodyMd5('get_coach_chat_overview')}`);
  });

  it('both stay security definer with a fixed search path, for signed-in users only', () => {
    for (const name of ['coach_unread_total', 'get_coach_chat_overview']) {
      const block = functionBlock(name);
      expect(block).toContain('security definer');
      expect(block).toContain('set search_path = public');
      expect(code).toContain(`revoke execute on function public.${name}() from public, anon;`);
      expect(code).toContain(`grant execute on function public.${name}() to authenticated;`);
    }
  });

  it('both count only the member\'s own messages since the coach last read, for the caller\'s own members', () => {
    const total = functionBlock('coach_unread_total');
    expect(total).toContain('join profiles p on p.id = cm.client_id and p.coach_id = auth.uid()');
    expect(total).toMatch(/where cm\.sender_id = p\.id\s+and cm\.created_at > coalesce\(ct\.coach_last_read_at, '-infinity'::timestamptz\)/);
    const overview = functionBlock('get_coach_chat_overview');
    expect(overview).toMatch(/and cm\.sender_id = p\.id\s+and cm\.created_at > coalesce\(ct\.coach_last_read_at, '-infinity'::timestamptz\)/);
    expect(overview).toContain('where p.coach_id = auth.uid()');
    expect(overview).not.toMatch(/sender_id <> auth\.uid\(\)/);
  });

  it('the overview keeps its columns and adds the newest message of the member or the caller, dropped and made again', () => {
    expect(code.indexOf('drop function if exists public.get_coach_chat_overview();')).toBeLessThan(code.indexOf('create function public.get_coach_chat_overview()'));
    expect(code).toMatch(/no_reply_at timestamptz,\s+reply_sender_id uuid,\s+reply_message_at timestamptz\s+\)/);
    expect(functionBlock('get_coach_chat_overview')).toContain('and chat_messages.sender_id in (p.id, auth.uid())');
  });
});

describe('migration 0182, a login switched back on is filed under the right gym', () => {
  it('guards log_staff_login_on with 0176\'s md5 and this file\'s', () => {
    expect(code).toContain(`('log_staff_login_on', '83f610ed097ec81c60f9bb0dfc9ab3bc', '${bodyMd5('log_staff_login_on')}')`);
    expect(sql).toContain(`log_staff_login_on ${bodyMd5('log_staff_login_on')} (this file's bodies)`);
  });

  it('files it under the coach\'s active gym first, else the gym they were last removed from', () => {
    const block = functionBlock('log_staff_login_on');
    expect(block).toContain('security definer');
    expect(block).toContain('set search_path = public');
    expect(block).toMatch(/v_gym := new\.gym_id;\s+if v_gym is null then\s+select s\.gym_id into v_gym/);
    expect(block).toContain("where s.coach_id = new.id and s.action = 'coach_removed'");
    expect(code).toContain('revoke execute on function public.log_staff_login_on() from public, anon, authenticated;');
    expect(code).not.toMatch(/drop trigger if exists log_staff_login_on/);
  });
});
