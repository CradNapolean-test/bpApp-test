import { NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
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

function json(body: { ok: boolean; error?: string }, status: number) {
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
    if (!token) return json({ ok: false, error: 'Please sign in again' }, 401);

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
    if (error || !data.user) return json({ ok: false, error: 'Please sign in again' }, 401);

    const result = await deleteSignedInMember(supabase, data.user, confirmation);
    if (result.ok) return json({ ok: true }, 200);
    return json(result, result.error === ONLY_MEMBERS_MESSAGE ? 403 : result.error === DELETE_CONFIRM_MESSAGE ? 400 : 500);
  } catch (err) {
    // Reported without the request (its headers hold the token).
    Sentry.captureException(err instanceof Error ? new Error(err.message) : new Error('phone delete-account failed'), { tags: { area: 'account-delete' } });
    return json({ ok: false, error: 'Could not delete your account. Please contact the gym.' }, 500);
  }
}
