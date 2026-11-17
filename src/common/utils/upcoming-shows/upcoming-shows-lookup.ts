import type { Prisma } from '../../../generated/prisma/client.js';

/**
 * How the modules below `shows` (venues, catalog) ask "would this change break a show that
 * has not finished?" without importing `shows`. The `shows` module provides the
 * implementation, the same way `rbac` provides `PERMISSIONS_LOOKUP`.
 */
export const UPCOMING_SHOWS_LOOKUP = Symbol('UPCOMING_SHOWS_LOOKUP');

type Db = Pick<Prisma.TransactionClient, 'show'>;

/** Which shows to look at. A show is "upcoming" while it is scheduled and has not ended. */
export type UpcomingShowsTarget =
  { screenId: string } | { theaterId: string } | { movieId: string };

export interface UpcomingShowsLookup {
  /** True when a scheduled show that has not ended exists for the target. */
  hasUpcoming(target: UpcomingShowsTarget, db: Db): Promise<boolean>;

  /**
   * Upcoming shows on the screen that have no price for at least one of the seat
   * categories. A layout that adds such a category would leave seats nobody can buy.
   */
  showsMissingPrice(
    screenId: string,
    categoryIds: readonly string[],
    db: Db,
  ): Promise<string[]>;
}
