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

  it('moves a note still written to the column, after the row exists, and never wipes a saved note for an empty one', () => {
    expect(code).toMatch(/after insert or update of coach_note on public\.classes\s+for each row\s+when \(new\.coach_note is not null\)/);
    const block = functionBlock('classes_move_coach_note');
    expect(block).toContain("if nullif(btrim(new.coach_note), '') is not null then");
    expect(block).not.toMatch(/delete from class_coach_notes/);
    expect(block).toContain('update classes set coach_note = null where id = new.id;');
  });
});
