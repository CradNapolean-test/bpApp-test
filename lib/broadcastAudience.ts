// RO11: narrower broadcast audiences. Pure helpers shared by the Broadcasts screen and its server action.
//
// An audience is a scope the coach could already reach (their own members, or the whole gym) narrowed by one of three rules. The database
// works out who matches, when it is sent (migration 0180: broadcast_audience_match, communication_recipients). Each scope + rule pair is one
// target_type value ('my_plan_ended', 'gym_not_booked' ...), so the send, the scheduled send and the email pass all read it from the row.
// The counts on the screen come from broadcast_audience_counts, which counts through the same communication_recipients.

export type AudienceFilter = 'plan_ended' | 'plan_ending' | 'not_booked';
export type AudienceScope = 'my_clients' | 'gym';
export type BaseTarget = AudienceScope | 'group';

export const AUDIENCE_FILTERS: { value: AudienceFilter; label: string; hint: string }[] = [
  {
    value: 'plan_ended',
    label: 'Plan ended in the last 30 days',
    hint: 'Members with no plan now whose last plan ended in the last 30 days.',
  },
  {
    value: 'plan_ending',
    label: 'Plan ends in the next 14 days',
    hint: 'Members whose current plan has a last day in the next 14 days.',
  },
  {
    value: 'not_booked',
    label: 'Not booked in 14 days',
    hint: 'Members who can book (a plan with weekly credits, or credits left) with nothing booked or waitlisted in the last 14 days or ahead.',
  },
];

const FILTER_VALUES = new Set<string>(AUDIENCE_FILTERS.map((f) => f.value));

export function isAudienceFilter(value: unknown): value is AudienceFilter {
  return typeof value === 'string' && FILTER_VALUES.has(value);
}

// The target_type the database takes for a scope and an optional rule. A group is never narrowed.
export function broadcastTargetValue(scope: BaseTarget, filter: AudienceFilter | null | undefined): string {
  if (!filter || scope === 'group') return scope;
  return `${scope === 'my_clients' ? 'my' : 'gym'}_${filter}`;
}

// The other way: what a stored target_type means. 'all_clients' (rows from before 0097) is the whole gym. Null for anything unknown.
export function parseBroadcastTarget(target: string): { scope: BaseTarget; filter: AudienceFilter | null } | null {
  if (target === 'my_clients' || target === 'gym' || target === 'group') return { scope: target, filter: null };
  if (target === 'all_clients') return { scope: 'gym', filter: null };
  const m = /^(my|gym)_(.+)$/.exec(target);
  if (!m || !isAudienceFilter(m[2])) return null;
  return { scope: m[1] === 'my' ? 'my_clients' : 'gym', filter: m[2] };
}

export const filterLabel = (filter: AudienceFilter): string => AUDIENCE_FILTERS.find((f) => f.value === filter)?.label ?? filter;

// The rule as it reads after "members ...", for the confirmation.
export const FILTER_PHRASE: Record<AudienceFilter, string> = {
  plan_ended: 'whose plan ended in the last 30 days',
  plan_ending: 'whose plan ends in the next 14 days',
  not_booked: 'who have not booked in 14 days',
};

// How many each narrower audience reaches now: my own members (mine), the gym's (gym), and the gym's who are my own (gymOwn: the in-app part
// of a gym-wide send, D21).
export interface FilterCount {
  mine: number;
  gym: number;
  gymOwn: number;
}
export type FilterCounts = Record<AudienceFilter, FilterCount>;

const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);

// broadcast_audience_counts' answer, checked. Anything not shaped as expected is null, and the screen then offers only today's audiences.
export function parseFilterCounts(raw: unknown): FilterCounts | null {
  if (!raw || typeof raw !== 'object') return null;
  const out = {} as FilterCounts;
  for (const { value } of AUDIENCE_FILTERS) {
    const row = (raw as Record<string, unknown>)[value];
    if (!row || typeof row !== 'object') return null;
    const r = row as Record<string, unknown>;
    const mine = count(r.mine);
    const gym = count(r.gym);
    const gymOwn = count(r.gymOwn);
    if (mine == null || gym == null || gymOwn == null) return null;
    out[value] = { mine, gym, gymOwn };
  }
  return out;
}

// The send-communications job's second line of defence for a kept email list (migration 0181 makes sure only the send functions write
// it): of the people a list names, only members in that audience's scope count. "My members" narrowed: the broadcast coach's own
// members; "the whole gym" narrowed: members of the broadcast's gym. Anything else (not a narrower audience, or not a member) is dropped.
export function inKeptScope(
  target: string,
  broadcast: { coachId: string; gymId: string },
  person: { role: string | null; coachId: string | null; gymId: string | null }
): boolean {
  const parsed = parseBroadcastTarget(target);
  if (!parsed?.filter || person.role !== 'client') return false;
  return parsed.scope === 'my_clients' ? person.coachId === broadcast.coachId : person.gymId === broadcast.gymId;
}

// The history line's audience: "Their own clients" stays as it is today; a narrower one adds its rule.
export function storedTargetLabel(target: string, groupName: string | null): string {
  const parsed = parseBroadcastTarget(target);
  if (!parsed) return 'Unknown audience';
  if (parsed.scope === 'group') return groupName ?? '(deleted group)';
  const base = parsed.scope === 'my_clients' ? (parsed.filter ? 'Their own members' : 'Their own clients') : 'Whole gym';
  return parsed.filter ? `${base}: ${filterLabel(parsed.filter).toLowerCase()}` : base;
}

// Under a narrower audience: the database picks who matches when it is sent, so a scheduled message can reach a different number.
export function filterTimingNote(scheduled: boolean): string {
  return scheduled
    ? 'Who matches is worked out again when it is sent: it goes to the members who match then, so the number can change.'
    : 'Who matches is worked out the moment it is sent.';
}
