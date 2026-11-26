import { useRouter, type Href, type Tabs } from 'expo-router';
import { useEffect, useState } from 'react';
import { Keyboard, Platform, Pressable, View } from 'react-native';

import { AppText } from '@/components/ui';
import { useBandSlot } from '@/components/band';
import { INK, MemberHeaderBand, ON_TEAL } from '@/components/memberHeader';
import { Icon, type IconName } from '@/components/icons';
import { useChatUnread, useOwnUserId } from '@/lib/chat';
import { useTheme } from '@/theme';

// The member app's frame, matching the web app: four tabs along the bottom (Home / Book / Coach / Profile) and one
// header on top. Everything else (food, workouts, chat, progress, ...) is opened from one of the four and keeps that
// tab lit, with a back arrow in the header.

// The tab bar and header props, taken from the Tabs component itself (expo-router does not export these types).
type TabsProps = React.ComponentProps<typeof Tabs>;
type BottomTabBarProps = Parameters<NonNullable<TabsProps['tabBar']>>[0];
type ScreenOptionsObject = Exclude<NonNullable<TabsProps['screenOptions']>, (...args: never[]) => unknown>;
type BottomTabHeaderProps = Parameters<NonNullable<ScreenOptionsObject['header']>>[0];

const TABS = [
  { name: 'index', label: 'Home', icon: 'house' },
  { name: 'classes', label: 'Book', icon: 'calendarDays' },
  { name: 'coach', label: 'Coach', icon: 'messagesSquare' },
  { name: 'account', label: 'Profile', icon: 'user' },
] as const satisfies readonly { name: string; label: string; icon: IconName }[];

type TabName = (typeof TABS)[number]['name'];

// Which tab is lit on each route: the four tabs themselves, plus the screens opened from them.
const TAB_OF: Record<string, TabName> = {
  index: 'index',
  notifications: 'index',
  classes: 'classes',
  coach: 'coach',
  food: 'coach',
  workouts: 'coach',
  'workout/[dayId]': 'coach',
  chat: 'coach',
  progress: 'coach',
  checkin: 'coach',
  forms: 'coach',
  'form/[assignmentId]': 'coach',
  learn: 'coach',
  'course/[assignmentId]': 'coach',
  recipes: 'coach',
  'meal-plan': 'coach',
  activity: 'coach',
  bigdog: 'account',
  events: 'index',
  feedback: 'index',
  refer: 'index',
  rewards: 'index',
  faq: 'index',
  account: 'account',
  details: 'account',
  'confirm-details': 'index',
  credits: 'account',
};

// Where the back arrow goes when there is nothing to go back to (the page was opened directly, e.g. a refreshed
// browser tab). Normally it just goes back to wherever the member came from.
const BACK_TO: Record<string, Href> = {
  notifications: '/',
  credits: '/account',
  food: '/coach',
  workouts: '/coach',
  'workout/[dayId]': '/workouts',
  chat: '/coach',
  progress: '/coach',
  checkin: '/coach',
  forms: '/coach',
  'form/[assignmentId]': '/forms',
  learn: '/coach',
  'course/[assignmentId]': '/learn',
  recipes: '/coach',
  'meal-plan': '/coach',
  activity: '/coach',
  bigdog: '/account',
  events: '/',
  feedback: '/',
  refer: '/',
  rewards: '/',
  faq: '/',
  details: '/account',
};

// Screens that share a row of pills with their neighbours (Nutrition, Training, Check-in).
const PILL_PAGES = new Set(['food', 'meal-plan', 'recipes', 'workouts', 'activity', 'checkin', 'forms']);

// The Android keyboard resizes the screen; the tab bar would sit on top of it and eat the space the chat needs.
function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return open;
}

// The tab to light for the screen on show. Credits can be opened from Book or from Profile; it lights whichever of the
// two the member came from (the navigator's history says which).
function activeTab(state: BottomTabBarProps['state']): TabName {
  const name = state.routes[state.index]?.name ?? '';
  if (name === 'credits') {
    // The tab bar's view of the state no longer types `history` (expo-router 58), but the real navigator state still carries it.
    const history = ((state as { history?: { key: string }[] }).history ?? []) as { key: string }[];
    for (let i = history.length - 2; i >= 0; i--) {
      const from = state.routes.find((r) => r.key === history[i].key)?.name;
      if (from === 'classes' || from === 'account') return from;
    }
  }
  return TAB_OF[name] ?? 'index';
}

export function BottomTabs({ state, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const t = useTheme();
  const clientId = useOwnUserId();
  const unread = useChatUnread(clientId).data ?? 0;
  const keyboardOpen = useKeyboardOpen();
  const active = activeTab(state);
  if (keyboardOpen) return null;

  // A black pill that floats above the bottom of the screen; the lit tab is a teal shape (web ClientBottomTabBar).
  return (
    <View style={{ paddingBottom: Math.max(insets.bottom, 8) + 4, paddingTop: 8, paddingHorizontal: 16, backgroundColor: t.background }}>
      <View style={{ flexDirection: 'row', width: '100%', maxWidth: 448, alignSelf: 'center', gap: 4, padding: 6, borderRadius: 24, backgroundColor: INK, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 }}>
        {TABS.map((tab) => {
          const route = state.routes.find((r) => r.name === tab.name);
          if (!route) return null;
          const isActive = active === tab.name;
          const showDot = tab.name === 'coach' && unread > 0;
          // Near-black on the teal: white on this teal is too faint to read.
          const color = isActive ? ON_TEAL : '#d4d4d8';
          const onPress = () => {
            const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            // Pressing the lit tab while on one of its sub-screens still goes back to the tab's own page.
            if (!event.defaultPrevented) navigateToTab(route.key);
          };
          return (
            <Pressable
              key={tab.name}
              onPress={onPress}
              accessibilityRole="tab"
              accessibilityLabel={showDot ? `${tab.label}, ${unread} unread` : tab.label}
              accessibilityState={{ selected: isActive }}
              aria-selected={isActive}
              style={{ flex: 1, height: 52, borderRadius: 18, alignItems: 'center', justifyContent: 'center', gap: 2, backgroundColor: isActive ? t.accent : 'transparent' }}>
              <View>
                <Icon name={tab.icon} size={21} color={color} />
                {showDot ? <View style={{ position: 'absolute', top: -2, right: -6, width: 10, height: 10, borderRadius: 5, backgroundColor: t.warning, borderWidth: 2, borderColor: isActive ? t.accent : INK }} /> : null}
              </View>
              <AppText maxFontSizeMultiplier={1.2} style={{ color, fontSize: 11, fontWeight: '700' }}>{tab.label}</AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function AppHeader({ routeName, title }: { routeName: string; title?: string }) {
  const router = useRouter();
  const slot = useBandSlot(routeName);

  const fallback = BACK_TO[routeName];
  // Switching between a page's pills (Food Tracking / Meal Planner / Recipes, ...) is not a step the back arrow should retrace:
  // like the web, it leaves the group for the page it was opened from.
  const goBack = () => (PILL_PAGES.has(routeName) && fallback ? router.navigate(fallback) : router.canGoBack() ? router.back() : fallback ? router.replace(fallback) : undefined);

  const isTab = routeName === 'classes' || routeName === 'coach' || routeName === 'account';
  // Tab pages: the title alone. Pages opened from a tab: a back button, the title and what the page keeps in the band (pills, date strip).
  return (
    <MemberHeaderBand
      title={slot?.title ?? title ?? ''}
      eyebrow={slot?.eyebrow}
      subtitle={slot?.subtitle}
      lead={slot?.lead}
      onBack={isTab || !fallback ? undefined : goBack}
      showMessages={routeName !== 'chat'}
      showBell={routeName !== 'notifications'}>
      {slot?.node}
    </MemberHeaderBand>
  );
}

// The Tabs navigator calls this for every screen; the title comes from each screen's `title` option.
export function renderHeader({ route, options }: BottomTabHeaderProps) {
  return <AppHeader routeName={route.name} title={options.title} />;
}
