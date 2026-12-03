import type { SupabaseClient } from '@supabase/supabase-js';
import { raise } from './errors';

// A session's coach note (typed on the session in the Timetable, CS4) lives in class_coach_notes (migration 0182), which only the coaches
// of the session's gym can read. It used to be classes.coach_note, and members read classes (the phone app's timetable reads every
// column), so the note reached them through the API. 0182 copies the notes over and keeps classes.coach_note empty from then on.
// Until 0182 is applied the table is not there: these read and write classes.coach_note as before, so the app works either side of it.
// Not a 'use server' module: nothing here is called from the browser.

const MISSING_TABLE = new Set(['42P01', 'PGRST205']);

function isMissingTable(error: { code?: string | null } | null | undefined): boolean {
  return !!error?.code && MISSING_TABLE.has(error.code);
}

// The notes of a gym's sessions, by session id. Empty before 0182 (each session's own coach_note is used then).
export async function gymClassNotes(supabase: SupabaseClient, gymId: string): Promise<Map<string, string>> {
  const { data, error } = await supabase.from('class_coach_notes').select('class_id, note, classes!inner(gym_id)').eq('classes.gym_id', gymId);
  if (error) {
    if (isMissingTable(error)) return new Map();
    raise(error);
  }
  return new Map((data ?? []).map((row) => [row.class_id as string, row.note as string]));
}

// One session's note, or null. Before 0182, the session's own coach_note.
export async function classNote(supabase: SupabaseClient, classId: string, columnNote: string | null): Promise<string | null> {
  const { data, error } = await supabase.from('class_coach_notes').select('note').eq('class_id', classId).maybeSingle();
  if (error) {
    if (isMissingTable(error)) return columnNote;
    raise(error);
  }
  return (data?.note as string | undefined) ?? columnNote;
}

// A session with its note where the coach screens expect it (coach_note), from the coach-only table when it has one.
export function withClassNote<T extends { id: string; coach_note: string | null }>(row: T, notes: Map<string, string>): T {
  return { ...row, coach_note: notes.get(row.id) ?? row.coach_note ?? null };
}

// Saves (or clears, when blank) a session's note. Returns the error, if any, for the caller's own result.
export async function saveClassNote(supabase: SupabaseClient, classId: string, note: string | null): Promise<{ message?: string; code?: string } | null> {
  const text = note?.trim() || null;
  const { error } = text
    ? await supabase.from('class_coach_notes').upsert({ class_id: classId, note: text, updated_at: new Date().toISOString() }, { onConflict: 'class_id' })
    : await supabase.from('class_coach_notes').delete().eq('class_id', classId);
  if (!isMissingTable(error)) return error;
  const { error: columnError } = await supabase.from('classes').update({ coach_note: text }).eq('id', classId);
  return columnError;
}
