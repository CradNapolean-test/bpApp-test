import { NextResponse } from 'next/server';
import * as Sentry from '@sentry/nextjs';
import { createAdminClient } from '@/lib/supabase/admin';
import { isExpoPushToken } from '@/lib/expoPush';
import { adminRateStore, clientIpKey, HOUR, takeToken } from '@/lib/rateLimit';

// A phone that was signed out while offline (SE21) finishes removing its push registration here, the next time it is opened online
// (apps/mobile/src/lib/pushDevice.ts, packages/shared/src/utils/pushForget.ts). Until then the server would keep sending that member's
// notifications to it: the sign-out never reached the server, so the session it registered under still exists.
//
// It is called with no sign-in (the member has signed out on that phone, and someone else may be signed in now), so it asks for two
// things only that phone knows: its Expo push token AND the sign-in session it registered under (push_devices.session_id, migration
// 0180). Only a registration matching both is removed, so a guessed token removes nothing, and a later registration of the same phone (a
// new sign-in, a new session) is never removed by an old note. The answer is the same whether or not anything was removed, and nothing
// is logged. Listed in lib/publicPaths.ts.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A real note is about 120 characters.
const MAX_BODY = 1024;
// A phone sends one when it starts or comes back to the front, and only while it holds a note: this is far above that.
const PER_ADDRESS_PER_HOUR = 30;

function json(body: { ok: boolean }, status: number) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return json({ ok: false }, 413);
  // Per address, with the same counter as sign-up (lib/rateLimit.ts). A broken counter lets it through: a note must be able to finish.
  const limit = await takeToken(adminRateStore(), `forget-push:ip:${clientIpKey(request)}`, PER_ADDRESS_PER_HOUR, HOUR, { onError: 'allow' });
  if (!limit.allowed) return NextResponse.json({ ok: false }, { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(limit.retryAfterSeconds) } });

  let body: unknown = null;
  try {
    const text = await request.text();
    body = text.length > MAX_BODY ? null : JSON.parse(text);
  } catch {
    body = null;
  }
  const { token, sessionId } = (body && typeof body === 'object' ? body : {}) as { token?: unknown; sessionId?: unknown };
  if (!isExpoPushToken(token) || typeof sessionId !== 'string' || !UUID.test(sessionId)) return json({ ok: false }, 400);

  try {
    const { error } = await createAdminClient().from('push_devices').delete().eq('expo_token', token).eq('session_id', sessionId);
    // The phone keeps its note and tries again next time.
    if (error) return json({ ok: false }, 503);
    return json({ ok: true }, 200);
  } catch {
    Sentry.captureMessage('phone forget-push failed', { level: 'warning', tags: { area: 'push' } });
    return json({ ok: false }, 503);
  }
}
