import { parseHostList } from './imageHosts';

// The security headers every page and route is sent with (M11), kept here so they can be tested and so next.config.ts stays short.
//
// Enforced: nosniff, a referrer policy, framing protection (X-Frame-Options and CSP frame-ancestors), a permissions policy, and the full
// Content-Security-Policy (SE16; CSP_ENFORCE in next.config.ts). Violations are still reported to /api/csp-report, which logs to Sentry.
// Setting CSP_ENFORCE back to false sends the same policy as report-only again.
//
// script-src keeps 'unsafe-inline' for now: Next writes small inline scripts (the theme script, flight data). Tightening that needs a nonce
// per request and is a later job.
//
// Every place outside the app the browser loads from or talks to (SE16 audit, Dec 2026):
//   Supabase (REST, Auth, Storage uploads, signed photo and voice-note links, Realtime websockets)  *.supabase.co, or the project's own host
//   Sentry error and performance reports                                                         *.ingest(.de|.us).sentry.io
//   Open Food Facts, the barcode lookup (lib/openFoodFacts.ts runs in the browser)                world.openfoodfacts.org
//   The barcode decoder: react-zxing fetches zxing_reader.wasm from jsDelivr and compiles it       fastly.jsdelivr.net, 'wasm-unsafe-eval'
//   Course and exercise videos (lib/utils/videoEmbed.ts makes only these)                          YouTube (nocookie), Vimeo player
//   Exercise pictures from the owner's list (NEXT_PUBLIC_IMAGE_HOSTS), subdomains included as lib/imageHosts.ts allows them
// Fonts are served by the app (next/font), the camera is a local stream (no address), and web push, Expo push, Resend and the AI photo
// estimate run on the server, so none of those needs a source here.

export interface HeaderPair {
  key: string;
  value: string;
}

export const CSP_REPORT_PATH = '/api/csp-report';

// The project's own address when it is not a *.supabase.co one (a custom domain, a self-hosted one, the local CLI), with its scheme and
// port: "http://127.0.0.1:54321" -> { web: "http://127.0.0.1:54321", socket: "ws://127.0.0.1:54321" }.
function ownSupabaseOrigin(url: string | null | undefined): { web: string; socket: string } | null {
  try {
    const u = url ? new URL(url) : null;
    if (!u || (u.protocol !== 'https:' && u.protocol !== 'http:') || u.hostname.toLowerCase().endsWith('.supabase.co')) return null;
    return { web: u.origin, socket: u.origin.replace(/^http/, 'ws') };
  } catch {
    return null;
  }
}

export function buildCsp(options: { imageHosts?: string | null; supabaseUrl?: string | null; dev?: boolean } = {}): string {
  // lib/imageHosts.ts shows a picture from a listed host or any of its subdomains, so the policy allows both.
  const extraImages = parseHostList(options.imageHosts).flatMap((h) => [`https://${h}`, `https://*.${h}`]);
  const own = ownSupabaseOrigin(options.supabaseUrl);
  const supabase = own ? [own.web] : [];
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    // 'unsafe-inline' for scripts: see the note at the top. 'wasm-unsafe-eval' lets the barcode decoder (WebAssembly) start; it does not
    // allow eval() of JavaScript. The dev server alone also needs 'unsafe-eval': React uses eval there for its error stacks (Next.js docs).
    'script-src': ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", ...(options.dev ? ["'unsafe-eval'"] : [])],
    // React writes style="" attributes (bar widths and the like), which need 'unsafe-inline' for styles.
    'style-src': ["'self'", "'unsafe-inline'"],
    'connect-src': [
      "'self'",
      'https://*.supabase.co',
      'wss://*.supabase.co',
      ...supabase,
      ...(own ? [own.socket] : []),
      'https://*.ingest.sentry.io',
      'https://*.ingest.de.sentry.io',
      'https://*.ingest.us.sentry.io',
      'https://world.openfoodfacts.org',
      'https://fastly.jsdelivr.net',
    ],
    'img-src': ["'self'", 'data:', 'blob:', 'https://*.supabase.co', ...supabase, ...extraImages],
    'frame-src': ['https://www.youtube-nocookie.com', 'https://www.youtube.com', 'https://player.vimeo.com'],
    'media-src': ["'self'", 'blob:', 'https://*.supabase.co', ...supabase],
    'font-src': ["'self'"],
    'worker-src': ["'self'"],
    'manifest-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  };
  const policy = Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(' ')}`)
    .join('; ');
  return `${policy}; report-uri ${CSP_REPORT_PATH}`;
}

export function securityHeaders(
  options: { imageHosts?: string | null; supabaseUrl?: string | null; enforceCsp?: boolean; dev?: boolean } = {}
): HeaderPair[] {
  const csp = buildCsp({ imageHosts: options.imageHosts, supabaseUrl: options.supabaseUrl, dev: options.dev });
  return [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'X-Frame-Options', value: 'DENY' },
    // Cameras and microphones are used by the app itself (photos, voice notes, barcode scanning); everything else is off.
    { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(), payment=()' },
    // frame-ancestors is not applied by a report-only policy, so framing protection is also sent as an enforced policy on its own.
    ...(options.enforceCsp
      ? [{ key: 'Content-Security-Policy', value: csp }]
      : [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'Content-Security-Policy-Report-Only', value: csp },
        ]),
  ];
}

// The small, harmless part of a browser's violation report (either report format), with addresses cut down to origin and path so a token in a
// query string never reaches the logs. Returns null for something that is not a report.
export function summariseCspReport(body: unknown): { directive: string; blocked: string; page: string } | null {
  const raw = (body as { 'csp-report'?: Record<string, unknown>; body?: Record<string, unknown> } | null) ?? null;
  const report = raw?.['csp-report'] ?? raw?.body ?? (Array.isArray(body) ? ((body[0] as { body?: Record<string, unknown> })?.body ?? null) : null);
  if (!report || typeof report !== 'object') return null;
  const r = report as Record<string, unknown>;
  const directive = String(r['effective-directive'] ?? r['effectiveDirective'] ?? r['violated-directive'] ?? r['violatedDirective'] ?? '');
  if (!directive) return null;
  const trim = (value: unknown) => {
    const text = String(value ?? '');
    try {
      const u = new URL(text);
      return `${u.origin}${u.pathname}`.slice(0, 200);
    } catch {
      return text.slice(0, 40); // "inline", "eval", "data", "blob"
    }
  };
  return { directive: directive.slice(0, 60), blocked: trim(r['blocked-uri'] ?? r['blockedURL'] ?? r['blockedUri']), page: trim(r['document-uri'] ?? r['documentURL'] ?? r['documentUri']) };
}
