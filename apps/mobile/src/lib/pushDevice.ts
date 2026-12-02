import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AppState, Linking, Platform } from 'react-native';

import { parsePendingForget, requestPushForget, serializePendingForget, sessionIdFromAccessToken } from '@ballistic/shared/utils/pushForget';

import { authStorage } from '@/lib/authStorage';
import { supabase } from '@/lib/supabase';

// This phone's side of push notifications (the sending side is the web's lib/push.ts and lib/expoPush.ts). Native only: the browser build uses
// pushDevice.web.ts, which does nothing.
//
// A phone is registered by its Expo push token in the push_devices table (migration 0113) through register_push_device(), under
// the member's own sign-in; turning push off, and signing out, delete that row. Whether push is "on" for a member on this phone
// is whether the row for this phone's token exists.
//
// Needs two things this test build may not have yet: a development or store build (Expo Go cannot receive remote push on
// Android) and an EAS project id in the app config (extra.eas.projectId), created when the app is first built with EAS.

// Expo Go on Android no longer supports remote push at all (it needs a development or store build), so there it is treated
// like a simulator: unsupported, and no push API is called.
const inExpoGoOnAndroid = Platform.OS === 'android' && Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

// A notification that arrives while the app is open is shown as a banner, without a sound.
try {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
} catch {
  /* a build without notification support: nothing to set up */
}

export type PushStatus =
  | 'unsupported' // a simulator or the browser: cannot receive push
  | 'unavailable' // this build has no EAS project id, so no token can be made
  | 'undetermined' // the phone has not been asked for permission yet
  | 'denied' // the member refused in the phone's settings; only they can change that
  | 'off' // allowed, but this phone is not registered for the signed-in member
  | 'on';

export const pushProjectId: string | null =
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId ?? null;

// ---------- what is kept on this phone ----------
// The token of this phone, once registered, the sign-in session it was registered under, and whether the Home card asking to turn
// notifications on was dismissed. All three are removed at sign-out (clearPushLocal, called from clearCachedData).
// FORGET_KEY is different: a removal that could not reach the server at sign-out (offline). It outlives the sign-out on purpose, and
// goes once the server has done it (retryPendingPushForget). It is only written once the sign-out has really happened: at sign-out the
// removal is first kept as a candidate (CANDIDATE_KEY), and clearPushLocal, which runs when the phone is really signed out
// (SessionProvider's SIGNED_OUT, clearCachedData), turns it into the note. A sign-out that fails leaves the member signed in with their
// registration, as it should.
const TOKEN_KEY = 'bp-push-token';
const SESSION_KEY = 'bp-push-session';
const CARD_KEY = 'bp-push-card-dismissed';
const FORGET_KEY = 'bp-push-forget';
const CANDIDATE_KEY = 'bp-push-forget-candidate';

const read = (key: string): string | null => {
  try {
    return authStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string | null) => {
  try {
    if (value === null) authStorage.removeItem(key);
    else authStorage.setItem(key, value);
  } catch {
    /* storage unavailable: the choice just is not remembered */
  }
};

export const getPushToken = () => read(TOKEN_KEY);
export const isPushCardDismissed = () => read(CARD_KEY) === '1';
export const dismissPushCard = () => write(CARD_KEY, '1');
export function clearPushLocal() {
  const candidate = read(CANDIDATE_KEY);
  if (candidate) write(FORGET_KEY, candidate);
  write(CANDIDATE_KEY, null);
  write(TOKEN_KEY, null);
  write(SESSION_KEY, null);
  write(CARD_KEY, null);
}

// ---------- status, turning on and off ----------
export async function readPushStatus(): Promise<PushStatus> {
  if (!Device.isDevice || inExpoGoOnAndroid) return 'unsupported';
  if (!pushProjectId) return 'unavailable';
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) return permission.canAskAgain ? 'undetermined' : 'denied';
  const token = getPushToken();
  if (!token) return 'off';
  const { data, error } = await supabase.from('push_devices').select('id').eq('expo_token', token).maybeSingle();
  if (error) throw error;
  return data ? 'on' : 'off';
}

// Android 8+ needs a channel before a notification (and, on Android 13+, before the permission prompt).
async function ensureAndroidChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('default', { name: 'Messages and reminders', importance: Notifications.AndroidImportance.HIGH });
}

// Makes (or refreshes) this phone's registration for the signed-in member. Tokens can change, so this is also done at app start.
async function registerThisPhone() {
  if (!pushProjectId) throw new Error('Push notifications are not set up in this version of the app.');
  await ensureAndroidChannel();
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: pushProjectId });
  // The session this registration is made under (the server keeps it too, migration 0180), so a removal that cannot reach the server
  // at sign-out can be finished later for exactly this registration.
  const { data: auth } = await supabase.auth.getSession();
  const sessionId = sessionIdFromAccessToken(auth.session?.access_token);
  const { error } = await supabase.rpc('register_push_device', {
    p_token: token,
    p_platform: Platform.OS === 'ios' ? 'ios' : 'android',
    p_device_name: Device.modelName ?? null, // the model ("iPhone 15"), not the name the member gave their phone
  });
  if (error) throw error;
  write(TOKEN_KEY, token);
  write(SESSION_KEY, sessionId);
  // This phone's registration now belongs to the signed-in member and session: an older note about the same phone is out of date (it
  // could only remove what was just registered), so it goes.
  if (parsePendingForget(read(FORGET_KEY))?.token === token) write(FORGET_KEY, null);
  if (parsePendingForget(read(CANDIDATE_KEY))?.token === token) write(CANDIDATE_KEY, null);
}

// Asks the phone's permission if it has not been asked (and may be asked again), then registers. Returns where that left things.
export async function enablePush(): Promise<PushStatus> {
  if (!Device.isDevice || inExpoGoOnAndroid) return 'unsupported';
  if (!pushProjectId) return 'unavailable';
  await ensureAndroidChannel();
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) return permission.canAskAgain ? 'undetermined' : 'denied';
  await registerThisPhone();
  return 'on';
}

// Turns push off for the signed-in member on this phone (the phone's own permission is left as it is).
export async function disablePush() {
  const token = getPushToken();
  if (token) {
    const { error } = await supabase.from('push_devices').delete().eq('expo_token', token);
    if (error) throw error;
  }
  write(TOKEN_KEY, null);
}

// At app start: a member who has push on gets their registration refreshed (tokens change, and "last seen" moves on).
export async function refreshPushRegistration() {
  if (!Device.isDevice || inExpoGoOnAndroid || !pushProjectId || !getPushToken()) return;
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) return;
  await registerThisPhone();
}

// Before signing out, so the member stops getting notifications on this phone. Best effort with a short limit: offline, sign-out
// still goes ahead, and the removal is kept as a candidate that becomes a note once the phone is really signed out (clearPushLocal), to
// be finished the next time the app is opened online (retryPendingPushForget). Without that, the server would keep sending to this
// phone: an offline sign-out never reaches it. What else is kept on the phone is cleared by the sign-out itself (clearCachedData).
export async function unregisterPushOnSignOut() {
  const token = getPushToken();
  const sessionId = read(SESSION_KEY);
  const attempt = disablePush().then(
    () => true,
    () => false
  );
  const done = await Promise.race([attempt, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 4000))]);
  write(CANDIDATE_KEY, !done && token && sessionId ? serializePendingForget({ token, sessionId }) : null);
  Notifications.setBadgeCountAsync(0).catch(() => {});
}

// Finishes a removal noted at an offline sign-out: the web app's server removes the registration for this phone's token and the
// session it was registered under, signed in or not (app/api/phone/forget-push). The note goes once that is done; offline, or with no
// server address in this build (EXPO_PUBLIC_WEB_URL), it stays for next time. Never throws.
let forgetting = false;
export async function retryPendingPushForget(): Promise<void> {
  if (forgetting) return;
  const raw = read(FORGET_KEY);
  if (!raw) return;
  const pending = parsePendingForget(raw);
  if (!pending) {
    write(FORGET_KEY, null);
    return;
  }
  forgetting = true;
  try {
    const done = await requestPushForget({ fetch: (url, init) => fetch(url, init), webUrl: process.env.EXPO_PUBLIC_WEB_URL, pending });
    if (done && read(FORGET_KEY) === raw) write(FORGET_KEY, null);
  } catch {
    /* kept for next time */
  } finally {
    forgetting = false;
  }
}

// Each time the app starts, and each time it comes back to the front (a phone often comes back online in between).
setTimeout(() => {
  void retryPendingPushForget();
}, 0);
try {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void retryPendingPushForget();
  });
} catch {
  /* no app state here (tests, the browser build uses pushDevice.web.ts): nothing to watch */
}

export const openPhoneSettings = () => Linking.openSettings();
