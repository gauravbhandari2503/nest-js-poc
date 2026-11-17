import { fromDateOnly, normalizeGenres, toDateOnly } from '../movie-fields.js';

describe('normalizeGenres', () => {
  it('trims, capitalises and drops blanks and repeats', () => {
    expect(
      normalizeGenres([' action', 'Action', 'sci-Fi', '  ', 'drama ']),
    ).toEqual(['Action', 'Sci-Fi', 'Drama']);
  });

  it('keeps the first spelling of a repeated genre', () => {
    expect(normalizeGenres(['Thriller', 'THRILLER'])).toEqual(['Thriller']);
  });
});

describe('date-only helpers', () => {
  it('round-trips a date without shifting the day', () => {
    expect(toDateOnly(fromDateOnly('2026-12-31'))).toBe('2026-12-31');
    expect(toDateOnly(fromDateOnly('2027-01-01'))).toBe('2027-01-01');
  });
});
