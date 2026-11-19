import { IST_OFFSET_MINUTES } from './india-time.js';
import type { FieldProblem } from './show-timing.js';

const MINUTE_MS = 60_000;

/**
 * The first instant a movie may be shown. A release date is a plain calendar date (stored
 * as UTC midnight), and the platform sells in India, so the day starts at 00:00 IST,
 * which is 18:30 UTC the evening before.
 */
export const releaseOpensAt = (releaseDate: Date): Date =>
  new Date(releaseDate.getTime() - IST_OFFSET_MINUTES * MINUTE_MS);

/** A show cannot start before the movie's release date. */
export function releaseProblems(
  startsAt: Date,
  releaseDate: Date,
): FieldProblem[] {
  if (startsAt >= releaseOpensAt(releaseDate)) return [];
  return [
    {
      field: 'startsAt',
      message: `must be on or after the movie's release date (${releaseDate.toISOString().slice(0, 10)})`,
    },
  ];
}
