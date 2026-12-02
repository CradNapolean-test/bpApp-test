'use server';

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { deleteSignedInMember, DELETE_CONFIRM_MESSAGE, isDeleteConfirmed, removeMember } from '@/lib/deleteSignedInMember';
import { fail, ok, type ActionResult } from './result';

// Deletes the signed-in member's account and everything of theirs (lib/deleteSignedInMember.ts, which the phone app's delete uses too,
// SE21): their profile and every row hanging off it go through the database's cascades, their files are removed from storage, and the
// login itself is deleted. It cannot be undone. Members only.
//
// This does NOT cancel a membership: the gym still handles that by phone, and the screen says so.
export async function deleteMyAccount(confirmation: string): Promise<ActionResult> {
  if (!isDeleteConfirmed(confirmation)) return { ok: false, error: DELETE_CONFIRM_MESSAGE };

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  const user = auth.user;
  if (!user) return { ok: false, error: 'Please sign in again' };

  return deleteSignedInMember(supabase, user, confirmation);
}

// The coach deletes one of their own members, with no request from the member: someone who has left, a duplicate,
// a test account. Same clean-up as deleteMyAccount (files, login, every row through the cascades) and just as final.
// Only the member's own coach may do it; a colleague at the same gym only has read access to the member, and coach
// or owner accounts can never be deleted here. Every check is made again on the server with the service-role
// client, so a tampered request for someone else's member, or for a coach, is refused.
//
// The member is not emailed and their membership is not cancelled: the coach handles both with them directly.
export async function deleteMemberAsCoach(clientId: string, confirmation: string): Promise<ActionResult> {
  if (!isDeleteConfirmed(confirmation)) return { ok: false, error: DELETE_CONFIRM_MESSAGE };
  if (typeof clientId !== 'string' || clientId.length === 0) return { ok: false, error: 'Member not found' };

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  const user = auth.user;
  if (!user) return { ok: false, error: 'Please sign in again' };
  if (clientId === user.id) return { ok: false, error: 'You cannot delete your own account here.' };

  const admin = createAdminClient();
  const [{ data: caller }, { data: target }] = await Promise.all([
    admin.from('profiles').select('role').eq('id', user.id).maybeSingle(),
    admin.from('profiles').select('role, coach_id').eq('id', clientId).maybeSingle(),
  ]);
  if (caller?.role !== 'coach') return { ok: false, error: 'Only coaches can delete members.' };
  if (!target || target.role !== 'client') return { ok: false, error: 'Member not found' };
  if (target.coach_id !== user.id) return { ok: false, error: "Only this member's own coach can delete them." };

  const error = await removeMember(clientId);
  if (error) return fail(error, 'Could not delete this member. Please try again.');
  return ok();
}
