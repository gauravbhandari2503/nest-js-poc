import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';

/** India is a fixed UTC+05:30 (no daylight saving), so a day's start is 18:30 UTC the evening before. */
const IST_OFFSET_MINUTES = 330;
const DAY_MS = 86_400_000;
/** A report covers at most this many days. */
export const MAX_REPORT_DAYS = 366;
/** Without `from`/`to`, a report covers this many days ending today. */
export const DEFAULT_REPORT_DAYS = 30;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export interface ReportPeriod {
  /** First India day, `YYYY-MM-DD`. */
  from: string;
  /** Last India day (inclusive), `YYYY-MM-DD`. */
  to: string;
  /** The moment `from` starts. */
  start: Date;
  /** The moment the day after `to` starts: the period is `[start, end)`. */
  end: Date;
}

const problem = (field: string, message: string) =>
  new DomainError(ErrorCode.ValidationFailed, 'Request validation failed', {
    errors: [{ field, message }],
  });

/** The India day `YYYY-MM-DD` that a moment falls on. */
export const istDay = (at: Date): string =>
  new Date(at.getTime() + IST_OFFSET_MINUTES * 60_000)
    .toISOString()
    .slice(0, 10);

/** Midnight India time at the start of a real `YYYY-MM-DD` day, or null. */
function dayStart(value: string): Date | null {
  if (!DATE_ONLY.test(value)) return null;
  const utcMidnight = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(utcMidnight.getTime()) ||
    utcMidnight.toISOString().slice(0, 10) !== value
  ) {
    return null;
  }
  return new Date(utcMidnight.getTime() - IST_OFFSET_MINUTES * 60_000);
}

/**
 * The period a report covers, in India days: both ends included. Both missing means the
 * last 30 days ending today; one missing is filled in from the other (30 days back from
 * `to`, or up to today from `from`). Rejects dates that do not exist, a `to` before `from`,
 * and more than 366 days.
 */
export function resolvePeriod(
  fromInput: string | undefined,
  toInput: string | undefined,
  now: Date,
): ReportPeriod {
  const today = istDay(now);
  const shift = (day: string, days: number) =>
    new Date(new Date(`${day}T00:00:00.000Z`).getTime() + days * DAY_MS)
      .toISOString()
      .slice(0, 10);

  const to = toInput ?? (fromInput ? today : today);
  if (!dayStart(to)) throw problem('to', 'must be a real date like 2026-11-30');
  const from = fromInput ?? shift(to, -(DEFAULT_REPORT_DAYS - 1));
  const start = dayStart(from);
  if (!start) throw problem('from', 'must be a real date like 2026-11-01');
  if (from > to) throw problem('to', 'must not be before from');

  const days =
    (new Date(`${to}T00:00:00.000Z`).getTime() -
      new Date(`${from}T00:00:00.000Z`).getTime()) /
      DAY_MS +
    1;
  if (days > MAX_REPORT_DAYS) {
    throw problem('from', `a report can cover at most ${MAX_REPORT_DAYS} days`);
  }
  return { from, to, start, end: new Date(dayStart(shift(to, 1))!) };
}
