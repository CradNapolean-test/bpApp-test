import { useRouter } from 'expo-router';
import { View } from 'react-native';

import type { CreditsLedgerRow } from '@ballistic/shared/data/types';
import { isoDateInTz } from '@ballistic/shared/utils/dates';
import { planCountdown } from '@ballistic/shared/utils/planCountdown';
import { friendlyCreditReason } from '@ballistic/shared/utils/creditReason';

import { Icon } from '@/components/icons';
import { AppText, Button, Card, ScrollScreen, SectionLabel } from '@/components/ui';
import { creditRowsShown, useCreditBuckets, useCreditLedger, useMemberSince } from '@/lib/classes';
import { timezoneOf, useClientProfile, useCredits, useNow } from '@/lib/today';
import { useMe } from '@/lib/useMe';
import { radius, spacing, useTheme } from '@/theme';

const longDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
// A day key ("2025-03-14") read as that day wherever the phone is.
const longDay = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function LedgerRow({ row, first }: { row: CreditsLedgerRow; first: boolean }) {
  const t = useTheme();
  const positive = row.delta > 0;
  const booking = /^booked|^cancel|^refund/i.test(row.reason);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: spacing.md, paddingVertical: 12, borderTopWidth: first ? 0 : 1, borderTopColor: t.border }}>
      <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={booking ? 'calendarDays' : 'plus'} size={18} color={t.accentStrong} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <AppText style={{ fontWeight: '700' }} numberOfLines={2}>{friendlyCreditReason(row.reason)}</AppText>
        <AppText variant="small" color="muted">
          {shortDate(row.created_at)} · {row.bucket === 'membership' ? 'weekly allowance' : 'bonus'}
          {row.expires_at && positive && !row.expired_at ? ` · expires ${shortDate(row.expires_at)}` : ''}
        </AppText>
      </View>
      <AppText style={{ fontWeight: '800', fontSize: 16, color: positive ? t.accentStrong : t.foreground }}>{positive ? `+${row.delta}` : row.delta}</AppText>
    </View>
  );
}

export default function Credits() {
  const t = useTheme();
  const router = useRouter();
  const now = useNow(60_000);
  const profile = useClientProfile().data;
  const todayIso = isoDateInTz(now, timezoneOf(profile));
  const credits = useCredits();
  const buckets = useCreditBuckets();
  const ledger = useCreditLedger();
  // When they actually joined (RO15), not the current plan's start.
  const meQ = useMe();
  const since = useMemberSince(meQ.data?.gymId ?? null, !meQ.isPending).data ?? null;
  const membership = credits.data?.membership ?? null;
  const pkg = membership?.package ?? null;
  // A plan with a set length (the 6 Week Challenge): how long it is and which week the member is in (D5).
  const countdown = membership && pkg?.duration_weeks ? planCountdown({ ...membership, durationWeeks: pkg.duration_weeks }, todayIso) : null;
  const balance = credits.data?.balance ?? 0;
  // 10 rows, then "Show more"; the weekly resets that changed nothing are left out (BK24).
  const rows = creditRowsShown(ledger.data?.pages ?? []);

  return (
    <ScrollScreen refreshing={ledger.isRefetching} onRefresh={() => { credits.refetch(); buckets.refetch(); ledger.refetch(); }}>
      <View style={{ backgroundColor: t.accent, borderRadius: radius.card, padding: spacing.md, gap: 4 }}>
        <AppText style={{ color: '#041f1f', fontSize: 11, fontWeight: '800', letterSpacing: 1.3, textTransform: 'uppercase' }}>Your balance</AppText>
        <AppText style={{ color: '#041f1f', fontSize: 32, fontWeight: '900' }}>{plural(balance, 'credit')}</AppText>
        {buckets.data ? <AppText style={{ color: '#041f1f', fontSize: 14 }}>{buckets.data.membership} from your weekly allowance · {buckets.data.bonus} bonus.{pkg ? ' Your allowance resets every Saturday.' : ''}</AppText> : null}
        <View style={{ marginTop: spacing.sm }}>
          <Button tone="ink" title="Book a class" onPress={() => router.navigate('/classes')} />
        </View>
      </View>

      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingHorizontal: 4 }}>
          <AppText style={{ fontSize: 16, fontWeight: '800' }}>History</AppText>
          <AppText style={{ fontSize: 13, fontWeight: '600', color: t.muted }}>Newest first</AppText>
        </View>
        <View style={{ backgroundColor: t.card, borderRadius: radius.card, borderWidth: 1, borderColor: t.border, overflow: 'hidden' }}>
          {ledger.isPending ? <AppText color="muted" style={{ padding: spacing.md }}>Loading…</AppText> : null}
          {ledger.isError ? <AppText color="danger" style={{ padding: spacing.md }}>Could not load your history.</AppText> : null}
          {ledger.isSuccess && rows.length === 0 ? <AppText color="muted" style={{ padding: spacing.md }}>Nothing yet.</AppText> : null}
          {rows.map((r, i) => <LedgerRow key={r.id} row={r} first={i === 0} />)}
        </View>
        {ledger.hasNextPage ? (
          <Button
            title={ledger.isFetchNextPageError ? 'Could not load more. Try again' : 'Show more'}
            variant="secondary"
            loading={ledger.isFetchingNextPage}
            onPress={() => ledger.fetchNextPage()}
          />
        ) : null}
      </View>

      <View style={{ gap: 10 }}>
        <SectionLabel>Your membership</SectionLabel>
        <Card style={{ gap: spacing.sm }}>
          {pkg ? (
            <>
              <AppText style={{ fontSize: 16, fontWeight: '800' }}>{pkg.name}</AppText>
              {pkg.description ? <AppText color="muted">{pkg.description}</AppText> : null}
              <View>
                {[
                  ['Weekly allowance', `${plural(pkg.credits_per_week, 'credit')} a week`],
                  ...(pkg.advance_booking_days != null ? [['Book up to', `${pkg.advance_booking_days} days ahead`]] : []),
                  ...(membership?.started_at && membership.started_at > todayIso ? [['Starts', longDate(membership.started_at)]] : []),
                  ...(countdown?.totalWeeks
                    ? [['Length', `${countdown.totalWeeks} weeks${countdown.state === 'active' && countdown.week ? ` · you are in week ${countdown.week}` : ''}`]]
                    : []),
                  ...(membership?.scheduled_end ? [['Ends', longDate(membership.scheduled_end)]] : []),
                  ...(since ? [['Member since', longDay(since.date)]] : []),
                ].map(([label, value]) => (
                  <View key={label} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 9, borderTopWidth: 1, borderTopColor: t.border }}>
                    <AppText color="muted">{label}</AppText>
                    <AppText style={{ fontWeight: '700' }}>{value}</AppText>
                  </View>
                ))}
              </View>
            </>
          ) : (
            <>
              <AppText color="muted">No membership plan is set up on your account yet. Ask your coach.</AppText>
              {since ? (
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 9, borderTopWidth: 1, borderTopColor: t.border }}>
                  <AppText color="muted">Member since</AppText>
                  <AppText style={{ fontWeight: '700' }}>{longDay(since.date)}</AppText>
                </View>
              ) : null}
            </>
          )}
        </Card>
      </View>
    </ScrollScreen>
  );
}
