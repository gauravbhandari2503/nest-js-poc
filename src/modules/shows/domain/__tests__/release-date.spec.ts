import { releaseOpensAt, releaseProblems } from '../release-date.js';

const release = new Date('2026-12-25T00:00:00.000Z'); // a @db.Date value

describe('releaseOpensAt', () => {
  it('opens at midnight India time, which is 18:30 UTC the evening before', () => {
    expect(releaseOpensAt(release).toISOString()).toBe(
      '2026-12-24T18:30:00.000Z',
    );
  });
});

describe('releaseProblems', () => {
  it('allows a show from the first moment of the release day in India', () => {
    expect(
      releaseProblems(new Date('2026-12-24T18:30:00.000Z'), release),
    ).toEqual([]);
  });

  it('refuses a show one minute before the release day starts', () => {
    const problems = releaseProblems(
      new Date('2026-12-24T18:29:00.000Z'),
      release,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ field: 'startsAt' });
    expect(problems[0]?.message).toContain('2026-12-25');
  });

  it('allows any later day', () => {
    expect(
      releaseProblems(new Date('2027-03-01T10:00:00.000Z'), release),
    ).toEqual([]);
  });
});
