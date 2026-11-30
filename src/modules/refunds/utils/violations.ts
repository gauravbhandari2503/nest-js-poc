/** True when an error, or anything it wraps, mentions the named index or constraint. */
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

/** The database allows one open (requested or approved) refund request per booking. */
export const isOpenRequestViolation = (error: unknown): boolean =>
  mentions(error, 'refund_requests_one_open_per_booking');
