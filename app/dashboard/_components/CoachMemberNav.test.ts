import { describe, expect, it } from 'vitest';
import { activeCoachGroup, coachGroups, coachPageOrder, findCoachTab } from './CoachMemberNav';
import { SCREEN_TITLE, screenName, type Screen } from './categories';

const progressOf = (disabled: Screen[] = []) => coachGroups(new Set(disabled), 'full_tracking').find((g) => g.key === 'progress')!;
const where = (disabled: Screen[], category: Parameters<typeof findCoachTab>[1], screen: Screen) => {
  const groups = coachGroups(new Set(disabled), 'full_tracking');
  const group = activeCoachGroup(groups, category, screen);
  const found = group && findCoachTab(group.tabs, category, screen);
  return group && found ? `${group.key} > ${found.tab.label} > ${found.page.label}` : null;
};

describe("a member's Progress tabs (CL11)", () => {
  it('has four tabs, with Insights, Body scans and Big Dog inside them', () => {
    const progress = progressOf();
    expect(progress.tabs.map((t) => t.label)).toEqual(['Summary', 'Metrics', 'Photos', 'Strength']);
    expect(progress.tabs.map((t) => (t.inner ?? []).map((p) => p.label))).toEqual([['Summary', 'Insights'], ['Metrics', 'Body scans'], [], ['Strength', 'Big Dog standards']]);
    // Each tab opens on its own page.
    expect(progress.tabs.map((t) => `${t.category}/${t.screen}`)).toEqual(['Progress/Overview', 'Progress/Metrics', 'Progress/Progress & Photos', 'Progress/Strength']);
  });

  it('fits a phone: the four labels are short', () => {
    // At 375 the row is 343px; 20px between tabs, 14px text at roughly 8px a letter.
    const labels = progressOf().tabs.map((t) => t.label);
    expect(labels.join('').length * 8 + (labels.length - 1) * 20).toBeLessThan(343);
  });

  it('old links to the removed tabs land on the tab that holds them, with that page picked', () => {
    expect(where([], 'Progress', 'Insights')).toBe('progress > Summary > Insights');
    expect(where([], 'Progress', 'Body Scans')).toBe('progress > Metrics > Body scans');
    // The dashboard's "Open" and ?open=bigdog go to the Achievements category's Big Dog.
    expect(where([], 'Achievements', 'Big Dog')).toBe('progress > Strength > Big Dog standards');
    expect(where([], 'Progress', 'Overview')).toBe('progress > Summary > Summary');
    expect(where([], 'Progress', 'Progress & Photos')).toBe('progress > Photos > Photos');
  });

  it('a tab with one page left is named after it, and a tab with none goes', () => {
    const noSummary = progressOf(['Overview']);
    // Overview off takes Metrics with it; Body scans is left on its own.
    expect(noSummary.tabs.map((t) => t.label)).toEqual(['Insights', 'Body scans', 'Photos', 'Strength']);
    expect(noSummary.tabs.every((t) => t.label === 'Strength' || !t.inner)).toBe(true);
    const bare = progressOf(['Insights', 'Body Scans', 'Strength', 'Progress & Photos']);
    expect(bare.tabs.map((t) => t.label)).toEqual(['Summary', 'Metrics', 'Big Dog standards']);
    expect(where(['Strength'], 'Achievements', 'Big Dog')).toBe('progress > Big Dog standards > Big Dog standards');
  });

  it('pages slide in the order the tabs show them, inner pages included', () => {
    const order = coachPageOrder(coachGroups(new Set(), 'full_tracking')).map((p) => p.screen);
    const i = (s: Screen) => order.indexOf(s);
    expect(i('Overview')).toBeLessThan(i('Insights'));
    expect(i('Insights')).toBeLessThan(i('Metrics'));
    expect(i('Body Scans')).toBeLessThan(i('Progress & Photos'));
    expect(i('Strength')).toBeLessThan(i('Big Dog'));
  });
});

describe('one name for each screen (CL14)', () => {
  it("the coach's tabs use the member's words, and Overview is only the coach's page about the member", () => {
    const groups = coachGroups(new Set(), 'full_tracking');
    const labels = (key: string) => groups.find((g) => g.key === key)!.tabs.map((t) => t.label);
    expect(labels('profile')).toEqual(['Personal details', 'Credits & membership', 'Notes', 'Learn']);
    expect(labels('checkin')).toEqual(['Daily check-in', 'Forms']);
    expect(labels('overview')).toEqual(['Overview']);
    const all = groups.flatMap((g) => g.tabs.flatMap((t) => [t, ...(t.inner ?? [])]));
    expect(all.filter((t) => t.label === 'Overview').map((t) => t.screen)).toEqual(['Today']);
    expect(screenName('Weekly Log')).toBe('Daily check-in');
    expect(screenName('Overview')).toBe('Summary');
    expect(SCREEN_TITLE.Setup).toBe(screenName('Setup'));
  });

  it('the step calculator is Step swaps for members and coaches alike (owner, 3 Dec)', () => {
    expect(screenName('Activity')).toBe('Step swaps');
    const training = coachGroups(new Set(), 'full_tracking').find((g) => g.key === 'training')!;
    expect(training.tabs.map((t) => t.label)).toEqual(['Workout', 'Step swaps']);
  });
});
