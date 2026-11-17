import type { FieldProblem } from './show-timing.js';

export interface ShowPriceInput {
  seatCategoryId: string;
  /** Paise. */
  price: number;
}

/**
 * A show needs exactly one price for every seat category its screen uses: no gaps (a
 * seat would be unsellable), no extras, no repeats. Problems are collected so the
 * owner sees them all at once.
 */
export function priceProblems(
  screenCategoryIds: readonly string[],
  prices: readonly ShowPriceInput[],
): FieldProblem[] {
  const problems: FieldProblem[] = [];
  const allowed = new Set(screenCategoryIds);
  const seen = new Set<string>();

  prices.forEach((entry, index) => {
    const field = `prices.${index}.seatCategoryId`;
    if (!allowed.has(entry.seatCategoryId)) {
      problems.push({
        field,
        message: 'is not a seat category used by this screen',
      });
    } else if (seen.has(entry.seatCategoryId)) {
      problems.push({ field, message: 'is listed more than once' });
    }
    seen.add(entry.seatCategoryId);
  });

  for (const id of screenCategoryIds) {
    if (!seen.has(id)) {
      problems.push({
        field: 'prices',
        message: `is missing a price for seat category ${id}`,
      });
    }
  }
  return problems;
}
