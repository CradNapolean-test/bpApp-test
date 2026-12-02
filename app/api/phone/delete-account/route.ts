import { NextResponse } from 'next/server';
import { createClient as createSupabaseClient, isAuthApiError, isAuthSessionMissingError } from '@supabase/supabase-js';
import * as Sentry from '@sentry/nextjs';
import { deleteSignedInMember, DELETE_CONFIRM_MESSAGE, isDeleteConfirmed, ONLY_MEMBERS_MESSAGE } from '@/lib/deleteSignedInMember';

// The phone app's "Delete my account" (SE21). The phone cannot delete a login: that needs the service-role key, which stays on this
// server. So the phone posts here with the member's own access token (Authorization: Bearer ...) and { confirmation: "DELETE" }, and this
// does exactly what the web's Delete my account does (lib/deleteSignedInMember.ts): the same confirm, the same member-only check, the same
// coach email, the same files and rows removed, and the login deleted. The phone then signs itself out.
//
// Who is deleted comes only from the token, checked with the auth server (getUser), never from the request body: a member can only ever
// delete themselves, and a token that is forged, expired or for an account already gone is refused. No browser cookie is read, so a page
// on another site cannot trigger it. Listed in lib/publicPaths.ts because the phone has no web session for the sign-in redirect to see.
// The token is never logged, and nothing about the member is sent back.

const MAX_TOKEN_LENGTH = 8192;

const SIGN_IN_AGAIN = 'Your sign-in has ended. Sign in again.';
const GONE = 'This account no longer exists.';
const TRY_AGAIN = "Couldn't reach the server. Try again.";

// What the auth server's answer about the token means. Only a token it really refuses (forged, expired, ended) is "sign in again", and
// an account it no longer has is "gone". Anything else (no connection, the auth server down or busy, an answer that cannot be read) is
// "try again": nothing about the member's sign-in is known, and nothing was deleted.
type TokenVerdict = 'ok' | 'sign-in-again' | 'gone' | 'try-again';
function verdict(error: unknown, hasUser: boolean): TokenVerdict {
  if (!error) return hasUser ? 'ok' : 'sign-in-again';
  // The session the token belongs to has ended (signed out everywhere, or revoked): auth-js reports the auth server's
  // "session_not_found" as this, not as an AuthApiError.
  if (isAuthSessionMissingError(error)) return 'sign-in-again';
  if (!isAuthApiError(error)) return 'try-again';
  if (error.code === 'user_not_found') return 'gone';
  return [400, 401, 403, 404].includes(error.status ?? 0) ? 'sign-in-again' : 'try-again';
}

function json(body: { ok: boolean; error?: string; gone?: boolean }, status: number) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

// Not exported: a route file may only export its HTTP methods.
function bearerToken(header: string | null): string | null {
  const m = /^Bearer\s+([A-Za-z0-9._~+/=-]+)$/.exec((header ?? '').trim());
  if (!m || m[1].length > MAX_TOKEN_LENGTH) return null;
  return m[1];
}

export async function POST(request: Request) {
  try {
    const token = bearerToken(request.headers.get('authorization'));
    if (!token) return json({ ok: false, error: SIGN_IN_AGAIN }, 401);

    let body: unknown = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const confirmation = body && typeof body === 'object' ? (body as { confirmation?: unknown }).confirmation : undefined;
    if (!isDeleteConfirmed(confirmation)) return json({ ok: false, error: DELETE_CONFIRM_MESSAGE }, 400);

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !anonKey) return json({ ok: false, error: 'Could not delete your account. Please contact the gym.' }, 500);

    // The member's own client: every read below runs under their row level security, as on the web.
    const supabase = createSupabaseClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data, error } = await supabase.auth.getUser(token);
    const answer = verdict(error, !!data?.user);
    if (answer === 'sign-in-again') return json({ ok: false, error: SIGN_IN_AGAIN }, 401);
    if (answer === 'gone') return json({ ok: false, error: GONE, gone: true }, 410);
    if (answer === 'try-again' || !data?.user) return json({ ok: false, error: TRY_AGAIN }, 503);

    const result = await deleteSignedInMember(supabase, data.user, confirmation);
    if (result.ok) return json({ ok: true }, 200);
    return json(result, result.error === ONLY_MEMBERS_MESSAGE ? 403 : result.error === DELETE_CONFIRM_MESSAGE ? 400 : 500);
  } catch (err) {
    // Reported without the request (its headers hold the token).
    Sentry.captureException(err instanceof Error ? new Error(err.message) : new Error('phone delete-account failed'), { tags: { area: 'account-delete' } });
    return json({ ok: false, error: 'Could not delete your account. Please contact the gym.' }, 500);
  }
}
