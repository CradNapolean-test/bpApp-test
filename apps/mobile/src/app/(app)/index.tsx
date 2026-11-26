import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';

import { challengeHome } from '@ballistic/shared/utils/challengeHome';
import { clubProgress } from '@ballistic/shared/utils/clubs';
import { dayCaloriesOf } from '@ballistic/shared/utils/dailyLog';
import { firstWeekChecklist, firstWeekDay } from '@ballistic/shared/utils/firstWeek';
import { monthsSince, nextSessionsReward } from '@ballistic/shared/utils/home';
import { showsStreak } from '@ballistic/shared/utils/streak';
import { formatClassTime } from '@ballistic/shared/utils/dates';
import { checkinToday, homeWeek } from '@ballistic/shared/utils/memberHome';
import { foodLeft, workoutStripText } from '@ballistic/shared/utils/todayStrip';
import { weightUnitOf } from '@ballistic/shared/utils/weightUnits';

import { shortDay, WhatsNextCard } from '@/components/homeChallenge';
import { stripWorkoutOf } from '@/components/todayStrip';
import { FirstWeekCard } from '@/components/firstWeek';
import { DetailsConfirmBanner, EventBanner, ExploreTiles, FormsBanner, YourProgress } from '@/components/home';
import { PushCard } from '@/components/push';
import { HomeSkeleton } from '@/components/skeleton';
import { CheckInStatus } from '@/components/today';
import { MemberHeaderBand } from '@/components/memberHeader';
import { NextSessionTile, NoSessionTile, PlanPill, WeekStrip, YourDay, type DayTraining } from '@/components/yourDay';
import { AppText, Button, Screen } from '@/components/ui';
import { useGymReferralUrl, useNextEvent, useRewardList } from '@/lib/community';
import { useDayContext } from '@/lib/day';
import { useFirstWeekFacts, useSessionsDone, useWeekBookings } from '@/lib/home';
import { useScreenAccess } from '@/lib/screens';
import { useSession } from '@/lib/session';
import { useCredits, usePendingForms, useTodayWorkout, useUpcomingBookings } from '@/lib/today';
import { useMe } from '@/lib/useMe';
import { spacing, useTheme } from '@/theme';

export default function Today() {
  const { signOut } = useSession();
  const me = useMe();

  if (me.isPending) return <HomeSkeleton />;
  if (me.isError) {
    return (
      <Screen style={{ justifyContent: 'center', gap: spacing.md }}>
        <AppText color="danger">Could not load your account: {me.error.message}</AppText>
        <Button title="Try again" onPress={() => me.refetch()} />
      </Screen>
    );
  }
  // The member app is for members only; coaches and owners use the web dashboard.
  if (me.data.role !== 'client') {
    return (
      <Screen style={{ justifyContent: 'center', gap: spacing.md }}>
        <AppText variant="heading">This app is for members</AppText>
        <AppText color="muted">Coaches and owners use the Ballistic web dashboard.</AppText>
        <Button title="Sign out" variant="secondary" onPress={signOut} />
      </Screen>
    );
  }
  return <HomeContent />;
}

function HomeContent() {
  const { areas } = useScreenAccess();
  const t = useTheme();
  const router = useRouter();
  const { now, profileQ, profile, tz, todayIso, ready, logsQ, todayLog, target, targetHeld, streak, trackers } = useDayContext();

  // One small query per card, started together once the profile (which holds the timezone) is known.
  const bookingsQ = useUpcomingBookings(todayIso, ready);
  const creditsQ = useCredits();
  const formsQ = usePendingForms();
  const workoutQ = useTodayWorkout(todayIso, tz, ready);
  const doneQ = useSessionsDone();
  const weekQ = useWeekBookings(todayIso, ready);
  const rewardsQ = useRewardList();
  const eventQ = useNextEvent();
  const referral = useGymReferralUrl();

  const nextBooking = [...(bookingsQ.data ?? [])].sort((a, b) =>
    (a.booking_date + (a.class?.start_time ?? '')).localeCompare(b.booking_date + (b.class?.start_time ?? '')),
  )[0];
  const membership = creditsQ.data?.membership ?? null;
  const memberMonths = membership ? monthsSince(membership.started_at, now) : null;
  const sessionsDone = doneQ.data ?? 0;
  const club = clubProgress(sessionsDone);
  const nextReward = nextSessionsReward(rewardsQ.data ?? [], doneQ.data ?? 0);
  // D5: where the member is in a plan with a set length (the 6 Week Challenge), and in its last 2 weeks what comes next.
  const challenge = challengeHome(membership, todayIso, shortDay);
  const coachName = useMe().data?.coachName;
  // D15: the Today strip. The target is the food diary's own day target (useDayContext: dayTargetFor), none while the plan waits for the
  // coach. A half is left out when the member's plan or coach switched that screen off (a photo-diary member always keeps Food).
  const mode = profile?.nutrition_tracking_mode;
  const food =
    mode === 'photo_diary' || areas.food
      ? foodLeft({ mode, held: targetHeld, target, eaten: { calories: todayLog ? dayCaloriesOf(todayLog) : 0, protein: todayLog?.protein ?? 0 } })
      : null;
  const stripWorkout = areas.workouts && workoutQ.data ? stripWorkoutOf(workoutQ.data) : null;

  // D17: the first-week checklist, read only during the member's first 7 days and again each time Home comes back into view (a step
  // done on another screen is ticked on return; a read already on its way is reused rather than started again).
  const onboardedAt = profile?.onboarding_completed_at;
  const inFirstWeek = firstWeekDay(onboardedAt, todayIso, tz) != null;
  const firstWeekQ = useFirstWeekFacts(inFirstWeek);
  const refetchFirstWeek = firstWeekQ.refetch;
  useFocusEffect(
    useCallback(() => {
      if (inFirstWeek) void refetchFirstWeek({ cancelRefetch: false });
    }, [inFirstWeek, refetchFirstWeek]),
  );
  const firstWeek = firstWeekQ.data
    ? firstWeekChecklist({
        onboardedAt,
        today: todayIso,
        tz,
        facts: firstWeekQ.data,
        coachName,
        show: { photos: areas.photos, weighIn: areas.weeklyLog, forms: areas.forms },
      })
    : null;

  const [refreshing, setRefreshing] = useState(false);
  async function refresh() {
    setRefreshing(true);
    await Promise.all([profileQ.refetch(), logsQ.refetch(), bookingsQ.refetch(), creditsQ.refetch(), formsQ.refetch(), workoutQ.refetch(), doneQ.refetch(), weekQ.refetch(), ...(inFirstWeek ? [firstWeekQ.refetch()] : [])]);
    setRefreshing(false);
  }

  if (profileQ.isPending) return <HomeSkeleton />;
  if (profileQ.isError) {
    return (
      <Screen style={{ justifyContent: 'center', gap: spacing.md }}>
        <AppText color="danger">Could not load your profile: {profileQ.error.message}</AppText>
        <Button title="Try again" onPress={() => profileQ.refetch()} />
      </Screen>
    );
  }
  // Onboarding is handled before the tabs open (app/(app)/_layout.tsx); this only shows if that check could not run.
  if (!profile) {
    return (
      <Screen style={{ justifyContent: 'center', gap: spacing.md }}>
        <AppText variant="heading">Finish setting up your profile</AppText>
        <AppText color="muted">We could not find your profile yet. Check your connection and try again.</AppText>
        <Button title="Try again" onPress={() => profileQ.refetch()} />
      </Screen>
    );
  }

  const checkin = checkinToday(
    todayLog ? { sleep: todayLog.sleep, steps: todayLog.steps, water: todayLog.water, bodyweight: todayLog.bodyweight } : null,
    trackers,
    weightUnitOf(profile.weight_unit),
  );
  const week = homeWeek(weekQ.data ?? [], todayIso);
  const hour = now.getHours();
  const greeting = `${hour < 12 ? 'Morning' : hour < 18 ? 'Afternoon' : 'Evening'}, ${profile.name?.trim().split(/\s+/)[0] ?? 'there'}`;
  const nextIsToday = nextBooking?.booking_date === todayIso;
  const nextTime = formatClassTime(nextBooking?.class?.start_time);
  const todaysDayId = workoutQ.data?.status === 'workout' ? workoutQ.data.day.id : null;
  const workoutText = stripWorkout ? workoutStripText(stripWorkout) : null;
  // Training today: the programme's workout for the day or, with no programme running, the class booked for today.
  const training: DayTraining | null =
    stripWorkout && workoutText
      ? {
          done: stripWorkout.status === 'workout' && stripWorkout.done,
          counts: stripWorkout.status === 'workout',
          text: workoutText,
          onOpen: () => (todaysDayId ? router.navigate({ pathname: '/workout/[dayId]', params: { dayId: todaysDayId } }) : router.navigate('/workouts')),
        }
      : nextBooking && nextIsToday
        ? { done: nextBooking.attended, counts: true, text: { title: nextBooking.class?.name ?? 'Class', detail: nextTime ? `Booked for ${nextTime}` : 'Booked for today' }, onOpen: () => router.navigate('/classes') }
        : null;
  const todayCalories = todayLog ? dayCaloriesOf(todayLog) : 0;
  const dateLabel = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz });
  const seeWorkout = todaysDayId && nextIsToday ? todaysDayId : null;

  return (
    <View style={{ flex: 1, backgroundColor: t.background }}>
      <ScrollView
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.accent} />}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: spacing.md }}>
        <MemberHeaderBand eyebrow={dateLabel} title={greeting} large>
          {challenge ? <PlanPill name={challenge.planName} label={challenge.label} /> : null}
          <WeekStrip days={week.days} caption={week.caption} />
          {nextBooking ? (
            <NextSessionTile
              when={`${nextIsToday ? 'Today' : new Date(nextBooking.booking_date + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' })}${nextTime ? `, ${nextTime}` : ''}`}
              name={nextBooking.class?.name ?? 'Session'}
              status={nextIsToday ? <CheckInStatus booking={nextBooking} tz={tz} now={now} reason={null} onTeal /> : undefined}
              onOpen={() => router.navigate('/classes')}
              primary={seeWorkout ? { label: 'See the workout', onPress: () => router.navigate({ pathname: '/workout/[dayId]', params: { dayId: seeWorkout } }) } : { label: 'My bookings', onPress: () => router.navigate('/classes') }}
              secondary={seeWorkout ? { label: "Can't make it", onPress: () => router.navigate('/classes') } : null}
            />
          ) : (
            <NoSessionTile credits={creditsQ.data?.balance ?? 0} />
          )}
        </MemberHeaderBand>
        <View style={{ width: '100%', maxWidth: 520, alignSelf: 'center', padding: spacing.md, gap: spacing.md }}>
          {challenge?.whatsNext ? <WhatsNextCard home={challenge} gymId={membership?.package?.gym_id} coachName={coachName} /> : null}
          {firstWeek ? <FirstWeekCard week={firstWeek} intakeId={firstWeekQ.data?.intake?.id ?? null} /> : null}
          <DetailsConfirmBanner clientId={profile.client_id} requestedAt={profile.details_confirm_requested_at} />
          {eventQ.data ? <EventBanner key={eventQ.data.id} event={eventQ.data} /> : null}
          <YourDay
            checkin={areas.weeklyLog ? { ...checkin, onOpen: () => router.navigate('/checkin') } : null}
            food={food ? { left: food, eaten: todayCalories, target: target?.calories ?? null, onOpen: () => router.navigate('/food') } : null}
            training={training}
            streak={showsStreak(membership) ? streak : null}
            onOpenStreak={() => router.navigate('/checkin')}
          />
          {areas.forms ? <FormsBanner count={formsQ.data ?? 0} /> : null}
          <PushCard />
          <YourProgress sessionsDone={sessionsDone} club={club} memberMonths={memberMonths} nextReward={nextReward} />
          <ExploreTiles education={areas.education} referral={!!referral.url} />
        </View>
      </ScrollView>
    </View>
  );
}
