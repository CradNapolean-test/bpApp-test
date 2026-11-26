import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { bigDogCount } from '@ballistic/shared/bigDog';
import { longDate } from '@ballistic/shared/utils/progress';
import { WEIGHT_UNIT_OPTIONS, weightUnitOf, type WeightUnit } from '@ballistic/shared/utils/weightUnits';

import { ChangeEmailForm, ChangePasswordForm, DeletionCard, ProfileAvatar, ProfileChips, SwitchRow, ThemeChoice } from '@/components/account';
import { BandSlot } from '@/components/band';
import { BigDogCard } from '@/components/bigdog';
import { hasPushRow, PushSettingRow } from '@/components/push';
import { useSignOutGuard } from '@/components/sync';
import { AppText, ListGroup, ListRow, ScrollScreen, SectionLabel, Segmented } from '@/components/ui';
import { useUpdateProfileSetting } from '@/lib/account';
import { useBigDogResults } from '@/lib/bigDog';
import { usePushControls } from '@/lib/push';
import { useSession } from '@/lib/session';
import { useClientProfile, useCredits } from '@/lib/today';
import { spacing, useThemePreference } from '@/theme';

type OpenRow = 'password' | 'email' | null;

// The member's profile, laid out like the BP profile mockup: who they are, where they stand in Big Dog, their details, then the
// settings in small groups.
export default function Account() {
  const router = useRouter();
  const { session } = useSession();
  const signOutGuard = useSignOutGuard();
  const push = usePushControls();
  const profile = useClientProfile().data ?? null;
  const credits = useCredits().data;
  const bigDog = useBigDogResults();
  const themePreference = useThemePreference();
  const setting = useUpdateProfileSetting();
  const [openRow, setOpenRow] = useState<OpenRow>(null);

  const email = session?.user.email ?? '';
  const name = profile?.name?.trim() || email;
  const membership = credits?.membership ?? null;
  const plan = membership?.package?.name ?? null;
  const deletionRequested = profile?.deletion_requested_at != null;

  const bandLine = [profile?.date_of_birth ? longDate(profile.date_of_birth) : null, profile?.phone ?? null].filter(Boolean).join(' · ') || null;

  return (
    <ScrollScreen>
      <BandSlot route="account" title={name} subtitle={name !== email ? email : undefined} lead={<ProfileAvatar name={name} />}>
        <ProfileChips plan={plan} line={bandLine} />
      </BandSlot>

      {bigDog.isSuccess ? <BigDogCard count={bigDogCount(bigDog.data)} onPress={() => router.navigate('/bigdog')} /> : null}

      <View>
        <SectionLabel>My account</SectionLabel>
        <ListGroup>
          <ListRow icon="userCog" title="Personal details & goals" subtitle="Contact details, your goal and weights" onPress={() => router.navigate('/details')} />
          <ListRow icon="wallet" title="Credits & membership" subtitle="Balance, history and your plan" onPress={() => router.navigate('/credits')} />
          <ListRow icon="gift" title="Rewards & clubs" subtitle="Milestones and loyalty gifts" onPress={() => router.navigate('/rewards')} />
          <ListRow icon="lock" tone="neutral" title="Change password" onPress={() => setOpenRow(openRow === 'password' ? null : 'password')} />
          {openRow === 'password' ? <ChangePasswordForm /> : null}
          <ListRow icon="mail" tone="neutral" title="Change email" onPress={() => setOpenRow(openRow === 'email' ? null : 'email')} />
          {openRow === 'email' ? <ChangeEmailForm currentEmail={email} /> : null}
        </ListGroup>
      </View>

      <View>
        <SectionLabel>Notifications</SectionLabel>
        <ListGroup>
          {hasPushRow(push.status) ? <PushSettingRow controls={push} /> : null}
          <SwitchRow
            title="Reminders"
            subtitle="Check-ins, booked classes and birthday wishes"
            value={profile?.notifications_enabled ?? true}
            onChange={(next) => setting.mutate({ notifications_enabled: next })}
          />
          <SwitchRow
            title="Email notifications"
            subtitle="Messages your coach sends by email"
            value={profile?.email_notifications_enabled ?? true}
            onChange={(next) => setting.mutate({ email_notifications_enabled: next })}
          />
        </ListGroup>
        {setting.isError ? <AppText variant="small" color="danger" style={{ marginTop: 6 }}>Could not save that setting: {setting.error.message}</AppText> : null}
      </View>

      <View>
        <SectionLabel>Units</SectionLabel>
        {/* Kilograms or stones and pounds for bodyweight and goal weight everywhere in the app (D16). Weights are stored in kilograms. */}
        <View style={{ gap: spacing.sm }}>
          <Segmented<WeightUnit> value={weightUnitOf(profile?.weight_unit)} onChange={(v) => setting.mutate({ weight_unit: v })} options={WEIGHT_UNIT_OPTIONS} />
          <AppText variant="small" color="muted">Your bodyweight and goal weight, in check-ins, your goal and charts.</AppText>
        </View>
      </View>

      <View>
        <SectionLabel>Appearance</SectionLabel>
        <ThemeChoice value={themePreference} />
      </View>

      <View>
        <SectionLabel>Help</SectionLabel>
        <ListGroup>
          <ListRow icon="circleHelp" title="FAQs" subtitle="Common questions answered" onPress={() => router.navigate('/faq')} />
          <ListRow icon="messageCircle" title="Message your coach" onPress={() => router.navigate('/chat')} />
        </ListGroup>
      </View>

      <ListGroup>
        <ListRow icon="logOut" tone="danger" title="Log out" onPress={signOutGuard.request} />
      </ListGroup>
      {signOutGuard.sheet}

      <DeletionCard
        requested={deletionRequested}
        busy={setting.isPending}
        error={null}
        onRequest={() => setting.mutate({ deletion_requested_at: new Date().toISOString() })}
        onCancel={() => setting.mutate({ deletion_requested_at: null })}
      />
    </ScrollScreen>
  );
}
