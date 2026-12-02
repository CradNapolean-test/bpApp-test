import { describe, expect, it } from 'vitest';
import { scrubSecretHeaders } from './sentryScrub';

describe('scrubSecretHeaders (SE21: no token reaches Sentry)', () => {
  it('takes the bearer token, cookies and keys off an event, whatever their case, and keeps the rest', () => {
    const event = {
      message: 'boom',
      request: {
        url: 'https://app.example.com/api/phone/delete-account',
        headers: { Authorization: 'Bearer member-token', cookie: 'sb=1', 'Proxy-Authorization': 'x', apikey: 'k', 'content-type': 'application/json' },
        cookies: { sb: '1' },
      },
    };
    const scrubbed = scrubSecretHeaders(event);
    expect(scrubbed.request.headers).toEqual({ 'content-type': 'application/json' });
    expect('cookies' in scrubbed.request).toBe(false);
    expect(JSON.stringify(scrubbed)).not.toContain('member-token');
    expect(scrubbed.message).toBe('boom');
  });

  it('takes the request body off an event from a phone route (a push token and session id), and keeps other bodies', () => {
    const phone = { request: { url: 'https://app.example.com/api/phone/forget-push', data: '{"token":"ExponentPushToken[x]","sessionId":"s"}' } };
    expect('data' in scrubSecretHeaders(phone).request).toBe(false);
    const other = { request: { url: 'https://app.example.com/api/join', data: '{"email":"x"}' } };
    expect(scrubSecretHeaders(other).request.data).toBe('{"email":"x"}');
  });

  it('leaves an event without a request alone', () => {
    const event: { message: string; request?: undefined } = { message: 'x' };
    expect(scrubSecretHeaders(event)).toEqual({ message: 'x' });
  });
});
