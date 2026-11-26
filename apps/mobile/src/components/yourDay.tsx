import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import type { HomeWeekDay } from '@ballistic/shared/utils/memberHome';
import type { FoodLeft, StripText } from '@ballistic/shared/utils/todayStrip';

import { Icon } from '@/components/icons';
import { INK, ON_TEAL } from '@/components/memberHeader';
import { Pressable } from '@/components/press';
import { AppText } from '@/components/ui';
import { radius, useTheme } from '@/theme';

// Member Home, "Your day" (web MemberHome.tsx): a black header holds the greeting, the week and the next session; under it one card
// says what is left to do today. Layout only: the numbers come from the same places the Home screen always read them from.

// ---- header pieces ----

export function WeekStrip({ days, caption }: { days: HomeWeekDay[]; caption: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {days.map((d) => (
          <View key={d.iso} accessible accessibilityLabel={d.description} style={{ alignItems: 'center', gap: 6, flex: 1 }}>
            <AppText style={{ fontSize: 11, color: d.isToday ? '#f4f4f5' : '#a1a1aa', fontWeight: d.isToday ? '700' : '600' }}>{d.label}</AppText>
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: d.state === 'trained' ? t.accent : d.state === 'today' ? '#f4f4f5' : d.state === 'booked' ? 'transparent' : 'rgba(255,255,255,0.07)',
                borderWidth: d.state === 'booked' ? 2 : 0,
                borderColor: t.accent,
              }}>
              {d.state === 'trained' ? (
                <Icon name="check" size={16} color={ON_TEAL} strokeWidth={3} />
              ) : (
                <AppText style={{ fontSize: 14, fontWeight: d.state === 'today' ? '800' : d.state === 'booked' ? '700' : '600', color: d.state === 'today' ? INK : d.state === 'booked' ? '#5fd6d6' : '#a1a1aa' }}>{d.dayNum}</AppText>
              )}
            </View>
          </View>
        ))}
      </View>
      <AppText style={{ fontSize: 12, color: '#a1a1aa' }}>{caption}</AppText>
    </View>
  );
}

export function PlanPill({ name, label }: { name: string; label: string }) {
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.navigate('/credits')}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${label}. Open credits and membership`}
      style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, borderRadius: 999, paddingHorizontal: 12, backgroundColor: 'rgba(42,191,191,0.2)', maxWidth: '100%' }}>
      <Icon name="calendarDays" size={14} color="#5fd6d6" />
      <AppText style={{ color: '#5fd6d6', fontSize: 12, fontWeight: '700', flexShrink: 1 }} numberOfLines={1}>{name} · {label}</AppText>
    </Pressable>
  );
}

// The next booked session on a solid teal tile. `status` is the check-in line or button for a session that is today.
export function NextSessionTile({
  when,
  name,
  status,
  onOpen,
  primary,
  secondary,
}: {
  when: string;
  name: string;
  status?: ReactNode;
  onOpen: () => void;
  primary: { label: string; onPress: () => void };
  secondary?: { label: string; onPress: () => void } | null;
}) {
  const t = useTheme();
  return (
    <View accessibilityLabel="Your next session" style={{ backgroundColor: t.accent, borderRadius: radius.card, padding: 16, gap: 12 }}>
      <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${name}, ${when}. Open Book`}>
        <AppText style={{ color: ON_TEAL, fontSize: 11, fontWeight: '800', letterSpacing: 1.3, textTransform: 'uppercase' }}>{when}</AppText>
        <AppText style={{ color: ON_TEAL, fontSize: 26, fontWeight: '900', marginTop: 4, lineHeight: 31 }}>{name}</AppText>
      </Pressable>
      {status}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Pressable onPress={primary.onPress} accessibilityRole="button" style={{ flex: 1, height: 44, borderRadius: 12, backgroundColor: INK, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 }}>
          <AppText style={{ color: '#fff', fontWeight: '700', fontSize: 14 }}>{primary.label}</AppText>
        </Pressable>
        {secondary ? (
          <Pressable onPress={secondary.onPress} accessibilityRole="button" style={{ height: 44, borderRadius: 12, borderWidth: 1.5, borderColor: 'rgba(4,31,31,0.55)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 }}>
            <AppText style={{ color: ON_TEAL, fontWeight: '700', fontSize: 14 }}>{secondary.label}</AppText>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

// Nothing booked: a dashed outline with one way out, to the booking screen.
export function NoSessionTile({ credits }: { credits: number }) {
  const t = useTheme();
  const router = useRouter();
  return (
    <View accessibilityLabel="Your next session" style={{ borderRadius: radius.card, padding: 16, gap: 12, borderWidth: 1.5, borderStyle: 'dashed', borderColor: 'rgba(255,255,255,0.3)', backgroundColor: 'rgba(255,255,255,0.06)' }}>
      <View>
        <AppText style={{ color: '#a1a1aa', fontSize: 11, fontWeight: '800', letterSpacing: 1.3, textTransform: 'uppercase' }}>Next session</AppText>
        <AppText style={{ color: '#f4f4f5', fontSize: 26, fontWeight: '900', marginTop: 4, lineHeight: 31 }}>No class booked</AppText>
        <AppText style={{ color: '#d4d4d8', fontSize: 14, marginTop: 4 }}>
          {credits > 0 ? `You have ${credits} credit${credits === 1 ? '' : 's'}. ` : ''}Pick a class to get your next session in.
        </AppText>
      </View>
      <Pressable onPress={() => router.navigate('/classes')} accessibilityRole="button" style={{ height: 44, borderRadius: 12, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center' }}>
        <AppText style={{ color: ON_TEAL, fontWeight: '800', fontSize: 14 }}>Book now</AppText>
      </Pressable>
    </View>
  );
}

// ---- Your day card ----

function Done() {
  const t = useTheme();
  return (
    <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name="check" size={16} color={ON_TEAL} strokeWidth={3} />
    </View>
  );
}
function ToDo() {
  const t = useTheme();
  return <View style={{ width: 36, height: 36, borderRadius: 18, borderWidth: 2, borderStyle: 'dashed', borderColor: t.muted }} />;
}
function FoodRing({ pct }: { pct: number }) {
  const t = useTheme();
  const r = 15;
  const c = 2 * Math.PI * r;
  const filled = Math.min(1, Math.max(0, pct)) * c;
  return (
    <Svg width={36} height={36} viewBox="0 0 36 36">
      <Circle cx={18} cy={18} r={r} fill="none" strokeWidth={5} stroke={t.border} />
      {filled > 0 ? <Circle cx={18} cy={18} r={r} fill="none" strokeWidth={5} strokeLinecap="round" stroke={t.accent} strokeDasharray={`${filled} ${c}`} transform="rotate(-90 18 18)" /> : null}
    </Svg>
  );
}

function DayRow({ lead, title, detail, warn, action, onPress, first }: { lead: ReactNode; title: string; detail: string; warn?: boolean; action?: string; onPress: () => void; first: boolean }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}. ${detail}`} style={{ minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: first ? 0 : 1, borderTopColor: t.border }}>
      {lead}
      <View style={{ flex: 1, minWidth: 0 }}>
        <AppText style={{ fontSize: 15, fontWeight: '700' }}>{title}</AppText>
        <AppText style={{ fontSize: 13, lineHeight: 18, color: warn ? t.warning : t.muted, fontWeight: warn ? '600' : '400' }}>{detail}</AppText>
      </View>
      {action ? (
        <View style={{ height: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 12, backgroundColor: t.accentSoft }}>
          <AppText style={{ color: t.accentStrong, fontWeight: '700', fontSize: 14 }}>{action}</AppText>
        </View>
      ) : (
        <Icon name="chevronRight" size={18} color={t.muted} />
      )}
    </Pressable>
  );
}

function foodDetail(left: FoodLeft, eaten: number, target: number | null): { detail: string; warn?: boolean; action: string } {
  const n = (v: number) => Math.round(v).toLocaleString('en-GB');
  switch (left.kind) {
    case 'photo_diary':
      return { detail: 'Photo diary. Add a photo of each meal.', action: 'Add' };
    case 'held':
      return { detail: 'Your plan is being set up. Targets show once your coach has checked it.', action: 'Open' };
    case 'no_target':
      return { detail: 'No targets yet. Open your food diary.', action: 'Open' };
    case 'numbers': {
      const protein = left.proteinLeft > 0 ? `${left.proteinLeft} g protein to go.` : 'Protein target hit.';
      if (left.caloriesLeft < 0) return { detail: `${n(Math.abs(left.caloriesLeft))} kcal over today. ${protein}`, warn: true, action: 'Log' };
      return { detail: `${n(eaten)} of ${n(target ?? 0)} kcal. ${protein}`, action: 'Log' };
    }
  }
}

export interface DayCheckin { done: boolean; detail: string; onOpen: () => void }
export interface DayFood { left: FoodLeft; eaten: number; target: number | null; onOpen: () => void }
export interface DayTraining { done: boolean; counts: boolean; text: Pick<StripText, 'title' | 'detail'>; onOpen: () => void }

export function YourDay({ checkin, food, training, streak, onOpenStreak }: { checkin: DayCheckin | null; food: DayFood | null; training: DayTraining | null; streak?: number | null; onOpenStreak?: () => void }) {
  const t = useTheme();
  if (!checkin && !food && !training) return null;
  // Only the things that are either done or not: food is a running total, so it is left out of the count.
  const counted = [checkin, training && training.counts ? training : null].filter((x): x is DayCheckin | DayTraining => x != null);
  const doneCount = counted.filter((x) => x.done).length;
  const allDone = counted.length > 0 && doneCount === counted.length;

  const rows: { key: string; lead: ReactNode; title: string; detail: string; warn?: boolean; action?: string; onPress: () => void }[] = [];
  if (checkin) rows.push({ key: 'checkin', lead: checkin.done ? <Done /> : <ToDo />, title: 'Daily check-in', detail: checkin.detail, action: checkin.done ? undefined : 'Log', onPress: checkin.onOpen });
  if (food) {
    const fd = foodDetail(food.left, food.eaten, food.target);
    rows.push({ key: 'food', lead: food.left.kind === 'numbers' && food.target ? <FoodRing pct={food.eaten / food.target} /> : <ToDo />, title: 'Food', detail: fd.detail, warn: fd.warn, action: fd.action, onPress: food.onOpen });
  }
  if (training) rows.push({ key: 'training', lead: training.done ? <Done /> : <ToDo />, title: 'Training', detail: [training.text.title, training.text.detail].filter(Boolean).join(' · '), onPress: training.onOpen });

  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 4 }}>
        <AppText style={{ fontSize: 16, fontWeight: '800' }}>Your day</AppText>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {streak != null && streak > 0 ? (
            <Pressable onPress={onOpenStreak} accessibilityRole="button" style={{ minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, borderRadius: 999, backgroundColor: t.cardMuted }}>
              <Icon name="flame" size={14} color={t.warning} />
              <AppText style={{ fontSize: 12, fontWeight: '700' }}>{streak} day{streak === 1 ? '' : 's'} in a row</AppText>
            </Pressable>
          ) : null}
          {counted.length > 0 ? <AppText style={{ fontSize: 13, fontWeight: '600', color: allDone ? t.accentStrong : t.muted }}>{allDone ? 'All done today' : `${doneCount} of ${counted.length} done`}</AppText> : null}
        </View>
      </View>
      <View style={{ backgroundColor: t.card, borderRadius: radius.card, borderWidth: 1, borderColor: t.border, overflow: 'hidden' }}>
        {rows.map((r, i) => (
          <DayRow key={r.key} lead={r.lead} title={r.title} detail={r.detail} warn={r.warn} action={r.action} onPress={r.onPress} first={i === 0} />
        ))}
      </View>
    </View>
  );
}
