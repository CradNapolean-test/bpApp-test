import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { Image, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { OnBandContext } from '@/components/band';
import { Icon } from '@/components/icons';
import { Pressable } from '@/components/press';
import { SyncStrip } from '@/components/sync';
import { AppText } from '@/components/ui';
import { useChatUnread, useOwnUserId } from '@/lib/chat';
import { useUnreadNotifications } from '@/lib/notifications';
import { useTheme } from '@/theme';

// The black header at the top of the member's four tabs (web MemberHeader.tsx): an eyebrow line, a bold title, the messages and
// notifications buttons top right, and whatever else the screen keeps in it (Home's week strip and next-session tile).
// It runs up under the status bar, so it adds the phone's top inset itself.

export const INK = '#1d1d1b';
// On the teal message bubble the icon is near-black in both themes: white on this teal is too faint to read.
export const ON_TEAL = '#041f1f';
const MAX_WIDTH = 520;

function RoundButton({ icon, label, onPress, lit, count, dot }: { icon: 'messageSquare' | 'bell'; label: string; onPress: () => void; lit?: boolean; count?: number; dot?: boolean }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={4}>
      <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: lit ? t.accent : 'transparent', borderWidth: lit ? 0 : 1, borderColor: 'rgba(255,255,255,0.15)' }}>
        <Icon name={icon} size={20} color={lit ? ON_TEAL : '#f4f4f5'} />
        {count && count > 0 ? (
          <View style={{ position: 'absolute', top: -4, right: -4, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: t.danger, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: INK }}>
            <AppText style={{ color: '#fff', fontSize: 10, fontWeight: '800', lineHeight: 12 }}>{count > 9 ? '9+' : count}</AppText>
          </View>
        ) : null}
        {dot ? <View style={{ position: 'absolute', top: 10, right: 10, width: 10, height: 10, borderRadius: 5, backgroundColor: t.warning, borderWidth: 2, borderColor: INK }} /> : null}
      </View>
    </Pressable>
  );
}

export function MemberHeaderBand({
  eyebrow,
  title,
  subtitle,
  large = false,
  lead,
  showMessages = true,
  showBell = true,
  onBack,
  children,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  // Home's greeting is a size up from a screen title.
  large?: boolean;
  // Something to the left of the title (the member's avatar on Profile).
  lead?: ReactNode;
  showMessages?: boolean;
  showBell?: boolean;
  // A screen opened from a tab: a round back button to the left of the title.
  onBack?: () => void;
  children?: ReactNode;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const clientId = useOwnUserId();
  const unreadChat = useChatUnread(clientId).data ?? 0;
  const unreadNotes = useUnreadNotifications().data ?? 0;
  return (
    <View style={{ backgroundColor: INK, borderBottomLeftRadius: 28, borderBottomRightRadius: 28 }}>
      <View style={{ width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: 20, gap: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          {onBack ? (
            <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" hitSlop={4}>
              <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)' }}>
                <Icon name="arrowLeft" size={20} color="#f4f4f5" />
              </View>
            </Pressable>
          ) : null}
          {lead}
          <View style={{ flex: 1, minWidth: 0 }}>
            {eyebrow ? <AppText style={{ color: '#a1a1aa', fontSize: 13 }} numberOfLines={1}>{eyebrow}</AppText> : null}
            <AppText maxFontSizeMultiplier={1.3} style={{ color: '#f4f4f5', fontSize: large ? 28 : 24, fontWeight: '800', lineHeight: large ? 34 : 30 }} numberOfLines={1} accessibilityRole="header">{title}</AppText>
            {subtitle ? <AppText style={{ color: '#a1a1aa', fontSize: 13 }} numberOfLines={1}>{subtitle}</AppText> : null}
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {showMessages ? <RoundButton icon="messageSquare" label={unreadChat > 0 ? `Messages, ${unreadChat} unread` : 'Messages'} lit={unreadChat > 0} count={unreadChat} onPress={() => router.navigate('/chat')} /> : null}
            {showBell ? <RoundButton icon="bell" label={unreadNotes > 0 ? `Notifications, ${unreadNotes} new` : 'Notifications'} dot={unreadNotes > 0} onPress={() => router.navigate('/notifications')} /> : null}
          </View>
        </View>
        {children ? <OnBandContext.Provider value>{children}</OnBandContext.Provider> : null}
      </View>
      <SyncStrip />
    </View>
  );
}

// The signed-out screens (sign in, reset password): a slim black band with just the wordmark; the heading sits on the light area below
// (owner, 13 Nov 2026: where the band holds only text it feels too much).
export function AuthBand() {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ backgroundColor: INK, borderBottomLeftRadius: 28, borderBottomRightRadius: 28 }}>
      <View style={{ width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', paddingTop: insets.top + 14, paddingBottom: 16, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Image source={require('../../assets/images/logo-mark.png')} style={{ width: 28 * (411 / 271), height: 28 }} resizeMode="contain" accessibilityLabel="Ballistic Performance" accessibilityIgnoresInvertColors />
        <AppText style={{ color: '#f4f4f5', fontSize: 15, fontWeight: '800', letterSpacing: 1 }}>BALLISTIC PERFORMANCE</AppText>
      </View>
    </View>
  );
}
