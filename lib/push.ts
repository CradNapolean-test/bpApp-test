import webpush from 'web-push';
import * as Sentry from '@sentry/nextjs';
import { createAdminClient } from '@/lib/supabase/admin';
import { checkPushConfig, pushFailureKey } from '@/lib/pushConfig';
import { sendExpoPush } from '@/lib/expoPush';

// Push, server-only: browser Web Push (push_subscriptions), and for members also the phone app (push_devices, through Expo's push service,
// SE21). sendPushToClient is the one entry point every member notification goes through (coach messages, credits, waitlist places, the
// expiry warning, reminders, birthdays...), so each one reaches the member's browsers and phones alike.
//
// Mirrors lib/email.ts's graceful-degradation contract: missing VAPID keys (or no contact for the push services, R42) means "skip browser
// push, and say so" rather than throwing -- callers already have working in-app-notification delivery, so a push send shouldn't fail the
// caller outright just because push isn't configured yet. Phones need no keys here (Expo's service takes the token; EXPO_ACCESS_TOKEN only
// when the Expo project has "enhanced security" on), so they are sent to either way. A phone failure never stops the browser send, or the
// other way round, and nothing here ever throws into the caller's work (callers wrap it in pushQuietly, after their own work is done).
//
// The member's settings: a browser or phone only receives push while it is registered (turning push off, on the web or in the phone's
// Profile, removes it), and the reminders that follow the "Reminders" switch (client_profiles.notifications_enabled) are filtered by
// their callers before they get here, for both kinds alike.
//
// Failures are counted and reported (R41): sendPushTo* return what happened, callers log it with reportPushResult, and nothing here ever
// reports an endpoint, a phone token or a person.

export interface PushPayload {
  title: string;
  body: string;
  // What a PHONE shows instead of `body`, when the two should differ. No member notification carries words a coach typed (a message,
  // feedback, a cancellation's reason), on a browser or a phone: it says who or what, and the words stay in the app. Browser push is
  // end-to-end encrypted to the browser; Expo's service and Apple's and Google's behind it are not (as the privacy page says).
  phoneBody?: string;
  url?: string;
  // A phone replaces an earlier notification with the same tag instead of stacking them (public/sw.js must pass it to showNotification).
  tag?: string;
}

export interface PushSendResult {
  sent: number;
  failed: number;
  // true when nothing was attempted (no VAPID keys, or no contact for the push services)
  skipped: boolean;
  reason?: 'not-configured' | 'no-contact';
  // Failures by HTTP status ("410": 2, "network": 1), never an endpoint.
  reasons: Record<string, number>;
}

let warnedNoContact = false;

function ensureConfigured(): { ok: true } | { ok: false; reason: 'not-configured' | 'no-contact' } {
  const config = checkPushConfig({
    VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
    VAPID_SUBJECT: process.env.VAPID_SUBJECT,
    SUPPORT_EMAIL: process.env.SUPPORT_EMAIL,
  });
  if (!config.ok) {
    if (config.reason === 'no-contact' && !warnedNoContact) {
      warnedNoContact = true;
      Sentry.captureMessage('Push is switched off: set VAPID_SUBJECT or SUPPORT_EMAIL (push services need a contact for the sender)', { level: 'warning', tags: { area: 'push' } });
    }
    return config;
  }
  webpush.setVapidDetails(config.subject, process.env.VAPID_PUBLIC_KEY as string, process.env.VAPID_PRIVATE_KEY as string);
  return { ok: true };
}

// Sends to every browser subscription this person has registered. Uses the admin client, not the RLS-scoped server client --
// this runs from trusted server contexts (cron routes, the /api/push/send webhook route, after a message is stored) with no end-user
// session to scope RLS against. push_subscriptions.client_id holds the person's profile id, whether they are a member or a coach.
async function sendWebPush(profileId: string, payload: PushPayload): Promise<PushSendResult> {
  const config = ensureConfigured();
  if (!config.ok) return { sent: 0, failed: 0, skipped: true, reason: config.reason, reasons: {} };

  const admin = createAdminClient();
  const { data: subscriptions, error } = await admin
    .from('push_subscriptions')
    .select('endpoint, p256dh, auth')
    .eq('client_id', profileId);
  if (error) throw error;
  if (!subscriptions || subscriptions.length === 0) {
    return { sent: 0, failed: 0, skipped: false, reasons: {} };
  }

  const body = JSON.stringify({ title: payload.title, body: payload.body, url: payload.url ?? '/', ...(payload.tag ? { tag: payload.tag } : {}) });
  let sent = 0;
  let failed = 0;
  const reasons: Record<string, number> = {};

  await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body);
        sent += 1;
      } catch (err: unknown) {
        failed += 1;
        const key = pushFailureKey(err);
        reasons[key] = (reasons[key] ?? 0) + 1;
        // 404/410 means the browser's push service has confirmed this subscription is dead
        // (permission revoked, site data cleared, etc.) -- prune it so future sends don't
        // keep paying for a doomed request.
        if (key === '404' || key === '410') {
          await admin.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
        }
      }
    })
  );

  return { sent, failed, skipped: false, reasons };
}

// "The database does not have this function": migration 0180 is not applied yet. Phones are then simply not sent to.
const isMissingFunction = (error: { code?: string; message?: string }) =>
  error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message ?? '');

// The member's phones (SE21): the Expo tokens member_push_tokens (migration 0180) gives, which are only phones registered under a sign-in
// session that still exists. A sign-out on the phone that reaches the server removes its registration, and signing out everywhere (as the
// web's sign-out does) ends its session, so either leaves it out. A phone signed out while OFFLINE keeps both until it is next opened
// online, when the app finishes the removal (app/api/phone/forget-push); until then it is still sent to. register_push_device keeps at
// most 5. Sent through Expo's push service (lib/expoPush.ts). A token Expo reports as DeviceNotRegistered (the app was removed, or its
// notifications turned off in the phone's settings) is deleted, so it is not tried again. Never throws: a failed read or send is counted
// as a failure.
async function sendPhonePush(clientId: string, payload: PushPayload): Promise<PushSendResult> {
  const none: PushSendResult = { sent: 0, failed: 0, skipped: false, reasons: {} };
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc('member_push_tokens', { p_member: clientId });
    if (error) return isMissingFunction(error) ? none : { ...none, failed: 1, reasons: { 'phone-lookup': 1 } };
    const tokens = ((Array.isArray(data) ? data : []) as unknown[]).filter((t): t is string => typeof t === 'string' && t.length > 0);
    if (tokens.length === 0) return none;

    const phonePayload = { title: payload.title, body: payload.phoneBody ?? payload.body, url: payload.url };
    const result = await sendExpoPush(tokens, phonePayload, { fetch: (url, init) => fetch(url, init), accessToken: process.env.EXPO_ACCESS_TOKEN });
    if (result.deadTokens.length > 0) {
      // Only this member's rows: a token is unique, but the delete is kept to the member it was read for.
      await admin.from('push_devices').delete().eq('client_id', clientId).in('expo_token', result.deadTokens);
    }
    return { sent: result.sent, failed: result.failed, skipped: false, reasons: result.reasons };
  } catch {
    return { ...none, failed: 1, reasons: { 'phone-error': 1 } };
  }
}

// One result for a member's browsers and phones: the counts added up. "Skipped" (nothing attempted, and why) only when browser push is
// off and no phone was tried either, so a caller that reports "push is off" still does so for a member with no phone.
export function combinePushResults(web: PushSendResult, phone: PushSendResult): PushSendResult {
  const reasons: Record<string, number> = { ...web.reasons };
  for (const [k, v] of Object.entries(phone.reasons)) reasons[k] = (reasons[k] ?? 0) + v;
  const phoneTried = phone.sent + phone.failed > 0;
  const skipped = web.skipped && !phoneTried;
  return { sent: web.sent + phone.sent, failed: web.failed + phone.failed, skipped, ...(skipped && web.reason ? { reason: web.reason } : {}), reasons };
}

// A member's browsers and phones, at the same time. The phone send never throws; a browser send that throws (its read failed) is passed
// on once the phone send has finished, as before, for pushQuietly to report.
export async function sendPushToClient(clientId: string, payload: PushPayload): Promise<PushSendResult> {
  const [web, phone] = await Promise.allSettled([sendWebPush(clientId, payload), sendPhonePush(clientId, payload)]);
  if (web.status === 'rejected') throw web.reason;
  const phoneResult: PushSendResult = phone.status === 'fulfilled' ? phone.value : { sent: 0, failed: 1, skipped: false, reasons: { 'phone-error': 1 } };
  return combinePushResults(web.value, phoneResult);
}

// A coach's own devices (R40): they opt in on their Settings page, which writes push_subscriptions for the coach's own profile id. Browsers
// only: the phone app is for members (register_push_device refuses anyone else).
export function sendPushToCoach(coachId: string, payload: PushPayload): Promise<PushSendResult> {
  return sendWebPush(coachId, payload);
}

// What every caller does with a result (R41): failures go to Sentry with counts and HTTP statuses (no endpoints, no people), so a push that
// keeps failing is visible instead of silently thrown away. A dead subscription (404/410) or phone (DeviceNotRegistered) is normal
// housekeeping, not a problem.
export function reportPushResult(label: string, result: PushSendResult): void {
  const dead = (result.reasons['404'] ?? 0) + (result.reasons['410'] ?? 0) + (result.reasons.DeviceNotRegistered ?? 0);
  if (result.failed - dead <= 0) return;
  Sentry.captureMessage(`Push failed: ${label}`, { level: 'warning', tags: { area: 'push' }, extra: { sent: result.sent, failed: result.failed, reasons: result.reasons } });
}

// For a caller that does not care about the details: send, report, never throw.
export async function pushQuietly(label: string, send: () => Promise<PushSendResult>): Promise<PushSendResult | null> {
  try {
    const result = await send();
    reportPushResult(label, result);
    return result;
  } catch (err) {
    Sentry.captureException(err instanceof Error ? err : new Error(String(err)), { tags: { area: 'push' }, extra: { label } });
    return null;
  }
}
