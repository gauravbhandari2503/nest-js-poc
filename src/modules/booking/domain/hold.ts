import { randomBytes } from 'node:crypto';

/** A booking holds at most this many seats. */
export const MAX_SEATS_PER_BOOKING = 10;

/** When a hold made at `now` runs out. */
export const holdExpiry = (now: Date, holdMinutes: number): Date =>
  new Date(now.getTime() + holdMinutes * 60_000);

/** A hold is live until its deadline; at the deadline it is already over. */
export const isHoldLive = (heldUntil: Date, now: Date): boolean =>
  heldUntil.getTime() > now.getTime();

// No 0/O/1/I: the reference is read aloud and typed from a ticket.
const REFERENCE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** `BMT-` plus 8 characters, e.g. `BMT-K7Q2XM4D`. Unique by a database constraint, not by luck. */
export function newBookingReference(): string {
  const bytes = randomBytes(8);
  let code = '';
  for (const byte of bytes) {
    code += REFERENCE_ALPHABET[byte % REFERENCE_ALPHABET.length];
  }
  return `BMT-${code}`;
}

/** A booking as the customer should see it: a pending one past its deadline has expired. */
export function effectiveStatus<S extends string>(
  status: S,
  heldUntil: Date,
  now: Date,
): S | 'EXPIRED' {
  return status === 'PENDING' && !isHoldLive(heldUntil, now)
    ? 'EXPIRED'
    : status;
}
