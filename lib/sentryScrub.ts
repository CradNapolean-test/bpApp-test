// Sentry attaches the incoming request's headers to an error from a server route. Some carry a secret: the phone's delete route gets the
// member's own access token (Authorization: Bearer ..., SE21), and the cron routes get CRON_SECRET the same way. This takes them, and any
// cookie, off an event before it leaves the server (sentry.server.config.ts, sentry.edge.config.ts). Pure, so it can be tested.

const SECRET_HEADERS = new Set(['authorization', 'cookie', 'set-cookie', 'proxy-authorization', 'x-supabase-auth', 'apikey']);

type WithRequest = { request?: { headers?: Record<string, unknown>; cookies?: unknown; data?: unknown; url?: string } | undefined };

export function scrubSecretHeaders<T extends WithRequest>(event: T): T {
  const request = event?.request;
  if (!request) return event;
  if (request.headers && typeof request.headers === 'object') {
    for (const name of Object.keys(request.headers)) {
      if (SECRET_HEADERS.has(name.toLowerCase())) delete request.headers[name];
    }
  }
  if ('cookies' in request) delete request.cookies;
  // The phone's routes take a push token and a session id (forget-push) or a confirm word in the body: never sent on.
  if (typeof request.url === 'string' && request.url.includes('/api/phone/') && 'data' in request) delete request.data;
  return event;
}
