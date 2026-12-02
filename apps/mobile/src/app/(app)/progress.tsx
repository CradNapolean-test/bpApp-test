import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { isoDateInTz } from '@ballistic/shared/utils/dates';

import { MetricsSection } from '@/components/metrics';
import { OverviewSection } from '@/components/overview';
import { MeasurementsSection, PhotosSection, ScansSection } from '@/components/progress';
import { StrengthSection } from '@/components/strength';
import { BandSlot } from '@/components/band';
import { AppText, PillTabs, Screen } from '@/components/ui';
import { useScreenAccess } from '@/lib/screens';
import { timezoneOf, useClientProfile, useNow } from '@/lib/today';
import { spacing } from '@/theme';

type Tab = 'overview' | 'charts' | 'strength' | 'photos' | 'measurements' | 'scans';

// Opened from the Coach hub ("Progress & results"); the header's back arrow returns there.
export default function Progress() {
  const now = useNow(60_000);
  const profileQ = useClientProfile();
  // Photos, measurements and scans are filed under "today" in the member's own timezone. Showing what is already there
  // does not need it, so the lists load straight away and only the buttons that save something wait for the profile.
  const todayIso = isoDateInTz(now, timezoneOf(profileQ.data ?? null));
  const canSave = !profileQ.isPending;
  const { areas } = useScreenAccess();

  // Only the parts the coach (or the membership tier) leaves on; the first of them opens by default.
  const options: { value: Tab; label: string }[] = [
    ...(areas.overview ? [{ value: 'overview' as const, label: 'Overview' }, { value: 'charts' as const, label: 'Metrics' }] : []),
    ...(areas.strength ? [{ value: 'strength' as const, label: 'Strength' }] : []),
    ...(areas.photos ? [{ value: 'photos' as const, label: 'Photos' }, { value: 'measurements' as const, label: 'Measurements' }] : []),
    ...(areas.scans ? [{ value: 'scans' as const, label: 'Body scans' }] : []),
  ];
  // A link can open a tab straight away ("Lifts and bests" opens Strength, TR12); one the member doesn't have falls back to the first.
  // The screen stays mounted between visits, so the tab asked for is followed and then cleared from the address (as chat's draft): the
  // next "Lifts and bests" opens Strength again even if the member moved to another tab in between.
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string }>();
  const wantedTab = typeof params.tab === 'string' && params.tab ? (params.tab as Tab) : null;
  const [picked, setPicked] = useState<Tab | null>(wantedTab);
  const [followed, setFollowed] = useState<Tab | null>(wantedTab);
  if (wantedTab !== followed) {
    setFollowed(wantedTab);
    if (wantedTab) setPicked(wantedTab);
  }
  useEffect(() => {
    if (wantedTab) router.setParams({ tab: undefined });
  }, [wantedTab, router]);
  const tab = options.find((o) => o.value === picked)?.value ?? options[0]?.value;

  return (
    <Screen style={{ gap: spacing.md }}>
      {/* The tabs are pills in the black band, as on the web. */}
      {options.length > 1 ? <BandSlot route="progress"><PillTabs value={tab!} onChange={setPicked} options={options} /></BandSlot> : null}
      <View style={{ flex: 1 }}>
        {tab === 'overview' ? (
          <OverviewSection todayIso={todayIso} />
        ) : tab === 'charts' ? (
          <MetricsSection todayIso={todayIso} />
        ) : tab === 'strength' ? (
          <StrengthSection todayIso={todayIso} tz={timezoneOf(profileQ.data ?? null)} />
        ) : tab === 'photos' ? (
          <PhotosSection todayIso={todayIso} canSave={canSave} />
        ) : tab === 'measurements' ? (
          <MeasurementsSection todayIso={todayIso} canSave={canSave} />
        ) : tab === 'scans' ? (
          <ScansSection todayIso={todayIso} canSave={canSave} />
        ) : (
          <AppText color="muted">Your coach has not turned on any progress screens for you.</AppText>
        )}
      </View>
    </Screen>
  );
}
