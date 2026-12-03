'use server';

import { createClient } from '@/lib/supabase/server';
import { getCurrentUser, getMyCoachProfile } from '@/lib/supabase/currentUser';
import { challengePrompt } from '@/lib/challengeCheckins';
import { EXERCISES } from '@/lib/bigDog';
import { dashboardScore } from '@/lib/bigDogConfirm';
import { isGoneQuiet, sortFollowUps, type FollowUpKind, type FollowUpReason } from '@/lib/followUp';
import { hasFoodLogged, hasLoggedData } from '@/lib/utils/dailyLog';
import { addDays, isoDateInTz, isoWeekKey, todayIsoInTz, toIsoDate, DEFAULT_TIMEZONE } from '@/lib/utils/dates';
import { minuteOfDayIn } from '@/lib/todaySessions';
import { photoCount, reviewRows, startedBy } from '@/lib/coachDashboardRules';
import { photoReviewSince, unreviewedPhotoDays } from '@/lib/photoReview';
import { coachProgrammeEndLine, needsNextProgramme, programmeEnd } from '@/lib/utils/programEnding';
import { getCoachChatOverview } from './chat';
import { getRecentActivity } from './activity';
import { getScheduleOccurrences } from './classes';
import { getRedFlagReport } from './redFlags';
import { followUpFilters, followUpOfRow, followUpSince } from './followUps';
import { MEMBERS_SELECT, MEMBERS_SELECT_BEFORE_0087, MEMBERS_SELECT_BEFORE_0166 } from './coachDashboardSelect';
import { fetchAllPages } from '@/lib/paging';
import { getCoachFollowThrough, type FollowThroughLoad } from './coachFollowThrough';
import { fail, ok } from './result';
import type { ActionResult } from './result';
import type { ReviewKind } from './coachReviews';
import type { ActivityEventRow, DailyLogRow, ScheduleOccurrence } from './types';

export type DashboardScope = 'mine' | 'gym' | 'coach';

export interface CoachOption {
  id: string;
  name: string;
}

export interface WeekCheckin {
  clientId: string;
  name: string;
  weekStart: string;
  days: number;
  // Days of that week with food on them (meal photos for a photo diary member), so "7 days logged" can't hide a week with no food.
  foodDays: number;
  mine: boolean;
}
export interface PhotoReview {
  clientId: string;
  name: string;
  dates: string[];
  photos: number;
  mine: boolean;
}
export interface FormReview {
  clientId: string;
  name: string;
  assignmentId: string;
  formName: string;
  completedAt: string;
  mine: boolean;
}
export interface NewMember {
  clientId: string;
  name: string;
  reasons: string[];
  mine: boolean;
}
export interface ScoreToVerify {
  clientId: string;
  name: string;
  exercise: string;
  result: string | null;
  mine: boolean;
  // What the dashboard's Confirm records (CV17): the exercise and the number the member logged.
  exerciseKey: string;
  value: number | null;
}
export interface ChallengeDue {
  clientId: string;
  name: string;
  membershipId: string;
  planName: string;
  milestone: 'week3' | 'final';
  week: number;
  totalWeeks: number;
  daysLeft: number | null;
  // The plan's planned last day, when there is one.
  endsOn: string | null;
  mine: boolean;
}
// A member whose workout programme ends within 7 days, or has finished, with nothing scheduled after it (TR3, CV16, D2).
export interface ProgrammeEnding {
  clientId: string;
  name: string;
  programName: string;
  lastDay: string;
  // 0 = today is the last day, negative once it has finished.
  daysLeft: number;
  // "Last day Sun 8 Nov, nothing scheduled next".
  line: string;
  mine: boolean;
}
// D19: a member who did not answer 3 check-in reminders in a row. The reminders have stopped (send_checkin_reminders, migration 0166), so
// it is the coach's turn. Drops off once they log again, or the coach marks it done.
export interface RemindersUnanswered {
  clientId: string;
  name: string;
  // The day the reminders stopped (the gym's calendar); also the "done" marker's ref.
  stoppedOn: string;
  // Their last logged day in the last 4 weeks, or null.
  lastLog: string | null;
  mine: boolean;
}
export interface UnreadThread {
  clientId: string;
  name: string;
  unread: number;
}
// "Members to check in on": the one follow-up list (lib/followUp.ts), the same members and reasons as Clients → Check in on (CL16, D28).
export type CheckReason = FollowUpKind;
export interface MemberToCheck {
  clientId: string;
  name: string;
  reasons: FollowUpReason[];
  detail: string;
}

export interface CoachDashboardData {
  scope: DashboardScope;
  isAdmin: boolean;
  coaches: CoachOption[];
  selectedCoachId: string | null;
  userId: string;
  todayIso: string;
  // The gym's timezone, for "now" on the client.
  timezone: string;
  // First name for the greeting.
  firstName: string | null;
  // Last completed week's red flags (whole gym); null when the report is not available.
  redFlags: { weekStart: string; flagged: number; toContact: number } | null;
  occurrences: ScheduleOccurrence[];
  unreadThreads: UnreadThread[];
  newMembers: NewMember[];
  checkins: WeekCheckin[];
  challengeDue: ChallengeDue[];
  programmesEnding: ProgrammeEnding[];
  remindersUnanswered: RemindersUnanswered[];
  photoReviews: PhotoReview[];
  forms: FormReview[];
  scores: ScoreToVerify[];
  toCheck: MemberToCheck[];
  stats: {
    sessionsAttended: number;
    // Last week up to the same day and time as now, so the comparison is fair on any day of the week.
    sessionsAttendedSameTimeLastWeek: number;
    avgFillPct: number | null;
    checkinsIn: number;
    checkinsOf: number;
    newMembers: number;
    membersTotal: number;
  };
  activity: ActivityEventRow[];
  nameById: Record<string, string>;
  // Profile names of the members in the activity feed, read alongside the members (the feed is gym-wide, so some are not in nameById).
  activityNames: Record<string, string>;
}

type ProfileRel<T> = T | T[] | null;
const one = <T>(v: ProfileRel<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

interface MemberRow {
  id: string;
  email: string;
  coach_id: string | null;
  created_at: string;
  client_profiles: ProfileRel<{
    name: string | null;
    nutrition_tracking_mode: string | null;
    onboarding_completed_at: string | null;
    needs_coach_review: boolean | null;
    review_reasons: string[] | null;
    checkin_reminder_days: number | null;
    // Set by send_checkin_reminders when it stops after 3 unanswered (0166); missing before 0166 is applied.
    checkin_reminders_stopped_at?: string | null;
  }>;
  client_memberships: {
    id: string;
    started_at: string;
    scheduled_end: string | null;
    ended_at: string | null;
    membership_packages: ProfileRel<{ credits_per_week: number; duration_weeks: number | null; name: string }>;
  }[] | null;
  // Only the columns hasLoggedData and the lists read (not the row's id); the meal photos as a count (photoCount).
  daily_logs: (DailyLogRow & { food_photo_entries: { count: number }[] | null })[] | null;
  nutrition_feedback: { log_date: string }[] | null;
  coach_reviews: { kind: string; ref: string }[] | null;
  form_assignments: { id: string; completed_at: string | null; form_templates: ProfileRel<{ name: string }> }[] | null;
  // Still booked, from FOLLOW_UP_WINDOW_DAYS ago onwards (followUpFilters).
  bookings: { booking_date: string; attended: boolean | null; no_show: boolean | null; class: ProfileRel<{ start_time: string | null }> }[] | null;
  credits_balance: ProfileRel<{ balance: number | null }>;
  // Holds running today.
  membership_holds: { id: string }[] | null;
  big_dog_results: { exercise_key: string; self_reported: boolean | null; result_text: string | null; result_value: number | null; created_at: string }[] | null;
  // Programmes started in the last year, each with only its highest week number (see buildQuery).
  workout_programs: { id: string; name: string; start_date: string | null; week_one: string | null; workout_program_days: { week_num: number }[] | null }[] | null;
}

const shortDay = (iso: string) =>
  new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

// Everything the coach dashboard needs in one go. `scope` narrows it to the coach's own members
// ('mine'), one coach's members ('coach', gym admins only) or the whole gym ('gym', gym admins
// only). A non-admin asking for more than their own gets their own.
export async function getCoachDashboard(requested: DashboardScope = 'mine', coachId: string | null = null): Promise<CoachDashboardData> {
  const supabase = await createClient();
  // The page has just asked who is signed in: the same answer, not a second trip to the auth server before the members are read.
  const user = await getCurrentUser();
  if (!user) throw new Error('Not authenticated');

  // The reads that do not depend on the coach's own row start now, alongside it, not after it (item 9): the timetable (the longest of
  // them), the activity feed and the names in it, and the coach's conversations when My members is asked for (a non-admin asking for
  // more gets My members too, and their conversations are read once that is known). Each has a handler from the start, so one that
  // fails before it is awaited is not reported as unhandled; awaiting the timetable below still fails the dashboard, as before.
  const occurrencesRead = getScheduleOccurrences(1, 2);
  occurrencesRead.catch(() => {});
  const activityRead = getRecentActivity(undefined, 8).catch(() => [] as ActivityEventRow[]);
  const activityNamesRead = activityRead.then(async (events): Promise<Record<string, string>> => {
    const ids = [...new Set(events.map((e) => e.client_id))];
    if (ids.length === 0) return {};
    const { data } = await supabase.from('client_profiles').select('client_id, name').in('client_id', ids);
    const names: Record<string, string> = {};
    for (const p of data ?? []) if (p.name) names[p.client_id] = p.name;
    return names;
  }).catch(() => ({}) as Record<string, string>);
  const chatEarly = requested === 'mine' ? getCoachChatOverview().catch(() => []) : null;

  // The same read as the page's "is this a coach?" check: one trip, shared.
  const me = await getMyCoachProfile();
  const gymRel = Array.isArray(me?.gym) ? me?.gym[0] : me?.gym;
  const timezone = gymRel?.timezone || DEFAULT_TIMEZONE;
  const isAdmin = !!me?.is_gym_admin;
  const scope: DashboardScope = isAdmin ? requested : 'mine';

  // Coaches at this gym (for the admin's coach picker). Read alongside the members, not before them, unless it decides whose members
  // to read (By coach with no coach chosen: the first one's).
  const readCoaches = async (): Promise<CoachOption[]> => {
    if (!isAdmin || !me?.gym_id) return [];
    const { data } = await supabase.from('profiles').select('id, email, display_name').eq('role', 'coach').eq('gym_id', me.gym_id);
    return (data ?? []).map((c) => ({ id: c.id, name: c.display_name || c.email }));
  };
  const coachesFirst = scope === 'coach' && !coachId ? await readCoaches() : null;
  const selectedCoachId = scope === 'coach' ? (coachId ?? coachesFirst?.[0]?.id ?? null) : null;

  const todayIso = todayIsoInTz(timezone);
  const thisWeek = isoWeekKey(todayIso);
  const lastWeek = toIsoDate(addDays(new Date(thisWeek + 'T00:00:00Z'), -7));
  const prevWeek = toIsoDate(addDays(new Date(thisWeek + 'T00:00:00Z'), -7));
  const prev2Week = toIsoDate(addDays(new Date(thisWeek + 'T00:00:00Z'), -14));
  // The follow-up list's window (FOLLOW_UP_WINDOW_DAYS): logs from here, the same as Clients.
  const since28 = followUpSince(todayIso);
  const since7 = toIsoDate(addDays(new Date(todayIso + 'T00:00:00Z'), -7));
  const since30 = toIsoDate(addDays(new Date(todayIso + 'T00:00:00Z'), -30));
  const since90 = toIsoDate(addDays(new Date(todayIso + 'T00:00:00Z'), -90));
  const since365 = toIsoDate(addDays(new Date(todayIso + 'T00:00:00Z'), -365));
  // "This time last week": the same weekday last week, and on that day only the sessions that had started by now.
  const sameDayLastWeek = toIsoDate(addDays(new Date(todayIso + 'T00:00:00Z'), -7));
  const nowMinute = minuteOfDayIn(timezone, new Date());

  const buildQuery = (select: string) => {
    let q = supabase
      .from('profiles')
      .select(select)
      .eq('role', 'client')
      .gte('daily_logs.log_date', since28)
      .gte('nutrition_feedback.log_date', since7)
      // Only recent rows of these, not every one ever (CW10). Forms are listed for 30 days after completion and every other review
      // marker is for something in the last three weeks (the two check-in weeks, a week's meal photos, the current challenge week),
      // and a marker is always written after the thing it marks, so 30 days of markers is all the To do can need. Peak week scores:
      // 90 days of results, so a score left unverified for longer drops off here (the member's Overview still lists it).
      .gte('form_assignments.completed_at', since30)
      .gte('big_dog_results.created_at', since90)
      // Programmes for "Programmes ending": only those started in the last year, and only each one's highest week number (one
      // day row per programme, not every day), so the end can be worked out without loading whole programmes (DB21 / CW10).
      .not('workout_programs.start_date', 'is', null)
      .gte('workout_programs.start_date', since365)
      .order('week_num', { referencedTable: 'workout_programs.workout_program_days', ascending: false })
      .limit(1, { referencedTable: 'workout_programs.workout_program_days' });
    // Bookings (still booked, 28 days back, for the follow-up list and this week's numbers) and today's holds, read as the Clients page
    // reads them.
    q = followUpFilters(q, todayIso);
    // "Reminders unanswered" markers are kept whatever their age: the To do they clear is about a member who stopped answering, which can
    // last longer than 30 days. There is one per stop, so they stay few.
    if (select.includes('coach_reviews')) q = q.or(`reviewed_at.gte.${since30},kind.eq.checkin_reminders`, { referencedTable: 'coach_reviews' });
    if (scope === 'mine') q = q.eq('coach_id', user.id);
    else if (scope === 'coach' && selectedCoachId) q = q.eq('coach_id', selectedCoachId);
    else if (me?.gym_id) q = q.eq('gym_id', me.gym_id);
    return q;
  };
  // Without migration 0087 (reviewed markers) the dashboard still loads, just with nothing
  // marked reviewed.
  // Page by page: the database stops at 1,000 rows without saying so, and a gym with more members than that lost the rest from every
  // number on this page (CM6).
  const fetchMembers = async () => {
    const read = async (select: string) => {
      const { rows, error } = await fetchAllPages((from, to) => buildQuery(select).order('id').range(from, to));
      return { data: rows, error };
    };
    const first = await read(MEMBERS_SELECT);
    if (!first.error) return first;
    // Before migration 0166 there is no checkin_reminders_stopped_at: the dashboard loads without the "Reminders unanswered" To do.
    const second = await read(MEMBERS_SELECT_BEFORE_0166);
    if (!second.error) return second;
    return read(MEMBERS_SELECT_BEFORE_0087);
  };

  const [{ data: rows, error }, occurrences, chatOverview, activity, activityNames, flagResult, coaches] = await Promise.all([
    fetchMembers(),
    occurrencesRead,
    scope === 'mine' ? (chatEarly ?? getCoachChatOverview().catch(() => [])) : Promise.resolve([]),
    activityRead,
    activityNamesRead,
    // The same gym as the timetable above (the active one), whichever gym the coach's own members are in (R36).
    getRedFlagReport(lastWeek, me?.gym_id).catch(() => ({ report: null, error: 'unavailable' })),
    coachesFirst ?? readCoaches(),
  ]);
  if (error) throw new Error(error.message);
  const members = (rows ?? []) as unknown as MemberRow[];

  const nameById: Record<string, string> = {};
  const nameOf = (m: MemberRow) => one(m.client_profiles)?.name || m.email;
  for (const m of members) nameById[m.id] = nameOf(m);
  const mine = (m: MemberRow) => m.coach_id === user.id;

  const newMembers: NewMember[] = [];
  const checkins: WeekCheckin[] = [];
  const challengeDue: ChallengeDue[] = [];
  const programmesEnding: ProgrammeEnding[] = [];
  const remindersUnanswered: RemindersUnanswered[] = [];
  const photoReviews: PhotoReview[] = [];
  const forms: FormReview[] = [];
  const scores: ScoreToVerify[] = [];
  const toCheck: MemberToCheck[] = [];
  let sessionsAttended = 0;
  let sessionsAttendedSameTimeLastWeek = 0;
  let checkinsIn = 0;
  let checkinsOf = 0;
  let newThisWeek = 0;

  for (const m of members) {
    const cp = one(m.client_profiles);
    const name = nameById[m.id];
    const logs = (m.daily_logs ?? []).filter(hasLoggedData);
    const reviewed = new Set((m.coach_reviews ?? []).map((r) => `${r.kind}|${r.ref}`));
    const onboarded = !!cp && cp.onboarding_completed_at !== null;

    if (cp?.needs_coach_review) newMembers.push({ clientId: m.id, name, reasons: cp.review_reasons ?? [], mine: mine(m) });
    if (m.created_at.slice(0, 10) >= thisWeek) newThisWeek += 1;

    // Weekly check-ins: the previous two completed weeks with anything logged, not yet reviewed.
    const inWeek = (weekStart: string) => {
      const end = toIsoDate(addDays(new Date(weekStart + 'T00:00:00Z'), 6));
      return (l: { log_date: string }) => l.log_date >= weekStart && l.log_date <= end;
    };
    const daysIn = (weekStart: string) => logs.filter(inWeek(weekStart)).length;
    const isPhotoDiary = cp?.nutrition_tracking_mode === 'photo_diary';
    const foodDaysIn = (weekStart: string) =>
      (m.daily_logs ?? []).filter(inWeek(weekStart)).filter((l) => (isPhotoDiary ? photoCount(l.food_photo_entries) > 0 : hasFoodLogged(l))).length;
    for (const weekStart of [prevWeek, prev2Week]) {
      const days = daysIn(weekStart);
      if (days > 0 && !reviewed.has(`week|${weekStart}`)) {
        checkins.push({ clientId: m.id, name, weekStart, days, foodDays: foodDaysIn(weekStart), mine: mine(m) });
      }
    }

    // Week 3, and from 10 days before the end (D5), prompts for members on a fixed-length plan (the 6 week challenge).
    for (const ms of m.client_memberships ?? []) {
      const pkg = one(ms.membership_packages);
      const prompt = challengePrompt({ ...ms, durationWeeks: pkg?.duration_weeks ?? null }, todayIso, reviewed);
      if (prompt) {
        challengeDue.push({ clientId: m.id, name, membershipId: ms.id, planName: pkg?.name ?? 'Challenge', mine: mine(m), ...prompt });
      }
    }

    // Programme ending within 7 days, or finished, with nothing scheduled next (D2): a To do until the coach schedules the next one.
    const programmeEnds = programmeEnd(
      (m.workout_programs ?? []).map((p) => ({ ...p, workout_program_days: p.workout_program_days ?? [] })),
      todayIso
    );
    const programmeDue = needsNextProgramme(programmeEnds) ? programmeEnds : null;
    const programmeLine = programmeDue ? coachProgrammeEndLine(programmeDue, shortDay) : '';
    if (programmeDue) {
      programmesEnding.push({
        clientId: m.id,
        name,
        programName: programmeDue.programName,
        lastDay: programmeDue.lastDay,
        daysLeft: programmeDue.daysLeft,
        line: programmeLine,
        mine: mine(m),
      });
    }

    // Check-ins submitted this week (progress through the week) out of members who've onboarded.
    if (onboarded) {
      checkinsOf += 1;
      if (daysIn(thisWeek) > 0) checkinsIn += 1;
    }

    // Meal photos with no feedback or review yet (photo diary members, last 7 days): the photo diary's own rule (lib/photoReview.ts),
    // so the days listed here are the days the coach's diary marks as still to review (NU28).
    if (cp?.nutrition_tracking_mode === 'photo_diary') {
      const days = unreviewedPhotoDays(
        (m.daily_logs ?? []).map((l) => ({ date: l.log_date, photos: photoCount(l.food_photo_entries) })),
        (m.coach_reviews ?? []).filter((r) => r.kind === 'diary_day').map((r) => r.ref),
        (m.nutrition_feedback ?? []).map((f) => f.log_date),
        photoReviewSince(todayIso)
      );
      if (days.length > 0) {
        photoReviews.push({ clientId: m.id, name, dates: days.map((d) => d.date), photos: days.reduce((n, d) => n + d.photos, 0), mine: mine(m) });
      }
    }

    // Completed forms waiting for a look (last 30 days).
    for (const f of m.form_assignments ?? []) {
      if (!f.completed_at || f.completed_at.slice(0, 10) < since30) continue;
      if (reviewed.has(`form|${f.id}`)) continue;
      forms.push({ clientId: m.id, name, assignmentId: f.id, formName: one(f.form_templates)?.name ?? 'Form', completedAt: f.completed_at, mine: mine(m) });
    }

    // Peak week scores the member logged themselves where the newest score is still unverified. The row names their best logged score of
    // those read (dashboardScore), the one Confirm checks again and verifies (CV17).
    const newestByExercise = new Map<string, { self_reported: boolean | null; result_text: string | null; result_value: number | null }>();
    for (const r of [...(m.big_dog_results ?? [])].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))) {
      if (!newestByExercise.has(r.exercise_key)) newestByExercise.set(r.exercise_key, r);
    }
    for (const [key, r] of newestByExercise) {
      if (r.self_reported) {
        const shown = dashboardScore(m.big_dog_results ?? [], key);
        scores.push({
          clientId: m.id,
          name,
          exercise: EXERCISES.find((e) => e.key === key)?.name ?? key,
          result: shown?.text ?? r.result_text,
          mine: mine(m),
          exerciseKey: key,
          value: shown?.value ?? null,
        });
      }
    }

    // This week against the same point last week: comparing a part week with a whole one showed a fall almost every day (UX1).
    for (const b of m.bookings ?? []) {
      // Bookings go back 28 days for the follow-up list; these numbers only look at this week and last.
      if (!b.attended || b.booking_date < prevWeek) continue;
      if (b.booking_date >= thisWeek) sessionsAttended += 1;
      else if (b.booking_date < sameDayLastWeek) sessionsAttendedSameTimeLastWeek += 1;
      // A class with no start time can't be placed before or after now, so it isn't counted as started (toMinutes reads it as midnight).
      else if (b.booking_date === sameDayLastWeek && startedBy(one(b.class)?.start_time ?? null, nowMinute)) sessionsAttendedSameTimeLastWeek += 1;
    }

    // D19: three check-in reminders unanswered, so they stopped. Until the member logs again (a log on or after the day they stopped; the
    // next run then clears the flag) or the coach marks it done. Not for a member on hold or whose reminders the coach has switched off.
    const stoppedAt = cp?.checkin_reminders_stopped_at;
    if (stoppedAt && (cp?.checkin_reminder_days ?? 3) > 0 && (m.membership_holds ?? []).length === 0) {
      const stoppedOn = isoDateInTz(new Date(stoppedAt), timezone);
      const lastLog = logs.map((l) => l.log_date).sort().at(-1) ?? null;
      if ((lastLog == null || lastLog < stoppedOn) && !reviewed.has(`checkin_reminders|${stoppedOn}`)) {
        remindersUnanswered.push({ clientId: m.id, name, stoppedOn, lastLog, mine: mine(m) });
      }
    }

    // Members worth a conversation, and why: the one follow-up list (lib/followUp.ts), built from the same rows as Clients → Check in on
    // (CL16). Gone quiet (D11), missed last week and weight stalled for members whose logging is watched; missed 2+ classes and out of
    // credits with nothing booked (D28) for anyone. Members on hold are left out. Programmes ending have their own To do (D28 leaves them
    // out of this list).
    const followUp = followUpOfRow(m, logs, todayIso);
    if (followUp) toCheck.push({ clientId: m.id, name, ...followUp });
  }

  // Group scores per person for the summary row; keep the rows for the expanded list.
  const unreadThreads: UnreadThread[] = (chatOverview as { client_id: string; client_name: string; unread_count: number }[])
    .filter((c) => c.unread_count > 0)
    .map((c) => ({ clientId: c.client_id, name: c.client_name, unread: c.unread_count }));

  // Class numbers for this week so far (gym-wide: classes belong to the gym, not a coach).
  const weekSoFar = occurrences.filter((o) => o.date >= thisWeek && o.date <= todayIso);
  const capacity = weekSoFar.reduce((n, o) => n + o.capacity, 0);
  const booked = weekSoFar.reduce((n, o) => n + o.bookedCount, 0);

  return {
    scope,
    isAdmin,
    coaches,
    selectedCoachId,
    userId: user.id,
    todayIso,
    timezone,
    firstName: (me?.display_name ?? '').trim().split(/\s+/)[0] || null,
    redFlags: flagResult.report
      ? {
          weekStart: lastWeek,
          flagged: flagResult.report.entries.length,
          toContact: flagResult.report.entries.filter((e) => e.contacted === 'no').length,
        }
      : null,
    occurrences,
    unreadThreads,
    newMembers,
    checkins,
    challengeDue,
    // Finished longest ago first, then the soonest to end.
    programmesEnding: programmesEnding.sort((a, b) => a.lastDay.localeCompare(b.lastDay) || a.name.localeCompare(b.name)),
    // Stopped longest ago first.
    remindersUnanswered: remindersUnanswered.sort((a, b) => a.stoppedOn.localeCompare(b.stoppedOn) || a.name.localeCompare(b.name)),
    photoReviews,
    forms,
    scores,
    toCheck: sortFollowUps(toCheck),
    stats: {
      sessionsAttended,
      sessionsAttendedSameTimeLastWeek,
      avgFillPct: capacity > 0 ? Math.round((booked / capacity) * 100) : null,
      checkinsIn,
      checkinsOf,
      newMembers: newThisWeek,
      membersTotal: members.length,
    },
    activity,
    nameById,
    activityNames,
  };
}

// "Mark all reviewed" (the thin check-in weeks): every marker in one insert, where it used to be one call per week. The coach's own
// members only: the insert policy refuses the lot if any row is someone else's member. Idempotent, like markReviewed.
// Not for days of meal photos: the dashboard's Reviewed button cleared a member's whole week of them, days the coach never opened
// (NU28). Each day is reviewed in the photo diary, by marking it or leaving feedback on it.
export async function markAllReviewed(kind: ReviewKind, items: { clientId: string; ref: string }[]): Promise<ActionResult> {
  if (kind === 'diary_day') return fail(null, 'Review meal photos a day at a time, in their photo diary');
  const rows = reviewRows(kind, items);
  if (!rows) return fail(null, 'Too many to mark at once');
  if (rows.length === 0) return ok();
  const supabase = await createClient();
  const { error } = await supabase.from('coach_reviews').upsert(rows, { onConflict: 'kind,client_id,ref', ignoreDuplicates: true });
  return error ? fail(error, 'Could not mark those as reviewed') : ok();
}

// ---- Business overview (gym owners and managers) ----

export interface BusinessOverview {
  members: number;
  onPlan: number;
  noPlan: { clientId: string; name: string }[];
  newThisMonth: number;
  attendedThisMonth: number;
  attendedLastMonth: number;
  // Open plans with a planned last day in the next 14 days.
  endingSoon: { clientId: string; name: string; plan: string; endsOn: string }[];
  // Members whose last plan ended in the last 30 days and who have no plan now.
  recentlyEnded: { clientId: string; name: string; plan: string; endedOn: string }[];
  plans: { name: string; count: number }[];
  team: {
    coachId: string;
    name: string;
    members: number;
    checkedIn: number;
    eligible: number;
    quiet: number;
    toReview: number;
  }[];
  // What each coach did (RO19, CW5): check-ins reviewed, members waiting for a reply, reply time. Read through coach_follow_through
  // (migration 0176), which only a gym admin at this gym (or the owner) may call.
  followThrough: FollowThroughLoad;
}

// Gym-wide numbers for the owner/manager: who's on which plan, who has no plan (needs setting up),
// and how each coach's members are getting on this week. Returns null for a non-admin.
export async function getBusinessOverview(): Promise<BusinessOverview | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: me } = await supabase.from('profiles').select('gym_id, is_gym_admin').eq('id', user.id).maybeSingle();
  if (!me?.is_gym_admin || !me.gym_id) return null;

  const todayIso = todayIsoInTz(DEFAULT_TIMEZONE);
  const thisWeek = isoWeekKey(todayIso);
  const monthStart = `${todayIso.slice(0, 7)}-01`;
  const since14 = toIsoDate(addDays(new Date(todayIso + 'T00:00:00Z'), -14));
  const prevMonthStart = toIsoDate(new Date(Date.UTC(Number(todayIso.slice(0, 4)), Number(todayIso.slice(5, 7)) - 2, 1)));
  const in14 = toIsoDate(addDays(new Date(todayIso + 'T00:00:00Z'), 14));
  const ago30 = toIsoDate(addDays(new Date(todayIso + 'T00:00:00Z'), -30));

  const gymId = me.gym_id;
  // Every coach who works at this gym (coach_gym_memberships), not only those whose active gym it is: a coach who works at two gyms and
  // has the other one open still coaches members here.
  const [{ data: memberships }, { rows, error }, followThrough] = await Promise.all([
    supabase.from('coach_gym_memberships').select('coach_id, coach:coach_id(id, email, display_name)').eq('gym_id', gymId).order('created_at'),
    fetchAllPages((from, to) =>
      supabase
        .from('profiles')
        .select(
          `id, email, coach_id, created_at,
         client_profiles(name, onboarding_completed_at, needs_coach_review, checkin_reminder_days),
         client_memberships!client_id(ended_at, scheduled_end, membership_packages(name)),
         daily_logs(log_date, calories, protein, carbs, fat, fibre, water, bodyweight, steps, sleep, gym_session, hunger, energy, motivation, stress, period_started, notes),
         bookings!client_id(booking_date, attended),
         membership_holds!client_id(id)`
        )
        .eq('role', 'client')
        .eq('gym_id', gymId)
        .gte('daily_logs.log_date', since14)
        .gte('bookings.booking_date', prevMonthStart)
        // Only holds running today, for the quiet count.
        .lte('membership_holds.started_on', todayIso)
        .or(`ended_on.is.null,ended_on.gte.${todayIso}`, { referencedTable: 'membership_holds' })
        .order('id')
        .range(from, to)
    ),
    getCoachFollowThrough(gymId),
  ]);
  if (error) throw new Error(error.message);

  const coachRows = (memberships ?? []).flatMap((row) => {
    const coach = Array.isArray(row.coach) ? row.coach[0] : row.coach;
    return coach ? [{ id: row.coach_id as string, email: coach.email as string, display_name: coach.display_name as string | null }] : [];
  });
  const coachName = new Map(coachRows.map((c) => [c.id, c.display_name || c.email]));
  const team = new Map<string, BusinessOverview['team'][number]>();
  for (const c of coachRows) {
    team.set(c.id, { coachId: c.id, name: coachName.get(c.id) ?? 'Coach', members: 0, checkedIn: 0, eligible: 0, quiet: 0, toReview: 0 });
  }
  const planCounts = new Map<string, number>();
  const noPlan: BusinessOverview['noPlan'] = [];
  let onPlan = 0;
  let newThisMonth = 0;
  let attended = 0;
  let attendedLast = 0;
  const endingSoon: BusinessOverview['endingSoon'] = [];
  const recentlyEnded: BusinessOverview['recentlyEnded'] = [];

  type Row = {
    id: string;
    email: string;
    coach_id: string | null;
    created_at: string;
    client_profiles: ProfileRel<{ name: string | null; onboarding_completed_at: string | null; needs_coach_review: boolean | null; checkin_reminder_days: number | null }>;
    client_memberships: { ended_at: string | null; scheduled_end?: string | null; membership_packages: ProfileRel<{ name: string }> }[] | null;
    daily_logs: DailyLogRow[] | null;
    bookings: { booking_date: string; attended: boolean | null }[] | null;
    membership_holds: { id: string }[] | null;
  };
  for (const m of (rows ?? []) as unknown as Row[]) {
    const cp = one(m.client_profiles);
    const name = cp?.name || m.email;
    const open = (m.client_memberships ?? []).find((c) => c.ended_at === null);
    if (open) {
      onPlan += 1;
      const planName = one(open.membership_packages)?.name ?? 'Plan';
      planCounts.set(planName, (planCounts.get(planName) ?? 0) + 1);
      if (open.scheduled_end && open.scheduled_end >= todayIso && open.scheduled_end <= in14) {
        endingSoon.push({ clientId: m.id, name, plan: planName, endsOn: open.scheduled_end });
      }
    } else {
      noPlan.push({ clientId: m.id, name });
      const last = (m.client_memberships ?? [])
        .filter((c) => c.ended_at)
        .sort((a, b) => (b.ended_at ?? '').localeCompare(a.ended_at ?? ''))[0];
      if (last?.ended_at && last.ended_at.slice(0, 10) >= ago30) {
        recentlyEnded.push({ clientId: m.id, name, plan: one(last.membership_packages)?.name ?? 'Plan', endedOn: last.ended_at.slice(0, 10) });
      }
    }
    if (m.created_at.slice(0, 10) >= monthStart) newThisMonth += 1;
    for (const b of m.bookings ?? []) {
      if (!b.attended) continue;
      if (b.booking_date >= monthStart) attended += 1;
      else attendedLast += 1;
    }

    const t = m.coach_id ? team.get(m.coach_id) : undefined;
    if (!t) continue;
    t.members += 1;
    if (cp?.needs_coach_review) t.toReview += 1;
    const logs = (m.daily_logs ?? []).filter(hasLoggedData);
    if (cp?.onboarding_completed_at !== null && cp) {
      t.eligible += 1;
      if (logs.some((l) => l.log_date >= thisWeek)) t.checkedIn += 1;
      // D11: the one "gone quiet" rule (5 days), as on the dashboard, Clients and the owner's screen. It was 7 days here.
      const lastLog = logs.map((l) => l.log_date).sort().at(-1) ?? null;
      const onHold = (m.membership_holds ?? []).length > 0;
      if (isGoneQuiet({ onboarded: true, onHold, reminderDays: cp.checkin_reminder_days, lastLog, createdAt: m.created_at, todayIso })) t.quiet += 1;
    }
  }

  return {
    members: (rows ?? []).length,
    onPlan,
    noPlan,
    newThisMonth,
    attendedThisMonth: attended,
    attendedLastMonth: attendedLast,
    endingSoon: endingSoon.sort((a, b) => a.endsOn.localeCompare(b.endsOn)),
    recentlyEnded: recentlyEnded.sort((a, b) => b.endedOn.localeCompare(a.endedOn)),
    plans: [...planCounts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    team: [...team.values()].sort((a, b) => b.members - a.members),
    followThrough,
  };
}
