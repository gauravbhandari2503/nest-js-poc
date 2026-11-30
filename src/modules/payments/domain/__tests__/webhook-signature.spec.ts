import {
  checkWebhookSignature,
  signWebhook,
  WEBHOOK_TOLERANCE_SECONDS,
} from '../webhook-signature.js';

describe('webhook signature', () => {
  const secret = 'a-test-secret-of-some-length';
  const body = '{"eventId":"e1","type":"payment.succeeded"}';
  const now = new Date('2030-01-01T00:00:00.000Z');
  const ts = Math.floor(now.getTime() / 1000);
  const check = (over: Partial<Parameters<typeof checkWebhookSignature>[0]>) =>
    checkWebhookSignature({
      secret,
      signature: signWebhook(secret, ts, body),
      timestamp: String(ts),
      rawBody: body,
      now,
      ...over,
    });

  it('accepts a correctly signed, fresh webhook', () => {
    expect(check({})).toBe('ok');
  });

  it('rejects a changed body, a wrong secret and a missing or malformed signature', () => {
    expect(check({ rawBody: body.replace('e1', 'e2') })).toBe('bad-signature');
    expect(check({ secret: 'another-secret-of-some-length' })).toBe(
      'bad-signature',
    );
    expect(check({ signature: undefined })).toBe('bad-signature');
    expect(check({ signature: 'zz' })).toBe('bad-signature');
    expect(check({ timestamp: 'abc' })).toBe('bad-signature');
  });

  it('rejects a replay outside the tolerance, in either direction', () => {
    const at = (offset: number) => {
      const t = ts + offset;
      return check({
        timestamp: String(t),
        signature: signWebhook(secret, t, body),
      });
    };
    expect(at(-WEBHOOK_TOLERANCE_SECONDS)).toBe('ok');
    expect(at(-WEBHOOK_TOLERANCE_SECONDS - 1)).toBe('stale');
    expect(at(WEBHOOK_TOLERANCE_SECONDS + 1)).toBe('stale');
  });

  it('binds the signature to the timestamp', () => {
    expect(check({ timestamp: String(ts + 1) })).toBe('bad-signature');
  });
});
