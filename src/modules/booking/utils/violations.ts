/** True when an error (or anything it wraps) mentions the given index or constraint. */
function mentions(error: unknown, name: string): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const e = current as { message?: unknown; cause?: unknown; meta?: unknown };
    if (typeof e.message === 'string' && e.message.includes(name)) return true;
    if (e.meta && JSON.stringify(e.meta).includes(name)) return true;
    current = e.cause;
  }
  return false;
}

/**
 * The database allows one PENDING booking per customer per show
 * (`bookings_one_pending_per_customer_show`). Two simultaneous checkouts both pass the
 * pre-check; this is how the loser is recognised.
 */
export const isOpenCheckoutViolation = (error: unknown): boolean =>
  mentions(error, 'bookings_one_pending_per_customer_show');
