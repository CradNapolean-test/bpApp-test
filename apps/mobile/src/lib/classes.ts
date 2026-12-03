import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { BookingRow, ClassRow, CreditBucketBalances, CreditsLedgerRow, ScheduleOccurrence } from '@ballistic/shared/data/types';
import type { SessionCredit } from '@ballistic/shared/utils/booking';
import { DEFAULT_TIMEZONE, isoDateInTz } from '@ballistic/shared/utils/dates';
import { appendCreditPage, MEMBER_HISTORY_PAGE, memberSince, type MemberSince } from '@ballistic/shared/utils/memberCredits';
import { applyExceptionsAndCounts, generateOccurrences } from '@ballistic/shared/utils/schedule';

import { useSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';

// The session columns a member's screens use. Never '*': the coach's note on a session is for coaches only (it moved to class_coach_notes
// in migration 0182; until that is applied it is still a column of classes).
export const MEMBER_CLASS_COLUMNS = 'id, coach_id, gym_id, name, day_of_week, specific_date, start_time, capacity, cutoff_hours, credit_cost, retired_at';

function useUserId() {
  const { session } = useSession();
  const id = session?.user.id;
  if (!id) throw new Error('Signed-in screens need a session');
  return id;
}

export type Schedule = { occurrences: ScheduleOccurrence[]; blackoutStart: string | null; blackoutEnd: string | null; cutoffHours: number };

// The bookable timetable for the member's gym. Two round trips: (classes + gym rules) then (cancelled dates +
// whole-gym booked counts). A member can only read their own bookings, so "spots left" comes from the
// class_booking_counts RPC (counts only, never who).
export function useSchedule(gymId: string | null, todayIso: string, weeksAhead: number, enabled: boolean) {
  return useQuery({
    queryKey: ['schedule', gymId, todayIso, weeksAhead],
    enabled: enabled && !!gymId,
    queryFn: async (): Promise<Schedule> => {
      const [classesRes, gymRes] = await Promise.all([
        // A retired session (migration 0132) keeps its history but is not on the timetable and cannot be booked: the same filter as the
        // web's getClasses.
        supabase.from('classes').select(MEMBER_CLASS_COLUMNS).eq('gym_id', gymId!).is('retired_at', null),
        supabase.from('gyms').select('blackout_start, blackout_end').eq('id', gymId!).maybeSingle(),
      ]);
      if (classesRes.error) throw classesRes.error;
      const classes = (classesRes.data ?? []) as Omit<ClassRow, 'coach_note'>[];
      const blackoutStart: string | null = gymRes.data?.blackout_start ?? null;
      const blackoutEnd: string | null = gymRes.data?.blackout_end ?? null;

      const bare = generateOccurrences(classes, { todayIso, weeksAhead, blackoutStart, blackoutEnd });
      if (bare.length === 0) return { occurrences: [], blackoutStart, blackoutEnd, cutoffHours: 3 };
      const classIds = [...new Set(bare.map((o) => o.classId))];
      const dates = [...new Set(bare.map((o) => o.date))];

      const [exceptionsRes, countsRes] = await Promise.all([
        supabase.from('class_exceptions').select('class_id, occurrence_date').in('class_id', classIds).in('occurrence_date', dates),
        supabase.rpc('class_booking_counts', { p_class_ids: classIds, p_dates: dates }),
      ]);
      if (exceptionsRes.error) throw exceptionsRes.error;
      const counts = (countsRes.error ? [] : countsRes.data ?? []) as { class_id: string; booking_date: string; booked_count: number }[];
      const occurrences = applyExceptionsAndCounts(bare, exceptionsRes.data ?? [], counts);
      return { occurrences, blackoutStart, blackoutEnd, cutoffHours: occurrences[0]?.cutoffHours ?? 3 };
    },
  });
}

// The member's own current bookings (booked or on the waitlist) from today on.
export function useMyBookings(todayIso: string, enabled: boolean) {
  const userId = useUserId();
  return useQuery({
    queryKey: ['bookings', userId, 'active', todayIso],
    enabled,
    queryFn: async (): Promise<BookingRow[]> => {
      const { data, error } = await supabase
        .from('bookings')
        .select(`*, class:classes(${MEMBER_CLASS_COLUMNS})`)
        .eq('client_id', userId)
        .in('status', ['booked', 'waitlist'])
        .gte('booking_date', todayIso)
        .order('booking_date', { ascending: true })
        .limit(60);
      if (error) throw error;
      return (data ?? []) as unknown as BookingRow[];
    },
  });
}

export function useCreditBuckets() {
  const userId = useUserId();
  return useQuery({
    queryKey: ['credit-buckets', userId],
    queryFn: async (): Promise<CreditBucketBalances> => {
      const { data, error } = await supabase.from('credits_balance_by_bucket').select('bucket, balance').eq('client_id', userId);
      if (error) throw error;
      const out: CreditBucketBalances = { membership: 0, bonus: 0 };
      for (const r of data ?? []) out[r.bucket as 'membership' | 'bonus'] = r.balance as number;
      return out;
    },
  });
}

// What the member can pay for a session on each day (member_session_credits, migration 0171, D13b): a credit counts in the week the
// session runs, so a session next week is paid from next week's credits. Same reader as the web Book screen. An error (the function not
// there yet) gives an empty answer, which leaves the Book sheet on the balance it already shows; booking still asks the database.
export function useSessionCredits(dates: string[], enabled: boolean) {
  const userId = useUserId();
  const wanted = [...new Set(dates)].sort().slice(0, 62);
  return useQuery({
    queryKey: ['session-credits', userId, wanted.join(',')],
    enabled: enabled && wanted.length > 0,
    queryFn: async (): Promise<Record<string, SessionCredit>> => {
      const { data, error } = await supabase.rpc('member_session_credits', { p_client: userId, p_dates: wanted });
      if (error) return {};
      const out: Record<string, SessionCredit> = {};
      for (const r of (data ?? []) as { session_date: string; weekly_left: number; bonus: number; plan_last_day: string | null }[]) {
        out[r.session_date] = { weeklyLeft: r.weekly_left, bonus: r.bonus, planLastDay: r.plan_last_day };
      }
      return out;
    },
  });
}

// The member's own places on waitlists, by booking id (BK5, my_waitlist_places, migration 0177): 1 is next in. The database answers only
// the caller's own bookings, so it takes no member id. Read again when the waitlist bookings change. It never fails: an error or an odd
// answer gives an empty map, and the screens then say "On the waitlist" without a place, as the web does.
export function useMyWaitlistPlaces(waitlistBookingIds: string[], enabled: boolean) {
  const userId = useUserId();
  const ids = [...waitlistBookingIds].sort().join(',');
  return useQuery({
    queryKey: ['waitlist-places', userId, ids],
    enabled: enabled && ids.length > 0,
    retry: false,
    queryFn: async (): Promise<Record<string, number>> => {
      try {
        const { data, error } = await supabase.rpc('my_waitlist_places');
        if (error || !Array.isArray(data)) return {};
        const out: Record<string, number> = {};
        for (const r of data as { booking_id: unknown; place: unknown }[]) {
          const place = Number(r?.place);
          if (typeof r?.booking_id === 'string' && Number.isFinite(place) && place >= 1) out[r.booking_id] = place;
        }
        return out;
      } catch {
        return {};
      }
    },
  });
}

// The member's credit history, newest first, 10 rows a page, without the weekly resets that changed nothing (BK24). The same query as
// the web's getMyCreditActivity: one row more than a page is asked for, to know whether "Show more" has anything to show. The next page
// starts after the rows on screen (appendCreditPage leaves out a row seen twice when a new one arrived in between).
// The pages are kept under a key of their own ('credit-activity'): the released app kept plain lists of rows under 'credit-ledger' in the
// cache saved on the phone (a week), and reading one of those as a page would break the screen.
export type CreditPage = { rows: CreditsLedgerRow[]; hasMore: boolean };
export function creditRowsShown(pages: readonly CreditPage[]): CreditsLedgerRow[] {
  return pages.reduce<CreditsLedgerRow[]>((shown, page) => (Array.isArray(page?.rows) ? appendCreditPage(shown, page.rows) : shown), []);
}
export function useCreditLedger() {
  const userId = useUserId();
  return useInfiniteQuery({
    queryKey: ['credit-activity', userId],
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<CreditPage> => {
      const from = Math.max(0, Math.trunc(Number(pageParam) || 0));
      const { data, error } = await supabase
        .from('credits_ledger')
        .select('*')
        .eq('client_id', userId)
        .neq('delta', 0)
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, from + MEMBER_HISTORY_PAGE);
      if (error) throw error;
      const rows = (data ?? []) as CreditsLedgerRow[];
      return { rows: rows.slice(0, MEMBER_HISTORY_PAGE), hasMore: rows.length > MEMBER_HISTORY_PAGE };
    },
    getNextPageParam: (last, all) => (last.hasMore ? creditRowsShown(all).length : undefined),
  });
}

// When the member actually joined (RO15), as the web's Credits screen: the start of their earliest plan, or the day their account was
// made (in their gym's time zone) when that is earlier or there is no plan. Null when neither can be read: nothing is shown then, rather
// than the current plan's start, which was the number that moved.
// `ready`: the member's gym is known (read once, in its time zone, rather than first in the default one and again).
export function useMemberSince(gymId: string | null, ready: boolean) {
  const userId = useUserId();
  return useQuery({
    queryKey: ['member-since', userId, gymId],
    enabled: ready,
    queryFn: async (): Promise<MemberSince> => {
      const [plans, account, gym] = await Promise.all([
        supabase.from('client_memberships').select('started_at').eq('client_id', userId).not('started_at', 'is', null).order('started_at').limit(1),
        supabase.from('profiles').select('created_at').eq('id', userId).maybeSingle(),
        gymId ? supabase.from('gyms').select('timezone').eq('id', gymId).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      const earliestPlanStart = ((plans.data ?? [])[0] as { started_at?: string | null } | undefined)?.started_at ?? null;
      const createdAtText = (account.data as { created_at?: string | null } | null)?.created_at;
      const createdAt = createdAtText ? new Date(createdAtText) : null;
      let accountCreatedDay: string | null = null;
      if (createdAt && !Number.isNaN(createdAt.getTime())) {
        const timezone = (gym.data as { timezone?: string | null } | null)?.timezone?.trim() || DEFAULT_TIMEZONE;
        try {
          accountCreatedDay = isoDateInTz(createdAt, timezone);
        } catch {
          // A time zone this phone's date library doesn't know: the default instead.
          accountCreatedDay = isoDateInTz(createdAt, DEFAULT_TIMEZONE);
        }
      }
      return memberSince(earliestPlanStart, accountCreatedDay);
    },
  });
}

// Anything a booking or cancellation touches: spots left, my bookings, balance, history, the Today screen.
function useRefreshAfterBooking() {
  const userId = useUserId();
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['bookings', userId] });
    qc.invalidateQueries({ queryKey: ['schedule'] });
    qc.invalidateQueries({ queryKey: ['credits', userId] });
    qc.invalidateQueries({ queryKey: ['credit-buckets', userId] });
    qc.invalidateQueries({ queryKey: ['credit-activity', userId] });
    qc.invalidateQueries({ queryKey: ['session-credits', userId] });
    qc.invalidateQueries({ queryKey: ['waitlist-places', userId] });
  };
}

// The database decides credits, waitlist and refunds; these only call it and surface its message ("Not enough credits").
export function useBookClass() {
  const refresh = useRefreshAfterBooking();
  return useMutation({
    mutationFn: async ({ classId, date }: { classId: string; date: string }): Promise<{ status: 'booked' | 'waitlist' }> => {
      const { data, error } = await supabase.rpc('book_class', { p_class_id: classId, p_booking_date: date });
      if (error) throw new Error(error.message);
      return { status: (data as { status: 'booked' | 'waitlist' }).status };
    },
    onSettled: refresh,
  });
}

export function useCancelBooking() {
  const refresh = useRefreshAfterBooking();
  return useMutation({
    mutationFn: async ({ bookingId }: { bookingId: string }) => {
      const { error } = await supabase.rpc('cancel_booking', { p_booking_id: bookingId });
      if (error) throw new Error(error.message);
    },
    onSettled: refresh,
  });
}
