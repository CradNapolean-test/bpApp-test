// Deleting a member's own account from the phone app (SE21). The phone cannot delete a login itself: that needs the server's
// service-role key, which never goes in the app. So the phone asks the web app's server, sending the member's own access token
// (the same one every Supabase request from the phone already carries). The server finds out who the member is from that token
// alone, so a member can only ever delete themselves, and does exactly what the web's "Delete my account" does
// (lib/deleteSignedInMember.ts on the web, app/api/phone/delete-account/route.ts).
//
// Kept pure (the fetch is passed in) so it can be tested without a phone or a network.

export const DELETE_ACCOUNT_PATH = '/api/phone/delete-account';
export const DELETE_CONFIRM_WORD = 'DELETE';
// A slow connection must not leave the member watching a spinner for ever: the request is given up after this long.
export const DELETE_TIMEOUT_MS = 30_000;

// The same confirm as the web: the member types DELETE (any case, spaces around it ignored).
export function isDeleteConfirmed(text: string): boolean {
  return text.trim().toUpperCase() === DELETE_CONFIRM_WORD;
}

// The address of one of the web app's routes, from the app's EXPO_PUBLIC_WEB_URL. Only https (or http on this computer, for
// development), and nothing after the host but an optional path prefix. Null when it is missing or not an address: the app then
// cannot reach the server for this, and says so (or falls back to what it did before).
export function webApiUrl(webUrl: string | null | undefined, path: string): string | null {
  const raw = (webUrl ?? '').trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}${path}`;
}

// The address of the web app's delete route.
export function deleteAccountUrl(webUrl: string | null | undefined): string | null {
  return webApiUrl(webUrl, DELETE_ACCOUNT_PATH);
}

// signInAgain: the server refused the sign-in itself (the app signs out). gone: the account no longer exists, most likely deleted by an
// earlier try whose answer was lost (the app signs out). Neither is set for a failure that says nothing about the account.
export type DeleteAccountResult = { ok: true } | { ok: false; error: string; signInAgain?: boolean; gone?: boolean };

const TRY_AGAIN = "Couldn't reach the server. Check your connection and try again.";

type FetchLike = (input: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

// Asks the server to delete the signed-in member's account. Never throws: every outcome comes back as a result with words to show.
export async function requestAccountDeletion(input: {
  fetch: FetchLike;
  webUrl: string | null | undefined;
  accessToken: string | null | undefined;
  confirmation: string;
  timeoutMs?: number;
}): Promise<DeleteAccountResult> {
  if (!isDeleteConfirmed(input.confirmation)) return { ok: false, error: `Type ${DELETE_CONFIRM_WORD} to confirm` };
  const url = deleteAccountUrl(input.webUrl);
  if (!url) return { ok: false, error: 'This version of the app cannot delete accounts. Delete it on the website, or ask your coach.' };
  // No token in hand (most likely it could not be refreshed offline): nothing is known about the sign-in, so this is not "sign in again".
  if (!input.accessToken) return { ok: false, error: TRY_AGAIN };

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), input.timeoutMs ?? DELETE_TIMEOUT_MS) : null;
  try {
    const res = await input.fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${input.accessToken}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ confirmation: input.confirmation }),
      signal: controller?.signal,
    });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    const said = body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string' ? (body as { error: string }).error : null;
    if (res.ok && body && typeof body === 'object' && (body as { ok?: unknown }).ok === true) return { ok: true };
    if (res.status === 401) return { ok: false, error: 'Your sign-in has ended. Sign in again, then delete your account.', signInAgain: true };
    if (res.status === 410) return { ok: false, error: 'This account no longer exists.', gone: true };
    if (res.status === 503 || res.status === 502 || res.status === 504 || res.status === 429) return { ok: false, error: TRY_AGAIN };
    return { ok: false, error: said ?? 'Could not delete your account. Please try again, or contact the gym.' };
  } catch {
    // Not "nothing was deleted": the answer may be what was lost. Trying again is safe either way (a deleted account is reported as gone).
    return { ok: false, error: TRY_AGAIN };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
