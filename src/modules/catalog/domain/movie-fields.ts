/** Certification labels the catalogue accepts. */
export const CERTIFICATIONS = ['U', 'UA', 'A', 'S'] as const;
export type Certification = (typeof CERTIFICATIONS)[number];

export const MAX_GENRES = 10;
export const GENRE_MAX_LENGTH = 30;

/** Genres as stored: trimmed, title-cased on the first letter, no empty or repeated entries. */
export function normalizeGenres(genres: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of genres) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const genre = trimmed[0]!.toUpperCase() + trimmed.slice(1);
    const key = genre.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(genre);
  }
  return out;
}

/** `2026-11-06` from a date-only column value. */
export const toDateOnly = (date: Date): string =>
  date.toISOString().slice(0, 10);

/** A date-only string as the UTC midnight Prisma expects for a `@db.Date` column. */
export const fromDateOnly = (value: string): Date =>
  new Date(`${value}T00:00:00.000Z`);
