/** India has no daylight saving, so a fixed offset is exact. */
export const IST_OFFSET_MINUTES = 330;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** `YYYY-MM-DD` of the given instant as a calendar date in India. */
export const istDateOf = (instant: Date): string =>
  new Date(instant.getTime() + IST_OFFSET_MINUTES * MINUTE_MS)
    .toISOString()
    .slice(0, 10);

/**
 * The 24 hours of a calendar day in India, as UTC instants: `from` is 00:00 IST (18:30 UTC
 * the evening before), `to` is the next midnight. Null when the text is not a real date
 * (`2026-02-31` is rejected, not rolled over to March).
 */
export function istDayWindow(date: string): { from: Date; to: Date } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const midnightUtc = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(midnightUtc.getTime())) return null;
  if (midnightUtc.toISOString().slice(0, 10) !== date) return null;
  const from = new Date(midnightUtc.getTime() - IST_OFFSET_MINUTES * MINUTE_MS);
  return { from, to: new Date(from.getTime() + DAY_MS) };
}
