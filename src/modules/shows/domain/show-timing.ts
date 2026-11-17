export interface FieldProblem {
  field: string;
  message: string;
}

export const MAX_INTERVAL_MINUTES = 60;
const MINUTE_MS = 60_000;

export interface ShowTiming {
  intervalOffsetMinutes: number;
  intervalDurationMinutes: number;
}

/**
 * When the show frees the screen: start + movie + interval + cleaning buffer. The buffer
 * is part of `endsAt`, so the database's overlap rule also keeps screens clean between shows.
 */
export function computeEndsAt(
  startsAt: Date,
  movieDurationMinutes: number,
  timing: Pick<ShowTiming, 'intervalDurationMinutes'>,
  cleaningBufferMinutes: number,
): Date {
  const total =
    movieDurationMinutes +
    timing.intervalDurationMinutes +
    cleaningBufferMinutes;
  return new Date(startsAt.getTime() + total * MINUTE_MS);
}

/** The interval must begin inside the film and be at most an hour. */
export function timingProblems(
  timing: ShowTiming,
  movieDurationMinutes: number,
): FieldProblem[] {
  const problems: FieldProblem[] = [];
  if (
    timing.intervalOffsetMinutes < 1 ||
    timing.intervalOffsetMinutes >= movieDurationMinutes
  ) {
    problems.push({
      field: 'intervalOffsetMinutes',
      message: `must be from 1 to ${movieDurationMinutes - 1} (inside the ${movieDurationMinutes} minute film)`,
    });
  }
  if (
    timing.intervalDurationMinutes < 0 ||
    timing.intervalDurationMinutes > MAX_INTERVAL_MINUTES
  ) {
    problems.push({
      field: 'intervalDurationMinutes',
      message: `must be from 0 to ${MAX_INTERVAL_MINUTES}`,
    });
  }
  return problems;
}
