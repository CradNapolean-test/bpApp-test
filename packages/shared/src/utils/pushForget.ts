// A phone signed out while offline (SE21). Signing out removes this phone's push registration (push_devices) so the member's
// notifications stop coming to it. Offline, that removal cannot reach the server, and the sign-in session it was registered under is
// not ended on the server either, so the server would keep sending to this phone. The phone keeps a note of the removal and finishes it
// the next time it is opened online: it asks the web app's server (app/api/phone/forget-push) to remove the registration for this
// phone's push token AND the session it was registered under. Both are needed, so nobody can remove someone else's phone by guessing,
// and a later registration of the same phone (a new sign-in, a new session) is never removed by an old note.
//
// Pure (the fetch is passed in), so it can be tested without a phone.

import { webApiUrl } from './accountDeletion';

export const FORGET_PUSH_PATH = '/api/phone/forget-push';
export const FORGET_TIMEOUT_MS = 15_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXPO_TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$/;

export const isSessionId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

// base64url -> text, without atob (not on every JavaScript engine the app runs on).
function base64UrlDecode(input: string): string | null {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of input.replace(/=+$/, '')) {
    const i = alphabet.indexOf(ch === '+' ? '-' : ch === '/' ? '_' : ch);
    if (i < 0) return null;
    value = (value << 6) | i;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  try {
    return decodeURIComponent(bytes.map((b) => `%${b.toString(16).padStart(2, '0')}`).join(''));
  } catch {
    return null;
  }
}

// The sign-in session an access token belongs to (its session_id claim), or null. Read only to label this phone's registration; the
// server never trusts it (it is only half of what the removal needs, and the database checks the other half).
export function sessionIdFromAccessToken(token: string | null | undefined): string | null {
  const parts = (token ?? '').split('.');
  if (parts.length !== 3) return null;
  const json = base64UrlDecode(parts[1]);
  if (!json) return null;
  try {
    const claims = JSON.parse(json) as { session_id?: unknown };
    return isSessionId(claims.session_id) ? claims.session_id : null;
  } catch {
    return null;
  }
}

export type PendingForget = { token: string; sessionId: string };

export function serializePendingForget(p: PendingForget): string {
  return JSON.stringify({ token: p.token, sessionId: p.sessionId });
}

// The note kept on the phone, read back. Anything not shaped right is null (and is then dropped).
export function parsePendingForget(raw: string | null | undefined): PendingForget | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { token?: unknown; sessionId?: unknown };
    if (typeof v.token !== 'string' || !EXPO_TOKEN.test(v.token) || !isSessionId(v.sessionId)) return null;
    return { token: v.token, sessionId: v.sessionId };
  } catch {
    return null;
  }
}

type FetchLike = (
  input: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal; redirect?: 'manual' | 'follow' | 'error' }
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

// Asks the server to remove the registration. True when the server has done it (or there was nothing left to remove): the note can go.
// False when it could not be asked (no address, offline, the server busy) or the answer is not the route's own "done" (for example a
// sign-in page from a server without this route): the note stays for next time. Never throws.
export async function requestPushForget(input: { fetch: FetchLike; webUrl: string | null | undefined; pending: PendingForget; timeoutMs?: number }): Promise<boolean> {
  const url = webApiUrl(input.webUrl, FORGET_PUSH_PATH);
  if (!url) return false;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), input.timeoutMs ?? FORGET_TIMEOUT_MS) : null;
  try {
    const res = await input.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: serializePendingForget(input.pending),
      signal: controller?.signal,
      redirect: 'manual',
    });
    // 400: the note itself is not valid, so trying again cannot help either.
    if (res.status === 400) return true;
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as { ok?: unknown } | null;
    return !!body && body.ok === true;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
