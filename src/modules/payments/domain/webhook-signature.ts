import { createHmac, timingSafeEqual } from 'node:crypto';

/** A webhook older (or newer) than this is rejected, so a captured one cannot be replayed later. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

/** `HMAC-SHA256(secret, "<timestamp>.<raw body>")` as hex. The gateway sends it in a header. */
export function signWebhook(
  secret: string,
  timestamp: number,
  rawBody: string | Buffer,
): string {
  return createHmac('sha256', secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest('hex');
}

export type SignatureCheck = 'ok' | 'bad-signature' | 'stale';

/**
 * Checks the signature over the exact bytes received (never over re-serialised JSON) and
 * that the timestamp is recent. Comparison is constant-time.
 */
export function checkWebhookSignature(input: {
  secret: string;
  signature: string | undefined;
  timestamp: string | undefined;
  rawBody: string | Buffer;
  now?: Date;
}): SignatureCheck {
  const timestamp = Number(input.timestamp);
  if (!input.signature || !Number.isInteger(timestamp)) return 'bad-signature';

  const expected = Buffer.from(
    signWebhook(input.secret, timestamp, input.rawBody),
    'hex',
  );
  const given = Buffer.from(input.signature, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return 'bad-signature';
  }

  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  return Math.abs(nowSeconds - timestamp) > WEBHOOK_TOLERANCE_SECONDS
    ? 'stale'
    : 'ok';
}

/** Constant-time comparison of two hex strings (false if either is malformed or lengths differ). */
export function safeEqualHex(expectedHex: string, givenHex: string): boolean {
  if (!/^[0-9a-fA-F]+$/.test(givenHex)) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const given = Buffer.from(givenHex, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
