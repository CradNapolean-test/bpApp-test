import { useRouter } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';

import { bigDogCount, TIER_TITLE, tierForCount } from '@ballistic/shared/bigDog';
import { NO_TARGETS_YET, PLAN_BEING_SET_UP, targetsHeldBack } from '@ballistic/shared/onboarding';
import { trafficLight } from '@ballistic/shared/utils/accountability';
import { dayCaloriesOf } from '@ballistic/shared/utils/dailyLog';
import { checkinToday } from '@ballistic/shared/utils/memberHome';
import { formatWeightCompact, weightUnitOf } from '@ballistic/shared/utils/weightUnits';
import { dayHighlights } from '@ballistic/shared/workoutSections';

import { BandSlot } from '@/components/band';
import { BlackButton, CalorieRing, Chip, CoachTile, HubTile, MacroBar, PlainCard, SectionHead, StatBox, TrainingCard } from '@/components/coachHub';
import { AppText } from '@/components/ui';
import { useBigDogResults } from '@/lib/bigDog';
import { useChatThread, useChatUnread, useOwnUserId } from '@/lib/chat';
import { useDayContext } from '@/lib/day';
import { useDisabledMetrics, useScreenAccess } from '@/lib/screens';
import { usePendingForms, useTodayWorkout, type TodayWorkout } from '@/lib/today';
import { useMe } from '@/lib/useMe';
import { spacing, useTheme } from '@/theme';

// What the Training card says, and the line under it for a programme in its last week (web CoachingHub).
function trainingCard(w: TodayWorkout | undefined): { title: string; subtitle: string; week?: number; dayId?: string } {
  if (!w) return { title: "Today's workout", subtitle: 'Loading…' };
  if (w.status === 'workout') {
    // The day's Lift, not its warm-up (TR7).
    const lifts = dayHighlights(w.exercises);
    return { title: "Today's workout", subtitle: lifts.length > 0 ? lifts.join(' · ') : `${w.exercises.length} exercises`, week: w.weekNum, dayId: w.day.id };
  }
  if (w.status === 'rest_day') return { title: 'Rest day · no workout today', subtitle: `${w.programName} · tap to see the week`, week: w.weekNum };
  if (w.status === 'ended') return { title: 'Your programme', subtitle: w.notice?.text ?? `${w.programName} · this programme has finished` };
  if (w.status === 'no_start_date') return { title: 'Your programme', subtitle: `${w.programName} · no start date yet, ask your coach` };
  return { title: "This week's programme", subtitle: 'No programme assigned yet' };
}

// The Coach tab, "My coaching" (web CoachingHub): the coach on a teal tile in the black header, then today's calories and macros,
// today's workout, today's check-in numbers and a grid of tiles. Every block that has its own screen switched off for this member (coach
// switch or membership tier) is left out.
export default function Coach() {
  const t = useTheme();
  const router = useRouter();
  const { areas } = useScreenAccess();
  const me = useMe().data;
  const clientId = useOwnUserId();
  const unread = useChatUnread(clientId).data ?? 0;
  const thread = useChatThread(clientId);
  const { profileQ, profile, tz, todayIso, ready, logsQ, todayLog, target, trackers } = useDayContext();
  const disabled = useDisabledMetrics();
  const workoutQ = useTodayWorkout(todayIso, tz, ready);
  const formsQ = usePendingForms();
  const pendingForms = formsQ.data ?? 0;
  const bigDogQ = useBigDogResults();
  const tier = bigDogQ.data ? tierForCount(bigDogCount(bigDogQ.data)) : 'none';

  const w = workoutQ.data;
  const training = trainingCard(w);
  const lastWeekNotice = w && (w.status === 'workout' || w.status === 'rest_day') && w.notice?.stage === 'last_week' ? w.notice.text : null;
  const weekLabel = w && (w.status === 'workout' || w.status === 'rest_day') ? `Week ${w.weekNum}${w.totalWeeks > 1 && w.totalWeeks >= w.weekNum ? ` of ${w.totalWeeks}` : ''}` : undefined;

  // The coach's newest message, for the preview on the tile.
  const newest = thread.data?.messages[0];
  const fromCoach = newest && newest.sender_id !== clientId ? newest : null;
  const latestText = fromCoach ? fromCoach.text?.trim() || (fromCoach.audio_path ? 'Voice note' : fromCoach.image_path ? 'Photo' : '') : '';
  const latest = fromCoach && latestText
    ? {
        text: latestText,
        when: new Date(fromCoach.created_at).toDateString() === new Date().toDateString()
          ? new Date(fromCoach.created_at).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }).replace(' ', '')
          : new Date(fromCoach.created_at).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }),
      }
    : null;

  const calories = todayLog ? dayCaloriesOf(todayLog) : 0; // includes Quick Adds with no macros (R11)
  const caloriesLeft = target ? Math.round(target.calories - calories) : 0;
  const mode = profile?.nutrition_tracking_mode;
  const held = !target && !!profile && targetsHeldBack(profile, false);

  const unit = weightUnitOf(profile?.weight_unit);
  const sleep = todayLog?.sleep ?? null;
  const steps = todayLog?.steps ?? null;
  const water = todayLog?.water ?? null;
  const weight = todayLog?.bodyweight ?? null;
  const checkin = checkinToday(todayLog ? { sleep, steps, water, bodyweight: weight } : null, trackers, unit);
  const anyIn = sleep != null || steps != null || water != null;

  const [refreshing, setRefreshing] = useState(false);
  async function refresh() {
    setRefreshing(true);
    await Promise.all([profileQ.refetch(), logsQ.refetch(), workoutQ.refetch(), formsQ.refetch(), bigDogQ.refetch(), thread.refetch()]);
    setRefreshing(false);
  }

  const openTraining = () => (training.dayId ? router.navigate({ pathname: '/workout/[dayId]', params: { dayId: training.dayId } }) : router.navigate('/workouts'));

  return (
    <>
      <BandSlot route="coach" eyebrow={weekLabel}>
        <CoachTile coach={me?.hasCoach ? (me.coachName ?? null) : null} unread={unread} latest={latest} onMessage={() => router.navigate('/chat')} />
      </BandSlot>
      <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.accent} />} style={{ flex: 1, backgroundColor: t.background }} contentContainerStyle={{ width: '100%', maxWidth: 520, alignSelf: 'center', padding: spacing.md, gap: 20 }}>
        {areas.food && profile ? (
          <View style={{ gap: 10 }}>
            <SectionHead title="Nutrition" right={<AppText style={{ fontSize: 13, fontWeight: '600', color: t.muted }}>{mode === 'photo_diary' ? 'Photo diary' : "Today's targets"}</AppText>} />
            {mode === 'photo_diary' ? (
              <PlainCard>
                <AppText style={{ fontSize: 14, lineHeight: 19, color: t.muted }}>Photograph your meals and your coach looks through them.</AppText>
                <View style={{ flexDirection: 'row' }}>
                  <BlackButton title="Add a meal photo" onPress={() => router.navigate('/food')} />
                </View>
              </PlainCard>
            ) : (
              <PlainCard>
                {target ? (
                  <>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                      <CalorieRing pct={calories / target.calories} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <AppText style={{ fontSize: 15, fontWeight: '700', color: caloriesLeft < 0 ? t.warning : t.foreground }}>
                          <AppText style={{ fontSize: 28, fontWeight: '900', color: caloriesLeft < 0 ? t.warning : t.foreground }}>{Math.abs(caloriesLeft).toLocaleString('en-GB')}</AppText> kcal {caloriesLeft < 0 ? 'over' : 'left'}
                        </AppText>
                        <AppText style={{ fontSize: 13, color: t.muted }}>{Math.round(calories).toLocaleString('en-GB')} of {Math.round(target.calories).toLocaleString('en-GB')} eaten</AppText>
                      </View>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 12 }}>
                      <MacroBar label="Protein" value={todayLog?.protein ?? 0} target={target.protein} />
                      <MacroBar label="Carbs" value={todayLog?.carbs ?? 0} target={target.carbs} />
                      <MacroBar label="Fat" value={todayLog?.fat ?? 0} target={target.fat} />
                    </View>
                  </>
                ) : (
                  <AppText style={{ fontSize: 14, fontWeight: '600', lineHeight: 19, color: t.muted }}>
                    {held ? `${PLAN_BEING_SET_UP}. Your targets will appear here once they have been checked.` : NO_TARGETS_YET}
                  </AppText>
                )}
                <View style={{ flexDirection: 'row' }}>
                  <BlackButton title={mode === 'manual_import' ? 'Log your macros' : 'Log food'} onPress={() => router.navigate('/food')} />
                </View>
              </PlainCard>
            )}
          </View>
        ) : null}

        {areas.workouts || areas.activity ? (
          <View style={{ gap: 10 }}>
            <SectionHead
              title="Training"
              right={
                // Strength (lifts, bests and tested maxes) was three levels down and not reachable from Training (TR12).
                areas.strength ? (
                  <AppText onPress={() => router.navigate({ pathname: '/progress', params: { tab: 'strength' } })} accessibilityRole="link" style={{ fontSize: 13, fontWeight: '700', color: t.accentStrong, minHeight: 36, textAlignVertical: 'center' }}>
                    Lifts and bests
                  </AppText>
                ) : undefined
              }
            />
            {areas.workouts ? <TrainingCard title={training.title} subtitle={training.subtitle} week={training.week} onPress={openTraining} /> : <TrainingCard title="Step swaps" subtitle="Swap your steps for another activity" onPress={() => router.navigate('/activity')} />}
            {areas.workouts && lastWeekNotice ? <AppText style={{ fontSize: 12, fontWeight: '600', color: t.accentStrong, paddingHorizontal: 4 }}>{lastWeekNotice}</AppText> : null}
          </View>
        ) : null}

        {areas.weeklyLog && trackers.length > 0 ? (
          <View style={{ gap: 10 }}>
            <SectionHead
              title="Daily check-in"
              right={
                <AppText onPress={() => router.navigate('/checkin')} accessibilityRole="button" style={{ fontSize: 13, fontWeight: '700', color: t.accentStrong, minHeight: 36, textAlignVertical: 'center' }}>
                  {checkin.done ? 'Edit' : 'Log today'}
                </AppText>
              }
            />
            <PlainCard>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <AppText style={{ fontSize: 14, fontWeight: '700' }}>Today</AppText>
                <Chip tone={checkin.done ? 'accent' : 'neutral'}>{checkin.done ? 'Done for today' : anyIn ? checkin.detail : 'Not logged yet'}</Chip>
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <StatBox label={unit === 'st_lb' ? 'st & lb' : 'kg'} display={weight != null ? formatWeightCompact(weight, unit) : '—'} />
                {!disabled.has('sleep') ? <StatBox label="Sleep" display={sleep != null ? `${sleep}h` : '—'} light={sleep != null ? trafficLight('sleep', sleep) : null} /> : null}
                {!disabled.has('steps') ? <StatBox label="Steps" display={steps != null ? steps.toLocaleString('en-GB') : '—'} light={steps != null ? trafficLight('steps', steps) : null} /> : null}
                {!disabled.has('water') ? <StatBox label="Water" display={water != null ? `${water}L` : '—'} light={water != null ? trafficLight('water', water) : null} /> : null}
              </View>
            </PlainCard>
          </View>
        ) : null}

        <View style={{ gap: 10 }}>
          <SectionHead title="Progress and learning" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {areas.progress ? <HubTile icon="chartLine" title="Progress and results" subtitle="Weight, lifts, photos, scans" onPress={() => router.navigate('/progress')} /> : null}
            <HubTile icon="trophy" title="Big Dog standards" subtitle="Peak week scores" badge={tier === 'none' ? undefined : <Chip tone="accent">{TIER_TITLE[tier].replace(' Big Dog', '')}</Chip>} onPress={() => router.navigate('/bigdog')} />
            {areas.education ? <HubTile icon="bookOpen" title="Learn" subtitle="Video library" onPress={() => router.navigate('/learn')} /> : null}
            {areas.forms ? <HubTile icon="clipboardList" title="Forms" subtitle="From your coach" badge={pendingForms > 0 ? <Chip>{pendingForms} to do</Chip> : undefined} onPress={() => router.navigate('/forms')} /> : null}
          </View>
        </View>
      </ScrollView>
    </>
  );
}
