import { Apple, Award, BookOpen, Bell, Users, CheckSquare, Dumbbell, House, MessageSquare, MessagesSquare, Settings, TrendingUp } from 'lucide-react';

// Screens are grouped into categories rather than one flat tab bar.
export type Screen =
  | 'Today'
  | 'Setup'
  | 'Account'
  | 'Info'
  | 'Big Dog'
  | 'Coaching'
  | 'Events'
  | 'Feedback'
  | 'Refer a Friend'
  | 'Rewards'
  | 'FAQs'
  | 'Weekly Log'
  | 'Forms'
  | 'Education'
  | 'Food Tracking'
  | 'Meal Planner'
  | 'Recipes'
  | 'Photo Diary'
  | 'Activity'
  | 'Insights'
  | 'Overview'
  | 'Metrics'
  | 'Progress & Photos'
  | 'Body Scans'
  | 'Strength'
  | 'Workout'
  | 'Credits'
  | 'Messages'
  | 'Notifications';

export type Category = 'Home' | 'Coach' | 'Community' | 'Learn' | 'Achievements' | 'Nutrition' | 'Training' | 'Accountability' | 'Progress' | 'Messages' | 'Account Settings' | 'Notifications';
export const CATEGORY_ORDER: Category[] = ['Home', 'Nutrition', 'Training', 'Accountability', 'Progress', 'Achievements', 'Learn', 'Messages', 'Account Settings', 'Notifications'];

// The mobile bottom tab bar shows only these 5 -- Messages, Account Settings and
// Notifications move to header icons instead (see BottomTabBar.tsx / DashboardShell.tsx), a
// tab bar can't comfortably fit 8.
export const BOTTOM_TAB_CATEGORIES: Category[] = ['Home', 'Nutrition', 'Training', 'Accountability', 'Progress'];

// The client's own mobile app follows the owner's BP mockups: Home / Book / Coach / Profile.
// 'Book' is the Classes area (not a category); 'Coach' is a hub that leads into the
// coaching categories below, which then open as sub-screens with a back arrow to the hub.
export const CLIENT_TAB_CATEGORIES: Category[] = ['Home', 'Coach', 'Account Settings'];
export const COACH_HUB_CATEGORIES: Category[] = ['Nutrition', 'Training', 'Accountability', 'Progress', 'Learn', 'Messages'];

// Only these show a row of sibling "pills" for a member. Everything else is a single page (or a
// drill-in from a list) with its own title and a back arrow -- pills are for switching between
// views of the same thing (e.g. Workout / Activity), not a substitute for a menu.
// Check-in (Accountability) has no tabs: the daily check-in and Forms each open as their own screen (owner, Nov 2026).
export const CLIENT_PILL_CATEGORIES: Category[] = ['Nutrition', 'Training', 'Progress'];

export const CLIENT_CATEGORY_TITLE: Partial<Record<Category, string>> = {
  Coach: 'My coaching',
  Accountability: 'Check-in',
  Progress: 'Progress & results',
  Learn: 'Learn',
  Community: 'Community',
  'Account Settings': 'My profile',
  Notifications: 'Notifications',
};

// One name for each screen wherever it shows (CL14): the member's tabs and titles, the coach's tabs for a member, "Screens for this
// member", a plan's screen list and the page title. The phone app uses the same words. A screen not listed goes by its own name. The
// `Screen` values themselves are stored (a member's switched-off screens, a plan's screens), so they stay as they are.
export const SCREEN_NAME: Partial<Record<Screen, string>> = {
  Setup: 'Personal details',
  Credits: 'Credits & membership',
  Info: 'Notes',
  Education: 'Learn',
  // The "Can't get your steps in?" calculator: other activities that make up for steps not walked. "Activity" read like a log of
  // what the member did (TR13), so members and coaches both call it Step swaps.
  Activity: 'Step swaps',
  'Weekly Log': 'Daily check-in',
  // The member's progress summary. "Overview" is the coach's page about a member, so this one is "Summary".
  Overview: 'Summary',
  'Food Tracking': 'Food diary',
  'Meal Planner': 'Meal planner',
  'Photo Diary': 'Photo diary',
  'Progress & Photos': 'Photos',
  'Body Scans': 'Body scans',
  'Big Dog': 'Big Dog standards',
  'Refer a Friend': 'Refer a friend',
  Rewards: 'Rewards & clubs',
  FAQs: 'FAQs & help',
};

export function screenName(screen: Screen): string {
  return SCREEN_NAME[screen] ?? screen;
}

// Single-page screens: the header shows the screen's own name instead of its area's.
const OWN_TITLE: Screen[] = ['Setup', 'Credits', 'Big Dog', 'Events', 'Feedback', 'Refer a Friend', 'Rewards', 'FAQs', 'Education', 'Weekly Log'];
export const SCREEN_TITLE: Partial<Record<Screen, string>> = Object.fromEntries(OWN_TITLE.map((s) => [s, screenName(s)]));

export const CATEGORY_ICON: Record<Category, typeof House> = {
  Home: House,
  Coach: MessagesSquare,
  Community: Users,
  Learn: BookOpen,
  Achievements: Award,
  Nutrition: Apple,
  Training: Dumbbell,
  Accountability: CheckSquare,
  Progress: TrendingUp,
  Messages: MessageSquare,
  'Account Settings': Settings,
  Notifications: Bell,
};

// Coach-toggleable from the client dashboard nav -- Today/Setup/Account/Credits/
// Messages are core infrastructure and stay permanently on, matching PT Distinction's own
// Tools tab (only ever toggles tracking modules, never account/billing screens).
export const DISABLEABLE_SCREENS: Screen[] = [
  'Food Tracking',
  'Meal Planner',
  'Recipes',
  'Workout',
  'Activity',
  'Weekly Log',
  'Forms',
  'Education',
  'Insights',
  'Overview',
  'Progress & Photos',
  'Body Scans',
  'Strength',
];

// Narrows + defensively filters raw DB strings against the real allowlist, so a stray/stale
// row can never accidentally hide a core screen.
export function toDisabledScreenSet(raw: string[]): Set<Screen> {
  const allowed = new Set(DISABLEABLE_SCREENS);
  return new Set(raw.filter((s): s is Screen => allowed.has(s as Screen)));
}

// Layers a membership tier's screen access under the client's own per-client toggles -- the
// tier (package.included_screens) sets the ceiling of what a client on it can ever see;
// clientDisabled can only take away further, never restore what the tier excludes. null
// tierIncludedScreens means the tier doesn't restrict anything, matching every package that
// predates this feature. Recomputed from the caller's current membership on every call --
// there's no synced/stored "effective" state, so a package edit or reassignment takes effect
// on the client's very next load.
export function toEffectiveDisabledScreenSet(clientDisabled: string[], tierIncludedScreens: string[] | null): Set<Screen> {
  const disabled = toDisabledScreenSet(clientDisabled);
  if (tierIncludedScreens !== null) {
    const included = new Set(tierIncludedScreens);
    for (const screen of DISABLEABLE_SCREENS) {
      if (!included.has(screen)) disabled.add(screen);
    }
  }
  return disabled;
}

export type NutritionTrackingMode = 'full_tracking' | 'manual_import' | 'photo_diary';

// Accountability = did-you-do-the-thing (check-ins, habits, coach-flagged insights);
// Progress = how-are-you-changing (trend lines, photos, measurements over time).
export function screensForCategory(
  category: Category,
  isCoachView: boolean,
  disabledScreens: Set<Screen> = new Set(),
  nutritionMode: NutritionTrackingMode = 'full_tracking'
): Screen[] {
  const screens = ((): Screen[] => {
    switch (category) {
      case 'Home':
        return ['Today'];
      case 'Coach':
        return ['Coaching'];
      case 'Community':
        return ['Events', 'Feedback', 'Refer a Friend', 'Rewards', 'FAQs'];
      case 'Nutrition':
        // manual_import shows the same Food Tracking screen, but FoodTrackingTab branches
        // internally to a simple per-section macro-entry form instead of the food-search
        // diary. photo_diary swaps the granular per-food screens for the photo-based one.
        if (nutritionMode === 'manual_import') return ['Food Tracking'];
        if (nutritionMode === 'photo_diary') return ['Photo Diary'];
        return ['Food Tracking', 'Meal Planner', 'Recipes'];
      case 'Training':
        return ['Workout', 'Activity'];
      case 'Accountability':
        return ['Weekly Log', 'Forms'];
      case 'Progress':
        // Insights (adaptive maintenance / plateau checks) is coach-only for now.
        return isCoachView ? ['Overview', 'Metrics', 'Insights', 'Strength', 'Progress & Photos', 'Body Scans'] : ['Overview', 'Metrics', 'Strength', 'Progress & Photos', 'Body Scans'];
      case 'Learn':
        return ['Education'];
      case 'Achievements':
        // A coach's own tab for recording a client's Big Dog results. Members reach the same page
        // from their Profile, so this category is coach-only.
        return isCoachView ? ['Big Dog'] : [];
      case 'Messages':
        return ['Messages'];
      case 'Notifications':
        return ['Notifications'];
      case 'Account Settings':
        // 'Account' (password/email/notifications/theme) operates on the *logged-in* auth
        // session -- shown only on the client's own dashboard. A coach viewing a client here
        // must never see it: clicking "change password" would silently change the COACH's own
        // password, not the client's, since supabase.auth.updateUser() always targets whoever
        // is actually signed in.
        return isCoachView ? ['Setup', 'Credits', 'Info'] : ['Account', 'Setup', 'Credits', 'Big Dog'];
    }
  })();
  // Metrics goes with Overview: a member whose Overview is switched off does not get the charts either.
  return screens.filter((s) => !disabledScreens.has(s) && !(s === 'Metrics' && disabledScreens.has('Overview')));
}
