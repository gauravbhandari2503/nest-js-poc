/** True when an error, or anything it wraps, mentions the named index or constraint. */
export function mentions(error: unknown, name: string): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const e = current as { message?: unknown; cause?: unknown; meta?: unknown };
    if (typeof e.message === 'string' && e.message.includes(name)) return true;
    if (e.meta && JSON.stringify(e.meta).includes(name)) return true;
    current = e.cause;
  }
  return false;
}

/** Two items with the same name in the same scope: `food_items_name_per_scope`. */
export const isDuplicateName = (error: unknown): boolean =>
  mentions(error, 'food_items_name_per_scope');
