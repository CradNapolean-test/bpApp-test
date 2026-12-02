import * as Sentry from '@sentry/nextjs';
import { scrubSecretHeaders } from './lib/sentryScrub';

// Same graceful-degradation contract as lib/email.ts / lib/ai/estimateFoodPhoto.ts: an unset
// SENTRY_DSN means Sentry.init no-ops (documented SDK behavior) rather than failing the build
// or throwing at runtime.
Sentry.init({
  dsn: process.env.SENTRY_DSN,
  tracesSampleRate: 0.1,
  // A route's request headers can hold a secret (the phone's access token, CRON_SECRET): they are taken off every event (lib/sentryScrub.ts).
  beforeSend: (event) => scrubSecretHeaders(event),
  beforeSendTransaction: (event) => scrubSecretHeaders(event),
});
