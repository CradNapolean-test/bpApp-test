// Push notifications to the phone app through Expo's push service (SE21). Server-only. The phone registers its Expo push token in
// push_devices (migration 0113, apps/mobile/src/lib/pushDevice.ts); lib/push.ts reads a member's tokens with the service-role client and
// sends here, alongside browser push.
//
// The pure rules (the token shape, one message per phone, batches, reading Expo's answer) are the twin of
// packages/shared/src/utils/expoPush.ts, which the phone uses: keep the two the same (expoPush.test.ts runs the same cases as the shared
// one). Plain fetch, no Expo SDK: Expo takes at most 100 messages a request and 600 a second per project; the batches here go one after
// another, and each send names at most a member's few phones (register_push_device keeps 5 at most).
//
// Nothing here reports or returns a token: failures are counted by kind ("expo-429", "DeviceNotRegistered"), and the caller removes the
// dead tokens it is handed back.

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
// Expo accepts at most 100 messages per request.
export const EXPO_BATCH_SIZE = 100;
// A lock-screen notification shows a few lines; the full text is in the app.
export const PUSH_TITLE_MAX = 80;
export const PUSH_BODY_MAX = 200;
// A slow push service must not hold up the caller for long (every caller runs it after its own work, but a job sends many).
export const EXPO_TIMEOUT_MS = 10_000;
// A job that tells many members at once (reminders, a cancelled class, birthdays) sends one request per member, all at the same time. At
// most this many go to Expo at once from this server (the same as Expo's own SDK), which keeps a big gym well under Expo's 600 a second.
export const EXPO_MAX_IN_FLIGHT = 6;
// "Too many requests" or "unavailable" is tried again, after a pause, this many times.
export const EXPO_RETRIES = 2;
const RETRY_STATUSES = new Set([429, 503]);

// Same shape the database insists on (migration 0113): ExponentPushToken[...] with a plain id inside.
export function isExpoPushToken(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200 && /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$/.test(value);
}

export type PushPayload = { title: string; body: string; url?: string };

export type ExpoMessage = {
  to: string;
  title: string;
  body: string;
  data: { url: string };
  sound: 'default';
  priority: 'high';
  channelId: 'default';
};

const clip = (text: string, max: number) => {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max - 3)}...` : t;
};

// One message per phone. The same `url` the web's browser push carries rides along as data, and the phone maps it to a screen
// (routeForPushUrl in packages/shared). Anything that is not a plausible Expo token is left out rather than sent.
export function buildExpoMessages(tokens: string[], payload: PushPayload): ExpoMessage[] {
  return [...new Set(tokens)].filter(isExpoPushToken).map((to) => ({
    to,
    title: clip(payload.title, PUSH_TITLE_MAX),
    body: clip(payload.body, PUSH_BODY_MAX),
    data: { url: payload.url ?? '/dashboard' },
    sound: 'default',
    priority: 'high',
    channelId: 'default',
  }));
}

export function inBatches<T>(items: T[], size: number = EXPO_BATCH_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export type TicketSummary = { sent: number; failed: number; deadTokens: string[] };

// Expo answers a batch with one "ticket" per message, in the same order. An error ticket "DeviceNotRegistered" means the app
// was uninstalled or its permission removed: that token is dead and should be forgotten. Anything unexpected (the request
// failed, the answer is not a list of the right length) counts every message as failed and forgets nothing.
export function summariseTickets(tokens: string[], tickets: unknown): TicketSummary {
  if (!Array.isArray(tickets) || tickets.length !== tokens.length) return { sent: 0, failed: tokens.length, deadTokens: [] };
  let sent = 0;
  let failed = 0;
  const deadTokens: string[] = [];
  tickets.forEach((t: { status?: unknown; details?: { error?: unknown } } | null, i) => {
    if (t && t.status === 'ok') sent += 1;
    else {
      failed += 1;
      if (t && t.status === 'error' && t.details?.error === 'DeviceNotRegistered') deadTokens.push(tokens[i]);
    }
  });
  return { sent, failed, deadTokens };
}

// ---------- sending (web only) ----------

export interface ExpoSendResult {
  sent: number;
  failed: number;
  // Tokens Expo says can no longer receive anything (DeviceNotRegistered): the caller removes them from push_devices.
  deadTokens: string[];
  // Failures by kind, never by token: "DeviceNotRegistered", "MessageRateExceeded", "expo-429" (the request's HTTP status), "network".
  reasons: Record<string, number>;
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

// The cap on requests in flight, shared by every send from this server process.
let inFlight = 0;
const waiting: (() => void)[] = [];
async function acquire(): Promise<void> {
  if (inFlight < EXPO_MAX_IN_FLIGHT) {
    inFlight += 1;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
}
function release() {
  const next = waiting.shift();
  if (next) next(); // the slot passes straight to the next request
  else inFlight -= 1;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const add = (reasons: Record<string, number>, key: string, n = 1) => {
  reasons[key] = (reasons[key] ?? 0) + n;
};

// The kind of each failed ticket, for the counts (the ticket's own message names the token, so it is never kept).
function ticketReasons(tickets: unknown, count: number, reasons: Record<string, number>) {
  if (!Array.isArray(tickets) || tickets.length !== count) {
    add(reasons, 'expo-bad-answer', count);
    return;
  }
  for (const t of tickets as ({ status?: unknown; details?: { error?: unknown } } | null)[]) {
    if (t && t.status === 'ok') continue;
    const kind = t?.details?.error;
    add(reasons, typeof kind === 'string' && /^[A-Za-z]{1,40}$/.test(kind) ? kind : 'expo-error');
  }
}

// Sends one notification to each token, at most 100 to a request, one request after another, at most EXPO_MAX_IN_FLIGHT requests at
// once across the server, and a request Expo answers with 429 or 503 tried again after a pause (1 s, then 2 s). Never throws.
// `accessToken` is the optional Expo access token (EXPO_ACCESS_TOKEN), needed only when "enhanced security for push notifications" is
// switched on for the Expo project.
export async function sendExpoPush(
  tokens: string[],
  payload: PushPayload,
  deps: { fetch: FetchLike; accessToken?: string | null; timeoutMs?: number; sleep?: (ms: number) => Promise<void> }
): Promise<ExpoSendResult> {
  const messages = buildExpoMessages(tokens, payload);
  const result: ExpoSendResult = { sent: 0, failed: 0, deadTokens: [], reasons: {} };
  const headers: Record<string, string> = { Accept: 'application/json', 'Accept-Encoding': 'gzip, deflate', 'Content-Type': 'application/json' };
  const accessToken = deps.accessToken?.trim();
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  const sleep = deps.sleep ?? pause;
  // One request, inside the cap, with its own time limit.
  const post = async (body: string) => {
    await acquire();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? EXPO_TIMEOUT_MS);
    try {
      return await deps.fetch(EXPO_PUSH_URL, { method: 'POST', headers, body, signal: controller.signal });
    } finally {
      clearTimeout(timer);
      release();
    }
  };

  for (const batch of inBatches(messages)) {
    const batchTokens = batch.map((m) => m.to);
    const body = JSON.stringify(batch);
    try {
      let res = await post(body);
      for (let attempt = 1; attempt <= EXPO_RETRIES && RETRY_STATUSES.has(res.status); attempt += 1) {
        await sleep(1000 * attempt);
        res = await post(body);
      }
      if (!res.ok) {
        result.failed += batch.length;
        add(result.reasons, `expo-${res.status}`, batch.length);
        continue;
      }
      const answer = (await res.json().catch(() => null)) as { data?: unknown; errors?: unknown } | null;
      const summary = summariseTickets(batchTokens, answer?.data);
      result.sent += summary.sent;
      result.failed += summary.failed;
      result.deadTokens.push(...summary.deadTokens);
      if (summary.failed > 0) ticketReasons(answer?.data, batch.length, result.reasons);
    } catch {
      result.failed += batch.length;
      add(result.reasons, 'network', batch.length);
    }
  }
  return result;
}
