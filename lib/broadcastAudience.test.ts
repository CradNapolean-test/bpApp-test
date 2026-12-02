import { describe, expect, it } from 'vitest';
import {
  AUDIENCE_FILTERS,
  broadcastTargetValue,
  filterTimingNote,
  inKeptScope,
  isAudienceFilter,
  parseBroadcastTarget,
  parseFilterCounts,
  storedTargetLabel,
} from './broadcastAudience';

describe('target values (RO11, migration 0180)', () => {
  it('a scope with a rule is one target_type the database takes', () => {
    expect(broadcastTargetValue('my_clients', 'plan_ended')).toBe('my_plan_ended');
    expect(broadcastTargetValue('my_clients', 'plan_ending')).toBe('my_plan_ending');
    expect(broadcastTargetValue('my_clients', 'not_booked')).toBe('my_not_booked');
    expect(broadcastTargetValue('gym', 'plan_ended')).toBe('gym_plan_ended');
    expect(broadcastTargetValue('gym', 'plan_ending')).toBe('gym_plan_ending');
    expect(broadcastTargetValue('gym', 'not_booked')).toBe('gym_not_booked');
  });

  it('without a rule, and for a group, the target is today\'s', () => {
    expect(broadcastTargetValue('my_clients', null)).toBe('my_clients');
    expect(broadcastTargetValue('gym', undefined)).toBe('gym');
    expect(broadcastTargetValue('group', 'plan_ended')).toBe('group');
  });

  it('reads every stored target back, the old ones too', () => {
    for (const scope of ['my_clients', 'gym'] as const) {
      for (const { value } of AUDIENCE_FILTERS) expect(parseBroadcastTarget(broadcastTargetValue(scope, value))).toEqual({ scope, filter: value });
    }
    expect(parseBroadcastTarget('all_clients')).toEqual({ scope: 'gym', filter: null });
    expect(parseBroadcastTarget('group')).toEqual({ scope: 'group', filter: null });
    expect(parseBroadcastTarget('gym_everyone')).toBeNull();
    expect(parseBroadcastTarget('my_')).toBeNull();
  });

  it('only the three rules are rules', () => {
    expect(AUDIENCE_FILTERS.map((f) => f.value)).toEqual(['plan_ended', 'plan_ending', 'not_booked']);
    for (const bad of ['', 'everyone', 'PLAN_ENDED', '__proto__', 1, null]) expect(isAudienceFilter(bad)).toBe(false);
  });
});

describe('the database\'s counts', () => {
  const good = { plan_ended: { mine: 2, gym: 5, gymOwn: 1 }, plan_ending: { mine: 0, gym: 1, gymOwn: 0 }, not_booked: { mine: 3, gym: 9, gymOwn: 3 } };

  it('are taken as they come when they are whole numbers for all three rules', () => {
    expect(parseFilterCounts(good)).toEqual(good);
  });

  it('anything else is null, and the screen then offers only today\'s audiences', () => {
    expect(parseFilterCounts(null)).toBeNull();
    expect(parseFilterCounts('x')).toBeNull();
    expect(parseFilterCounts({ ...good, not_booked: undefined })).toBeNull();
    expect(parseFilterCounts({ ...good, plan_ended: { mine: -1, gym: 0, gymOwn: 0 } })).toBeNull();
    expect(parseFilterCounts({ ...good, plan_ended: { mine: '2', gym: 0, gymOwn: 0 } })).toBeNull();
  });
});

describe('wording', () => {
  it('the history names the narrower audience; today\'s keep their words', () => {
    expect(storedTargetLabel('my_clients', null)).toBe('Their own clients');
    expect(storedTargetLabel('gym', null)).toBe('Whole gym');
    expect(storedTargetLabel('all_clients', null)).toBe('Whole gym');
    expect(storedTargetLabel('group', 'Morning crew')).toBe('Morning crew');
    expect(storedTargetLabel('group', null)).toBe('(deleted group)');
    expect(storedTargetLabel('my_plan_ended', null)).toBe('Their own members: plan ended in the last 30 days');
    expect(storedTargetLabel('gym_not_booked', null)).toBe('Whole gym: not booked in 14 days');
    expect(storedTargetLabel('nonsense', null)).toBe('Unknown audience');
  });

  it('a scheduled narrower broadcast says it reaches whoever matches when it goes out', () => {
    expect(filterTimingNote(true)).toMatch(/worked out again when it is sent/);
    expect(filterTimingNote(false)).toMatch(/the moment it is sent/);
  });

  it('new wording says member, never client', () => {
    const text = [...AUDIENCE_FILTERS.flatMap((f) => [f.label, f.hint]), filterTimingNote(true), filterTimingNote(false)].join(' ');
    expect(text).not.toMatch(/client/i);
    expect(storedTargetLabel('my_not_booked', null)).not.toMatch(/client/i);
  });
});

describe('inKeptScope (the job\'s second line of defence for a kept email list)', () => {
  const broadcast = { coachId: 'coach-1', gymId: 'gym-1' };
  const member = (coachId: string | null, gymId: string | null, role = 'client') => ({ role, coachId, gymId });

  it('"my members" narrowed: the broadcast coach\'s own members, at any gym', () => {
    expect(inKeptScope('my_plan_ended', broadcast, member('coach-1', 'gym-2'))).toBe(true);
    expect(inKeptScope('my_plan_ended', broadcast, member('coach-2', 'gym-1'))).toBe(false);
  });

  it('"the whole gym" narrowed: members of the broadcast\'s gym, other coaches\' too', () => {
    expect(inKeptScope('gym_not_booked', broadcast, member('coach-2', 'gym-1'))).toBe(true);
    expect(inKeptScope('gym_not_booked', broadcast, member('coach-1', 'gym-2'))).toBe(false);
  });

  it('never a coach, and never for a broadcast that is not a narrower audience', () => {
    expect(inKeptScope('gym_plan_ending', broadcast, member(null, 'gym-1', 'coach'))).toBe(false);
    for (const target of ['gym', 'my_clients', 'group', 'all_clients', 'nonsense']) expect(inKeptScope(target, broadcast, member('coach-1', 'gym-1'))).toBe(false);
  });
});
