import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase/admin';
import { messageToHtml, sendBroadcastEmail } from '@/lib/email';
import { fail, ok, type ActionResult } from '@/lib/data/result';

// The one way a member's account is deleted, shared by the web's "Delete my account" (lib/data/deleteAccount.ts, a server action) and
// the phone app's (app/api/phone/delete-account/route.ts, called with the member's own access token, SE21). Server-only, and NOT a
// 'use server' module on purpose: these take a database client and a member id, so they must never be callable from a browser.

// Buckets that hold a member's files. Every upload path starts with the member's id (`<id>/<file>`).
export const MEMBER_BUCKETS = ['progress-photos', 'inbody-scans', 'food-photos', 'chat-photos', 'voice-notes'];

export const DELETE_CONFIRM_MESSAGE = 'Type DELETE to confirm';
export const ONLY_MEMBERS_MESSAGE = 'Only member accounts can be deleted here. Ask the gym to remove this account.';

export const isDeleteConfirmed = (confirmation: unknown): boolean =>
  typeof confirmation === 'string' && confirmation.trim().toUpperCase() === 'DELETE';

// Deletes the signed-in member's account and everything of theirs: their profile and every row hanging off it (logs, photos, messages,
// bookings, credits history, results, phones registered for push...) go through the database's cascades, their files are removed from
// storage, and the login itself is deleted. It cannot be undone. Members only: coach and owner accounts own other people's records and
// are removed by an admin.
//
// `supabase` is the member's own client (their session cookie on the web, their access token from the phone) and `user` is who that
// session belongs to, as the auth server confirmed it: the account deleted is always that one, never one named in the request.
//
// This does NOT cancel a membership: the gym still handles that by phone, and both apps say so.
export async function deleteSignedInMember(supabase: SupabaseClient, user: { id: string; email?: string | null }, confirmation: unknown): Promise<ActionResult> {
  if (!isDeleteConfirmed(confirmation)) return { ok: false, error: DELETE_CONFIRM_MESSAGE };

  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle();
  if (profile?.role !== 'client') return { ok: false, error: ONLY_MEMBERS_MESSAGE };

  // Best effort: tell the coach before the data is gone (their name comes from the profile we are about to delete).
  try {
    const [{ data: coachEmail }, { data: cp }] = await Promise.all([
      supabase.rpc('get_my_coach_email'),
      supabase.from('client_profiles').select('name').eq('client_id', user.id).maybeSingle(),
    ]);
    if (coachEmail) {
      await sendBroadcastEmail(
        [{ email: coachEmail as string }],
        'A member deleted their account',
        messageToHtml(`${(cp?.name as string | null) ?? user.email ?? 'A member'} deleted their account and data from the app. If they also want their membership cancelled, that still goes through the gym.`)
      );
    }
  } catch {
    // Never blocks the deletion.
  }

  const error = await removeMember(user.id);
  if (error) return fail(error, 'Could not delete your account. Please contact the gym.');
  return ok();
}

// Removes a member's files from storage, then their login. Deleting the login deletes the profile (profiles.id references auth.users on
// delete cascade) and, through it, the member's rows in every other table. Returns the error from deleting the login, or null when the
// member is gone.
export async function removeMember(memberId: string): Promise<{ message?: string } | null> {
  const admin = createAdminClient();

  // Files first, so nothing is left behind if the login deletion succeeds.
  for (const bucket of MEMBER_BUCKETS) {
    for (;;) {
      const { data: files, error } = await admin.storage.from(bucket).list(memberId, { limit: 100 });
      if (error || !files || files.length === 0) break;
      const { error: removeError } = await admin.storage.from(bucket).remove(files.map((f) => `${memberId}/${f.name}`));
      if (removeError) break; // do not loop forever on a stuck file; the account deletion below still goes ahead
    }
  }

  const { error } = await admin.auth.admin.deleteUser(memberId);
  return error ?? null;
}
