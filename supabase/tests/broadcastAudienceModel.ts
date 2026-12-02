// An in-memory copy of migration 0180's broadcast audiences, step for step, so each rule and its edges can be tested without a database:
// broadcast_audience_match, communication_recipients (0130's three targets and the six new ones), the in-app part of a send (D21, as in
// create_communication and send_due_communications) and broadcast_audience_counts. migration-broadcast-audiences.test.ts checks the SQL
// still has the expressions this mirrors.

export type Filter = 'plan_ended' | 'plan_ending' | 'not_booked';

export interface ModelPlan {
  startedAt: string;
  endedAt: string | null;
  scheduledEnd: string | null;
  perWeek: number;
}

export interface ModelMember {
  id: string;
  coachId: string | null;
  gymId: string | null;
  // The member's gym's calendar day (public.local_date of the gym's timezone).
  today: string;
  plans: ModelPlan[];
  // credits_ledger deltas, all buckets.
  ledger: number[];
  bookings: { date: string; status: 'booked' | 'waitlist' | 'cancelled' }[];
  groups?: string[];
}

const day = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const between = (v: string | null, lo: string, hi: string) => v != null && v >= lo && v <= hi;

export function audienceMatch(m: ModelMember, filter: string): boolean {
  const today = m.today;
  if (filter === 'plan_ended') {
    return !m.plans.some((p) => p.endedAt == null) && m.plans.some((p) => between(p.endedAt, day(today, -30), today));
  }
  if (filter === 'plan_ending') {
    return m.plans.some((p) => p.endedAt == null && between(p.scheduledEnd, today, day(today, 14)));
  }
  if (filter === 'not_booked') {
    const canBook =
      m.plans.some((p) => p.endedAt == null && p.startedAt <= today && p.perWeek > 0) || m.ledger.reduce((s, d) => s + d, 0) > 0;
    const booked = m.bookings.some((b) => (b.status === 'booked' || b.status === 'waitlist') && b.date >= day(today, -14));
    return canBook && !booked;
  }
  return false;
}

const MY = ['my_plan_ended', 'my_plan_ending', 'my_not_booked'];
const GYM = ['gym_plan_ended', 'gym_plan_ending', 'gym_not_booked'];
// D21's whole-gym targets: the in-app message only goes to the sender's own members.
export const GYM_WIDE = ['gym', 'all_clients', ...GYM];

export function recipients(members: ModelMember[], gym: string | null, coach: string | null, target: string, group: string | null): string[] {
  return members
    .filter((c) => {
      if (target === 'my_clients') return coach != null && c.coachId === coach;
      if (target === 'gym' || target === 'all_clients') return gym != null && c.gymId === gym;
      if (target === 'group') return group != null && (c.groups ?? []).includes(group);
      if (MY.includes(target)) return coach != null && c.coachId === coach && audienceMatch(c, target.slice(3));
      if (GYM.includes(target)) return gym != null && c.gymId === gym && audienceMatch(c, target.slice(4));
      return false;
    })
    .map((c) => c.id);
}

// What a send does: everyone it reaches (the email list), and who gets the in-app message.
export function send(members: ModelMember[], gym: string, coach: string, target: string, group: string | null = null) {
  const everyone = recipients(members, gym, coach, target, group);
  const inApp = everyone.filter((id) => !GYM_WIDE.includes(target) || members.find((m) => m.id === id)?.coachId === coach);
  return { everyone, inApp };
}

// broadcast_audience_counts for a coach at their active gym.
export function counts(members: ModelMember[], gym: string, coach: string) {
  const out = {} as Record<Filter, { mine: number; gym: number; gymOwn: number }>;
  for (const f of ['plan_ended', 'plan_ending', 'not_booked'] as Filter[]) {
    const gymIds = recipients(members, gym, coach, `gym_${f}`, null);
    out[f] = {
      mine: recipients(members, gym, coach, `my_${f}`, null).length,
      gym: gymIds.length,
      gymOwn: gymIds.filter((id) => members.find((m) => m.id === id)?.coachId === coach).length,
    };
  }
  return out;
}
