import type { ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import type { TrafficLight } from '@ballistic/shared/utils/accountability';

import { ON_TEAL } from '@/components/memberHeader';
import { Icon, type IconName } from '@/components/icons';
import { Pressable } from '@/components/press';
import { AppText } from '@/components/ui';
import { radius, useTheme } from '@/theme';

// The pieces of the Coach tab ("My coaching", web CoachingHub.tsx): the coach tile that sits in the black header, then today's calories and
// macros, today's workout, today's check-in numbers and a grid of tiles. Layout only; app/(app)/coach.tsx supplies the numbers.

export function SectionHead({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, paddingHorizontal: 4 }}>
      <AppText accessibilityRole="header" style={{ fontSize: 16, fontWeight: '800' }}>{title}</AppText>
      {right}
    </View>
  );
}

// The coach, on a teal tile in the black header: their name, their newest message, and one way into the chat.
export function CoachTile({ coach, unread, latest, onMessage }: { coach: string | null; unread: number; latest: { text: string; when: string } | null; onMessage: () => void }) {
  const t = useTheme();
  return (
    <View accessibilityLabel="Your coach" style={{ backgroundColor: t.accent, borderRadius: radius.card, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#1d1d1b', alignItems: 'center', justifyContent: 'center' }}>
          <AppText style={{ color: '#5fd6d6', fontSize: 17, fontWeight: '800' }}>{(coach ?? 'C')[0].toUpperCase()}</AppText>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <AppText style={{ color: ON_TEAL, fontSize: 18, fontWeight: '900' }} numberOfLines={1}>{coach ? `${coach}, your coach` : 'Your coach'}</AppText>
          <AppText style={{ color: ON_TEAL, fontSize: 13, fontWeight: '500' }}>Chat, voice notes and photos</AppText>
        </View>
        {unread > 0 ? (
          <View style={{ height: 24, borderRadius: 12, paddingHorizontal: 10, backgroundColor: '#1d1d1b', justifyContent: 'center' }}>
            <AppText style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>{unread} new</AppText>
          </View>
        ) : null}
      </View>
      {latest ? (
        <View style={{ borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: 'rgba(4,31,31,0.1)' }}>
          <AppText style={{ color: ON_TEAL, fontSize: 14, fontWeight: '500', lineHeight: 19 }} numberOfLines={3}>
            {latest.text} <AppText style={{ color: ON_TEAL, fontWeight: '700' }}>{latest.when}</AppText>
          </AppText>
        </View>
      ) : null}
      <Pressable onPress={onMessage} accessibilityRole="button" style={{ height: 44, borderRadius: 12, backgroundColor: '#1d1d1b', alignItems: 'center', justifyContent: 'center' }}>
        <AppText style={{ color: '#fff', fontSize: 14, fontWeight: '700' }}>{coach ? `Message ${coach}` : 'Message your coach'}</AppText>
      </Pressable>
    </View>
  );
}

export function CalorieRing({ pct }: { pct: number }) {
  const t = useTheme();
  const r = 30;
  const c = 2 * Math.PI * r;
  const filled = Math.min(1, Math.max(0, pct)) * c;
  return (
    <Svg width={72} height={72} viewBox="0 0 72 72">
      <Circle cx={36} cy={36} r={r} fill="none" strokeWidth={9} stroke={t.border} />
      {filled > 0 ? <Circle cx={36} cy={36} r={r} fill="none" strokeWidth={9} strokeLinecap="round" stroke={t.accent} strokeDasharray={`${filled} ${c}`} transform="rotate(-90 36 36)" /> : null}
    </Svg>
  );
}

export function MacroBar({ label, value, target }: { label: string; value: number; target: number }) {
  const t = useTheme();
  const pct = target > 0 ? Math.min(100, Math.max(0, (value / target) * 100)) : 0;
  return (
    <View style={{ flex: 1, minWidth: 0 }} accessible accessibilityLabel={`${Math.round(value)} of ${Math.round(target)} grams of ${label.toLowerCase()}`}>
      <AppText style={{ fontSize: 13, fontWeight: '700' }}>{label}</AppText>
      <AppText style={{ fontSize: 12, color: t.muted }}>{Math.round(value)} / {Math.round(target)} g</AppText>
      <View style={{ marginTop: 6, height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: t.border }}>
        <View style={{ height: 8, borderRadius: 4, backgroundColor: t.accent, width: `${pct}%` }} />
      </View>
    </View>
  );
}

// A full-width near-black action (Log food) and its outlined sibling.
export function BlackButton({ title, onPress }: { title: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={{ flex: 1, height: 44, borderRadius: 12, backgroundColor: t.action, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 }}>
      <AppText style={{ color: t.actionForeground, fontSize: 14, fontWeight: '700' }}>{title}</AppText>
    </Pressable>
  );
}

export function Chip({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'accent' }) {
  const t = useTheme();
  return (
    <View style={{ height: 24, borderRadius: 12, paddingHorizontal: 10, justifyContent: 'center', backgroundColor: tone === 'accent' ? t.accentSoft : t.cardMuted }}>
      <AppText style={{ fontSize: 12, fontWeight: '800', color: tone === 'accent' ? t.accentStrong : t.foreground }}>{children}</AppText>
    </View>
  );
}

// Training: today's workout (or why there is none) with a dark icon tile.
export function TrainingCard({ title, subtitle, week, onPress }: { title: string; subtitle: string; week?: number; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}. ${subtitle}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderRadius: radius.card, borderWidth: 1, borderColor: t.border, backgroundColor: t.card }}>
      <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: '#1d1d1b', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="dumbbell" size={18} color="#5fd6d6" />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <AppText style={{ fontSize: 15, fontWeight: '700' }} numberOfLines={1}>{title}</AppText>
        <AppText style={{ fontSize: 13, color: t.muted }} numberOfLines={1}>{subtitle}</AppText>
      </View>
      {week ? <Chip>Week {week}</Chip> : null}
      <Icon name="chevronRight" size={18} color={t.muted} />
    </Pressable>
  );
}

const LIGHT: Record<TrafficLight, 'success' | 'warning' | 'danger'> = { green: 'success', amber: 'warning', red: 'danger' };

export function StatBox({ label, display, light }: { label: string; display: string; light?: TrafficLight | null }) {
  const t = useTheme();
  const colour = light ? t[LIGHT[light]] : display === '—' ? t.muted : t.foreground;
  return (
    <View accessible accessibilityLabel={`${label} ${display === '—' ? 'not logged' : display}`} style={{ flex: 1, minWidth: 0, borderRadius: 12, backgroundColor: t.cardMuted, paddingHorizontal: 4, paddingVertical: 12, alignItems: 'center' }}>
      <AppText maxFontSizeMultiplier={1.2} style={{ fontSize: 17, fontWeight: '900', color: colour }} numberOfLines={1}>{display}</AppText>
      <AppText maxFontSizeMultiplier={1.2} style={{ marginTop: 6, fontSize: 11, fontWeight: '700', letterSpacing: 0.5, textTransform: 'uppercase', color: t.muted }}>{label}</AppText>
    </View>
  );
}

// One of the tiles at the bottom of the hub.
export function HubTile({ icon, title, subtitle, badge, onPress }: { icon: IconName; title: string; subtitle: string; badge?: ReactNode; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}. ${subtitle}`} style={{ flexBasis: '48%', flexGrow: 1, minHeight: 96, justifyContent: 'space-between', gap: 8, padding: 12, borderRadius: 18, borderWidth: 1, borderColor: t.border, backgroundColor: t.card }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={18} color={t.accentStrong} />
        </View>
        {badge}
      </View>
      <View>
        <AppText style={{ fontSize: 14, fontWeight: '700' }}>{title}</AppText>
        <AppText style={{ fontSize: 12, color: t.muted }}>{subtitle}</AppText>
      </View>
    </Pressable>
  );
}

export function PlainCard({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <View style={{ gap: 14, padding: 16, borderRadius: radius.card, borderWidth: 1, borderColor: t.border, backgroundColor: t.card }}>{children}</View>;
}
