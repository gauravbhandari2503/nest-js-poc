import { DomainError } from '../../../../common/errors/domain-error.js';
import { istDay, MAX_REPORT_DAYS, resolvePeriod } from '../report-period.js';

describe('report period', () => {
  // 2026-11-30 12:00 UTC is 17:30 on the 30th in India.
  const now = new Date('2026-11-30T12:00:00.000Z');
  const fieldOf = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      return (
        error as DomainError & { extensions?: { errors?: { field: string }[] } }
      ).extensions?.errors?.[0]?.field;
    }
    return undefined;
  };

  it('works in India days: a day starts at 18:30 UTC the evening before', () => {
    const p = resolvePeriod('2026-11-10', '2026-11-12', now);
    expect(p.start.toISOString()).toBe('2026-11-09T18:30:00.000Z');
    expect(p.end.toISOString()).toBe('2026-11-12T18:30:00.000Z');
    expect(p.from).toBe('2026-11-10');
    expect(p.to).toBe('2026-11-12');
  });

  it('includes both ends: one day is a period of exactly 24 hours', () => {
    const p = resolvePeriod('2026-11-10', '2026-11-10', now);
    expect(p.end.getTime() - p.start.getTime()).toBe(86_400_000);
  });

  it('tells the India day of a moment, either side of midnight there', () => {
    expect(istDay(new Date('2026-11-29T18:29:59.999Z'))).toBe('2026-11-29');
    expect(istDay(new Date('2026-11-29T18:30:00.000Z'))).toBe('2026-11-30');
  });

  it('defaults to the last 30 days ending today, and fills in a missing end', () => {
    const d = resolvePeriod(undefined, undefined, now);
    expect(d.to).toBe('2026-11-30');
    expect(d.from).toBe('2026-11-01');
    expect(resolvePeriod('2026-11-20', undefined, now).to).toBe('2026-11-30');
    expect(resolvePeriod(undefined, '2026-11-15', now)).toMatchObject({
      from: '2026-10-17',
      to: '2026-11-15',
    });
  });

  it('crosses month and year ends and leap days', () => {
    expect(
      resolvePeriod('2027-12-30', '2028-01-02', now).end.toISOString(),
    ).toBe('2028-01-02T18:30:00.000Z');
    expect(resolvePeriod('2028-02-28', '2028-03-01', now).from).toBe(
      '2028-02-28',
    );
  });

  it('refuses dates that do not exist, a reversed range, and a range that is too long', () => {
    expect(fieldOf(() => resolvePeriod('2026-02-30', '2026-03-01', now))).toBe(
      'from',
    );
    expect(fieldOf(() => resolvePeriod('2026-11-01', '2026-13-01', now))).toBe(
      'to',
    );
    expect(fieldOf(() => resolvePeriod('yesterday', undefined, now))).toBe(
      'from',
    );
    expect(fieldOf(() => resolvePeriod('2026-11-10', '2026-11-09', now))).toBe(
      'to',
    );
    expect(fieldOf(() => resolvePeriod('2025-01-01', '2026-11-30', now))).toBe(
      'from',
    );
  });

  it('allows exactly the longest period, and not a day more', () => {
    expect(() => resolvePeriod('2026-01-01', '2026-12-31', now)).not.toThrow(); // 365 days
    expect(MAX_REPORT_DAYS).toBe(366);
    expect(() => resolvePeriod('2028-01-01', '2028-12-31', now)).not.toThrow(); // 366: leap year
    expect(() => resolvePeriod('2028-01-01', '2029-01-01', now)).toThrow();
  });
});
