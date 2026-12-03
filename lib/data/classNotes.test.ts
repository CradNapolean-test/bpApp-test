import { describe, expect, it } from 'vitest';
import { classNote, gymClassNotes, saveClassNote, withClassNote } from './classNotes';

// A Supabase client stand-in: records each call (table, method, arguments) and answers every query with the table's result.
type Result = { data?: unknown; error?: { code?: string; message?: string } | null };
function fakeClient(results: Record<string, Result>) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  const client = {
    from(table: string) {
      const answer = Promise.resolve({ data: results[table]?.data ?? null, error: results[table]?.error ?? null });
      const chain: Record<string, unknown> = {
        then: answer.then.bind(answer),
      };
      for (const method of ['select', 'eq', 'maybeSingle', 'upsert', 'delete', 'update']) {
        chain[method] = (...args: unknown[]) => {
          calls.push({ table, method, args });
          return chain;
        };
      }
      return chain;
    },
  };
  return { client: client as never, calls };
}

const MISSING = { error: { code: 'PGRST205', message: "Could not find the table 'public.class_coach_notes'" } };

describe('session coach notes (migration 0182)', () => {
  it('reads the gym\'s notes from the coach-only table', async () => {
    const { client, calls } = fakeClient({ class_coach_notes: { data: [{ class_id: 'c1', note: 'Bring bands' }] } });
    const notes = await gymClassNotes(client, 'g1');
    expect([...notes]).toEqual([['c1', 'Bring bands']]);
    expect(calls).toContainEqual({ table: 'class_coach_notes', method: 'eq', args: ['classes.gym_id', 'g1'] });
  });

  it('before 0182 there is no table: no notes from it, and each session keeps its own column note', async () => {
    const { client } = fakeClient({ class_coach_notes: MISSING });
    const notes = await gymClassNotes(client, 'g1');
    expect(notes.size).toBe(0);
    expect(withClassNote({ id: 'c1', coach_note: 'Old note' }, notes).coach_note).toBe('Old note');
    expect(await classNote(client, 'c1', 'Old note')).toBe('Old note');
  });

  it('the table\'s note wins over the (emptied) column', async () => {
    expect(withClassNote({ id: 'c1', coach_note: null }, new Map([['c1', 'New']])).coach_note).toBe('New');
    const { client } = fakeClient({ class_coach_notes: { data: { note: 'New' } } });
    expect(await classNote(client, 'c1', null)).toBe('New');
  });

  it('any other read error is raised, not taken for "no notes"', async () => {
    const { client } = fakeClient({ class_coach_notes: { error: { code: '42501', message: 'permission denied' } } });
    await expect(gymClassNotes(client, 'g1')).rejects.toThrow();
  });

  it('saves a note to the table, trimmed, and clears a blank one there', async () => {
    const saved = fakeClient({});
    expect(await saveClassNote(saved.client, 'c1', '  Bring bands ')).toBeNull();
    const upsert = saved.calls.find((c) => c.method === 'upsert')!;
    expect(upsert.table).toBe('class_coach_notes');
    expect(upsert.args[0]).toMatchObject({ class_id: 'c1', note: 'Bring bands' });
    expect(saved.calls.some((c) => c.table === 'classes')).toBe(false);

    const cleared = fakeClient({});
    expect(await saveClassNote(cleared.client, 'c1', '   ')).toBeNull();
    expect(cleared.calls.map((c) => `${c.table}.${c.method}`)).toEqual(['class_coach_notes.delete', 'class_coach_notes.eq']);
  });

  it('before 0182 the note is saved on the session, as before', async () => {
    const { client, calls } = fakeClient({ class_coach_notes: MISSING });
    expect(await saveClassNote(client, 'c1', 'Bring bands')).toBeNull();
    expect(calls).toContainEqual({ table: 'classes', method: 'update', args: [{ coach_note: 'Bring bands' }] });
  });

  it('hands back a refused save', async () => {
    const { client } = fakeClient({ class_coach_notes: { error: { code: '42501', message: 'new row violates row-level security policy' } } });
    expect(await saveClassNote(client, 'c1', 'x')).toMatchObject({ code: '42501' });
  });
});
