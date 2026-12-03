import { Link, useRouter } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, useWindowDimensions, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import type { BookingRow, ClientMembershipRow, ScheduleOccurrence } from '@ballistic/shared/data/types';
import { bookSummary, cancelSummary, sessionPayment, shortDayLabel, slotState, spots, type SessionCredit } from '@ballistic/shared/utils/booking';
import { cancelCreditWords } from '@ballistic/shared/utils/bookingWords';
import { bookSheetNote, cancelDeadline, cancelNote } from '@ballistic/shared/utils/cancelDeadline';
import { addDays, formatClassTime, toIsoDate, WEEKDAY_SHORT } from '@ballistic/shared/utils/dates';
import { bookDayMark, bookDayStatus } from '@ballistic/shared/utils/dayStrip';

import { useDaySwipeGuard } from '@/components/daySwipe';
import { Pressable } from '@/components/press';
import { CheckInStatus } from '@/components/today';
import { AppText, Button, Card, SheetFrame } from '@/components/ui';
import { radius, spacing, useTheme } from '@/theme';

const parseDay = (iso: string) => new Date(`${iso}T00:00:00Z`);
export function dayLabel(iso: string, todayIso: string): string {
  if (iso === todayIso) return 'Today';
  if (iso === toIsoDate(addDays(parseDay(todayIso), 1))) return 'Tomorrow';
  return parseDay(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}
const longDay = (iso: string) => parseDay(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---------- credits tile in the black band (taps through to the credits screen) ----------
export function CreditsHeader({ balance, membership, nextReset }: { balance: number; membership: ClientMembershipRow | null; nextReset: string }) {
  const t = useTheme();
  const pkg = membership?.package;
  return (
    <Link href="/credits" asChild>
      <Pressable accessibilityRole="button" accessibilityLabel="Credits and membership">
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.md, backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: radius.card, paddingHorizontal: 16, paddingVertical: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
            <AppText style={{ color: t.accent, fontSize: 26, fontWeight: '900', lineHeight: 30 }}>{balance}</AppText>
            <AppText style={{ color: '#f4f4f5', fontWeight: '600' }}>{balance === 1 ? 'credit' : 'credits'} left</AppText>
          </View>
          <View style={{ alignItems: 'flex-end', flexShrink: 1 }}>
            <AppText style={{ color: '#f4f4f5', fontWeight: '800' }} numberOfLines={1}>{pkg?.name ?? 'No membership'}</AppText>
            {pkg ? (
              <AppText style={{ color: '#a1a1aa', fontSize: 13 }}>
                {pkg.credits_per_week}/week · resets {parseDay(nextReset).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })}
              </AppText>
            ) : null}
          </View>
        </View>
      </Pressable>
    </Link>
  );
}

// ---------- day strip (in the band: round days, as on the web) ----------
const DAY_W = 44;
const DAY_GAP = 8;
// How wide the fade is at an edge with more days past it (BK23, as the web's 44px): about one day, so the day at the edge is visibly cut.
const FADE_W = 44;

// The band's colour fading to nothing, over the strip's edge, so the days past it look cut off (the web uses a mask; an overlay in the
// band's own colour looks the same here, as this strip only ever sits in the band).
function EdgeFade({ side, color }: { side: 'left' | 'right'; color: string }) {
  const id = side === 'left' ? 'bookStripFadeLeft' : 'bookStripFadeRight';
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, width: FADE_W, ...(side === 'left' ? { left: 0 } : { right: 0 }) }}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={id} x1={side === 'left' ? '0' : '1'} y1="0" x2={side === 'left' ? '1' : '0'} y2="0">
            <Stop offset="0" stopColor={color} stopOpacity={1} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

// A day booked has a solid ring, a day with only a waitlist place a dashed amber one (BK6). The strip fades at an edge with more days past
// it, so a phone that can't fit two weeks shows that it scrolls (BK23).
export function DayStrip({ days, selected, sessionDates, bookedDates, waitlistDates, onSelect }: { days: string[]; selected: string; sessionDates: Set<string>; bookedDates: Set<string>; waitlistDates: Set<string>; onSelect: (d: string) => void }) {
  const t = useTheme();
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const offset = useRef(0);
  const contentWidth = useRef(0);
  const viewWidth = useRef(0);
  const [width, setWidth] = useState(0);
  const [hidden, setHidden] = useState({ left: false, right: false });
  // Whether there are days past each edge, from where the strip is scrolled to, how wide it is and how wide its days are.
  const measure = (viewWidth: number) => {
    const max = contentWidth.current - viewWidth;
    const next = { left: offset.current > 2, right: viewWidth > 0 && offset.current < max - 2 };
    setHidden((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
  };
  const index = days.indexOf(selected);
  // A drag along the strip scrolls it; it never also changes the day (components/daySwipe.tsx).
  const swipeGuard = useDaySwipeGuard();

  // A swipe across the screen can walk the day picked off the end of what shows, so it is kept in view with a day's room either side
  // (the food and check-in strips do the same). A day tapped is already in view, and only moves the strip when it is at its very edge.
  useEffect(() => {
    if (!width || index < 0) return;
    const left = index * (DAY_W + DAY_GAP);
    const room = DAY_W + DAY_GAP;
    const end = Math.max(0, days.length * DAY_W + (days.length - 1) * DAY_GAP - width);
    let x = offset.current;
    if (left + DAY_W + room > x + width) x = left + DAY_W + room - width;
    else if (left - room < x) x = left - room;
    x = Math.min(end, Math.max(0, x));
    if (x !== offset.current) scroller.current?.scrollTo({ x, animated: true });
  }, [width, index, days.length]);

  return (
    <View>
      <ScrollView
        ref={scroller}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: DAY_GAP }}
        onLayout={(e: LayoutChangeEvent) => {
          viewWidth.current = e.nativeEvent.layout.width;
          setWidth(e.nativeEvent.layout.width);
          measure(viewWidth.current);
        }}
        onContentSizeChange={(w: number) => {
          contentWidth.current = w;
          measure(viewWidth.current);
        }}
        onScroll={(e: NativeSyntheticEvent<NativeScrollEvent>) => {
          offset.current = e.nativeEvent.contentOffset.x;
          contentWidth.current = e.nativeEvent.contentSize.width;
          viewWidth.current = e.nativeEvent.layoutMeasurement.width;
          measure(viewWidth.current);
        }}
        scrollEventThrottle={32}
        onTouchStart={swipeGuard}>
        {days.map((d) => {
          const dt = parseDay(d);
          const active = d === selected;
          const has = sessionDates.has(d);
          const mark = bookDayMark(d, bookedDates, waitlistDates);
          return (
            <Pressable
              key={d}
              onPress={() => onSelect(d)}
              accessibilityRole="button"
              accessibilityLabel={`${longDay(d)}${bookDayStatus(d, bookedDates, waitlistDates, has)}`}
              accessibilityState={{ selected: active }}
              style={{ width: DAY_W, alignItems: 'center', gap: 6 }}>
              <AppText style={{ fontSize: 11, fontWeight: active ? '700' : '600', color: active ? '#f4f4f5' : has ? '#a1a1aa' : '#52525b' }}>{WEEKDAY_SHORT[dt.getUTCDay()]}</AppText>
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: active ? '#f4f4f5' : has ? 'rgba(255,255,255,0.1)' : 'transparent',
                  borderWidth: mark && !active ? 2 : 0,
                  borderStyle: mark === 'waitlist' ? 'dashed' : 'solid',
                  borderColor: mark === 'waitlist' ? t.warning : t.accent,
                }}>
                <AppText style={{ fontSize: 15, fontWeight: active ? '800' : '600', color: active ? '#1d1d1b' : has ? '#f4f4f5' : '#52525b' }}>{dt.getUTCDate()}</AppText>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      {hidden.left ? <EdgeFade side="left" color={t.ink} /> : null}
      {hidden.right ? <EdgeFade side="right" color={t.ink} /> : null}
    </View>
  );
}

// ---------- one session in the list ----------
// `place` is the member's place in the queue when they are on this session's waitlist ("2nd in the queue", BK5), null when not known.
// Below this screen width the button goes under the class name instead of beside it: at 320 px a button such as "On waitlist" left the
// name about 70 px, so a long word in it broke in the middle.
const SLOT_NARROW_WIDTH = 360;

export function SessionSlot({ occ, existing, place, onBook, onManage }: { occ: ScheduleOccurrence; existing: BookingRow | undefined; place: string | null; onBook: () => void; onManage: () => void }) {
  const t = useTheme();
  const narrow = useWindowDimensions().width < SLOT_NARROW_WIDTH;
  const state = slotState(occ, existing);
  const s = spots(occ);
  // "9:30am" -> big "9:30" over a small "am".
  const time = formatClassTime(occ.startTime);
  const m = /^(\d{1,2}:\d{2})\s*(am|pm)$/i.exec(time ?? '');
  const pill = (label: string, color: string, bg: string, onPress: () => void, border?: string) => (
    <Pressable onPress={onPress} accessibilityRole="button" style={{ backgroundColor: bg, borderRadius: 12, minWidth: 72, height: 44, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderWidth: border ? 1.5 : 0, borderColor: border }}>
      <AppText style={{ color, fontWeight: '800' }}>{label}</AppText>
    </Pressable>
  );
  const action =
    state === 'booked'
      ? pill('Booked ✓', t.success, 'rgba(16,185,129,0.15)', onManage)
      : state === 'waitlisted'
        ? pill('On waitlist', t.warning, 'rgba(245,158,11,0.15)', onManage)
        : state === 'full'
          ? pill('Waitlist', t.warning, 'transparent', onBook, t.warning)
          : pill('Book', t.accentForeground, t.accent, onBook);
  const chipBg = s.full ? 'rgba(239,68,68,0.12)' : s.scarce ? 'rgba(245,158,11,0.15)' : t.accentSoft;
  const chipFg = s.full ? t.danger : s.scarce ? t.warning : t.accentStrong;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderRadius: radius.card, borderWidth: 1, borderColor: state === 'booked' ? t.success : t.border, backgroundColor: state === 'booked' ? 'rgba(16,185,129,0.08)' : t.card }}>
      <View style={{ width: 52, alignItems: 'center' }}>
        <AppText style={{ fontSize: 20, fontWeight: '800' }}>{m ? m[1] : time}</AppText>
        {m ? <AppText style={{ fontSize: 12, color: t.muted }}>{m[2].toLowerCase()}</AppText> : null}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: narrow ? 8 : 4, alignItems: 'flex-start' }}>
        <AppText style={{ fontSize: 15, fontWeight: '800' }} numberOfLines={2}>{occ.className}</AppText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {state === 'waitlisted' && place ? (
            <AppText style={{ fontSize: 12, fontWeight: '700', color: t.warning }}>{place}</AppText>
          ) : (
            <View style={{ borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, backgroundColor: chipBg }}>
              <AppText style={{ fontSize: 12, fontWeight: '700', color: chipFg }}>{s.full ? 'Full' : `${s.left} left`}</AppText>
            </View>
          )}
          {narrow ? action : null}
        </View>
      </View>
      {narrow ? null : action}
    </View>
  );
}

// ---------- confirmation sheets ----------
function SummaryRow({ label, value, tone }: { label: string; value: string; tone?: 'warn' | 'good' }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, paddingVertical: 10 }}>
      <AppText color="muted">{label}</AppText>
      <AppText style={{ fontWeight: '700', textAlign: 'right', flexShrink: 1 }} color={tone === 'warn' ? 'warning' : tone === 'good' ? 'success' : undefined}>{value}</AppText>
    </View>
  );
}

// A credit counts in the week the session runs (D13b, migration 0171): `credit` is what that day's week can pay with (useSessionCredits),
// and sessionPayment says the same as the web booking sheet. Until it loads, a session this week uses the balance on screen.
export function BookSheet({ occ, balance, credit, todayIso, nowMs, busy, error, onConfirm, onClose }: { occ: ScheduleOccurrence; balance: number; credit: SessionCredit | undefined; todayIso: string; nowMs: number; busy: boolean; error: string | null; onConfirm: () => void; onClose: () => void }) {
  const router = useRouter();
  const s = bookSummary(occ, balance);
  const pay = sessionPayment(occ.date, occ.creditCost, todayIso, credit, balance);
  const canConfirm = !pay.afterPlanEnd && (s.full || pay.enough);
  // After the cancel deadline the sheet says the credit won't come back, instead of "Cancel by ..." (BK21).
  const note = bookSheetNote(cancelDeadline(occ.date, occ.startTime, occ.cutoffHours, occ.blackoutStart, occ.blackoutEnd), nowMs);
  return (
    <SheetFrame title={s.full ? 'Join the waitlist' : 'Book this session'} onClose={onClose}>
      <View>
        <SummaryRow label="Session" value={occ.className} />
        <SummaryRow label="When" value={`${longDay(occ.date)} · ${formatClassTime(occ.startTime)}`} />
        {!s.full && !pay.afterPlanEnd ? (
          <>
            <SummaryRow label="Cost" value={plural(s.cost, 'credit')} />
            <SummaryRow
              label={pay.laterWeek ? `Left for the week of ${shortDayLabel(pay.weekStart)}` : "You'll have left"}
              value={pay.available == null || pay.left == null ? 'Checked when you book' : pay.enough ? plural(pay.left, 'credit') : `Only ${pay.available}`}
              tone={pay.enough ? undefined : 'warn'}
            />
          </>
        ) : null}
      </View>
      <AppText variant="small" color={!s.full && note.late ? 'warning' : 'muted'} style={!s.full && note.late ? { fontWeight: '600' } : undefined}>
        {s.full ? "This session is full. You'll be booked in automatically if a spot opens and you have a credit. Nothing is used until then." : note.text}
      </AppText>
      {pay.laterWeek && !s.full && !pay.afterPlanEnd ? (
        <AppText variant="small" color="muted">
          Credits count in the week the session runs. This one comes out of the credits for the week starting {shortDayLabel(pay.weekStart)}, not this week&apos;s.
        </AppText>
      ) : null}
      {pay.afterPlanEnd && credit?.planLastDay ? (
        <View style={{ gap: spacing.sm }}>
          <AppText color="warning" style={{ fontWeight: '600' }}>
            Your plan ends on {shortDayLabel(credit.planLastDay)}, so you can&apos;t book after that yet. Ask your coach what&apos;s next.
          </AppText>
          <Button
            title="Message your coach"
            variant="secondary"
            onPress={() => {
              onClose();
              router.navigate('/chat');
            }}
          />
        </View>
      ) : null}
      {/* Top-ups are manual, so the way on is the coach (BK3, as on the web). */}
      {!s.full && !pay.enough && !pay.afterPlanEnd ? (
        <View style={{ gap: spacing.sm }}>
          <AppText color="warning" style={{ fontWeight: '600' }}>
            {pay.laterWeek
              ? `You don't have enough credits for the week starting ${shortDayLabel(pay.weekStart)}. Ask your coach to top up.`
              : "You don't have enough credits for this session. Ask your coach to top up."}
          </AppText>
          <Button
            title="Message your coach"
            variant="secondary"
            onPress={() => {
              onClose();
              router.navigate('/chat');
            }}
          />
        </View>
      ) : null}
      {error ? <AppText color="danger">{error}</AppText> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><Button title="Not now" variant="secondary" onPress={onClose} /></View>
        <View style={{ flex: 1.4 }}><Button tone="accent" title={s.full ? 'Join waitlist' : 'Confirm booking'} loading={busy} disabled={!canConfirm} onPress={onConfirm} /></View>
      </View>
    </SheetFrame>
  );
}

// The real number of credits the session costs (BK7): "Your 2 credits" for a session that costs 2, nothing to refund for a free one.
export function CancelSheet({ booking, place, nowMs, blackoutStart, blackoutEnd, busy, error, onConfirm, onClose }: { booking: BookingRow; place: string | null; nowMs: number; blackoutStart: string | null; blackoutEnd: string | null; busy: boolean; error: string | null; onConfirm: () => void; onClose: () => void }) {
  const { waitlisted, late, refundUntilStart } = cancelSummary(booking, nowMs, blackoutStart, blackoutEnd);
  const words = cancelCreditWords(booking.class?.credit_cost);
  return (
    <SheetFrame title={waitlisted ? 'Leave the waitlist?' : 'Cancel this booking?'} onClose={onClose}>
      <View>
        <SummaryRow label="Session" value={booking.class?.name ?? 'Session'} />
        <SummaryRow label="When" value={`${longDay(booking.booking_date)} · ${formatClassTime(booking.class?.start_time)}`} />
        {waitlisted && place ? <SummaryRow label="Your place" value={place} /> : null}
        {!waitlisted && words.rowLabel ? <SummaryRow label={words.rowLabel} value={late ? words.notRefunded : words.refunded} tone={late ? 'warn' : 'good'} /> : null}
      </View>
      <AppText variant="small" color={late ? 'danger' : 'muted'} style={late ? { fontWeight: '600' } : undefined}>
        {waitlisted ? "You won't be charged anything." : refundUntilStart ? words.promotedLate : late ? words.late : words.inTime}
      </AppText>
      {error ? <AppText color="danger">{error}</AppText> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><Button title="Keep it" variant="secondary" onPress={onClose} /></View>
        <View style={{ flex: 1.4 }}><Button title={waitlisted ? 'Leave waitlist' : late ? 'Cancel anyway' : 'Cancel booking'} loading={busy} onPress={onConfirm} /></View>
      </View>
    </SheetFrame>
  );
}

// ---------- My bookings ----------
export function MyBookingCard({ booking, place, todayIso, tz, now, nowMs, blackoutStart, blackoutEnd, onCancel }: { booking: BookingRow; place: string | null; todayIso: string; tz: string; now: Date; nowMs: number; blackoutStart: string | null; blackoutEnd: string | null; onCancel: () => void }) {
  const t = useTheme();
  const { waitlisted, late, deadline, refundUntilStart } = cancelSummary(booking, nowMs, blackoutStart, blackoutEnd);
  const words = cancelCreditWords(booking.class?.credit_cost);
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.md }}>
        <View style={{ flexShrink: 1 }}>
          <AppText style={{ fontSize: 20, fontWeight: '800' }}>{formatClassTime(booking.class?.start_time)}</AppText>
          <AppText variant="small" color="muted" numberOfLines={1}>{booking.class?.name}</AppText>
          {waitlisted && place ? <AppText variant="small" style={{ fontWeight: '700', color: t.warning }}>{place}</AppText> : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <View style={{ backgroundColor: waitlisted ? 'rgba(245,158,11,0.15)' : 'rgba(16,185,129,0.15)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
            <AppText variant="small" style={{ color: waitlisted ? t.warning : t.success, fontWeight: '700' }}>{waitlisted ? 'Waitlist' : 'Booked'}</AppText>
          </View>
          <Pressable onPress={onCancel} accessibilityRole="button" style={{ borderWidth: 1, borderColor: t.border, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 6 }}>
            <AppText variant="small" style={{ fontWeight: '700' }}>{waitlisted ? 'Leave' : 'Cancel'}</AppText>
          </Pressable>
        </View>
      </View>
      {deadline ? (
        <AppText variant="small" color={late ? 'danger' : 'muted'}>
          {refundUntilStart ? words.promotedNote : late ? words.lateNote : cancelNote(deadline)}
        </AppText>
      ) : null}
      {!waitlisted && booking.booking_date === todayIso ? <CheckInStatus booking={booking} tz={tz} now={now} /> : null}
    </Card>
  );
}
