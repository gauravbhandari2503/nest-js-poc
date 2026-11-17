import { computeEndsAt, timingProblems } from '../show-timing.js';

describe('computeEndsAt', () => {
  it('adds the film, the interval and the cleaning buffer', () => {
    const start = new Date('2026-12-01T10:00:00.000Z');
    const end = computeEndsAt(start, 150, { intervalDurationMinutes: 15 }, 15);
    expect(end.toISOString()).toBe('2026-12-01T13:00:00.000Z');
  });

  it('works with no interval and no buffer', () => {
    const start = new Date('2026-12-01T10:00:00.000Z');
    expect(
      computeEndsAt(start, 90, { intervalDurationMinutes: 0 }, 0).toISOString(),
    ).toBe('2026-12-01T11:30:00.000Z');
  });
});

describe('timingProblems', () => {
  const ok = { intervalOffsetMinutes: 75, intervalDurationMinutes: 15 };

  it('accepts an interval inside the film', () => {
    expect(timingProblems(ok, 150)).toEqual([]);
  });

  it('rejects an interval that starts at 0 or after the film ends', () => {
    expect(
      timingProblems({ ...ok, intervalOffsetMinutes: 0 }, 150),
    ).toHaveLength(1);
    expect(
      timingProblems({ ...ok, intervalOffsetMinutes: 150 }, 150)[0]?.field,
    ).toBe('intervalOffsetMinutes');
  });

  it('rejects an interval longer than an hour or negative', () => {
    expect(
      timingProblems({ ...ok, intervalDurationMinutes: 61 }, 150)[0]?.field,
    ).toBe('intervalDurationMinutes');
    expect(
      timingProblems({ ...ok, intervalDurationMinutes: -1 }, 150),
    ).toHaveLength(1);
  });
});
