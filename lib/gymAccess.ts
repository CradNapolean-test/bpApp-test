// Who may change a gym's team, and when a coach's login may be switched off (CH1). Kept as plain functions so the rules can be tested; the
// routes feed them what they read through the caller's own session and the admin client.

export interface GymManagerFacts {
  role: string | null;
  // The caller's organisation (owners only) and the organisation the gym belongs to.
  myOrganisationId: string | null;
  gymOrganisationId: string | null;
  // The caller has a membership row at this gym with the admin flag.
  isAdminOfGym: boolean;
}

// A gym admin of that gym, or the owner of the organisation the gym belongs to. Nobody else, whatever they send.
export function mayManageGym(facts: GymManagerFacts): boolean {
  if (facts.role === 'owner') return !!facts.myOrganisationId && facts.myOrganisationId === facts.gymOrganisationId;
  if (facts.role === 'coach') return facts.isAdminOfGym === true;
  return false;
}

export interface CoachFacts {
  role: string | null;
  // profiles.deactivated_at, set by remove_coach_from_gym when the coach has no gym left.
  deactivatedAt: string | null;
  // Gyms the coach still works at.
  gymCount: number;
}

export type LoginChange = { ok: true } | { ok: false; error: string };

// A login is switched off only for a coach the database has already marked as having no gym left. This stops a request that names any
// other account (an active coach, a member, an owner) from banning it.
export function mayDisableLogin(coach: CoachFacts, callerId: string, coachId: string): LoginChange {
  if (callerId === coachId) return { ok: false, error: 'You cannot switch off your own login.' };
  if (coach.role !== 'coach') return { ok: false, error: 'That account is not a coach.' };
  if (coach.gymCount > 0) return { ok: false, error: 'This coach still works at a gym. Remove them from every gym first.' };
  if (!coach.deactivatedAt) return { ok: false, error: 'This coach has not been removed from their gym yet.' };
  return { ok: true };
}

// Switching a login back on is only for a coach who was switched off.
export function mayEnableLogin(coach: CoachFacts): LoginChange {
  if (coach.role !== 'coach') return { ok: false, error: 'That account is not a coach.' };
  if (!coach.deactivatedAt) return { ok: false, error: 'That login is not switched off.' };
  return { ok: true };
}

// The gym a request names must be the one the coach was last removed from (the database's staff record, staff_activity, migration 0176):
// a gym admin or owner switches the login of their own gym's former coach only, never that of a coach removed from another gym or
// organisation. A coach removed before that record existed has no entry, so their login can't be switched here.
export function removedFromThisGym(lastRemovedGymId: string | null, gymId: string): LoginChange {
  if (lastRemovedGymId !== null && lastRemovedGymId === gymId) return { ok: true };
  return { ok: false, error: 'This coach was not removed from this gym.' };
}

export const SWITCHED_OFF_ELSEWHERE =
  "This coach's login was switched off when a gym outside your organisation removed them, so they can't be added here.";

// Add coach by email, run by the owner, for a coach whose login is switched off (they were removed from their last gym). Only the
// organisation that removed them can bring them back: their last removal on record (staff_activity's coach_removed, migration 0176) must
// be from a gym of the owner's own organisation. `lastRemoval` is null when there is no removal on record: the coach has never been in a
// gym, so no other organisation has a say. A removal whose gym no longer exists (organisation unknown) is refused.
export function mayReAddSwitchedOffCoach(lastRemoval: { gymOrganisationId: string | null } | null, myOrganisationId: string | null): LoginChange {
  if (lastRemoval === null) return { ok: true };
  if (myOrganisationId && lastRemoval.gymOrganisationId === myOrganisationId) return { ok: true };
  return { ok: false, error: SWITCHED_OFF_ELSEWHERE };
}

export interface ResetLinkFacts {
  callerId: string;
  // The caller is a gym admin of the member's gym.
  callerIsAdminOfMemberGym: boolean;
  member: { role: string | null; coachId: string | null };
}

// Who may make a password link for a member (CL6): their own coach, or an admin of their gym. The link lets whoever holds it sign in as that
// member, so it is not offered to every coach at the gym.
export function mayMakeResetLink(facts: ResetLinkFacts): boolean {
  if (facts.member.role !== 'client') return false;
  return facts.member.coachId === facts.callerId || facts.callerIsAdminOfMemberGym === true;
}

// About 100 years: Supabase has no "forever", and 'none' lifts the ban.
export const LOGIN_OFF = '876000h';
export const LOGIN_ON = 'none';
