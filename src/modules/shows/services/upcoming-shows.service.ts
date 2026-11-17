import { Injectable } from '@nestjs/common';
import type {
  UpcomingShowsLookup,
  UpcomingShowsTarget,
} from '../../../common/utils/upcoming-shows/upcoming-shows-lookup.js';
import type { Prisma } from '../../../generated/prisma/client.js';

type Db = Pick<Prisma.TransactionClient, 'show'>;

const upcoming = () => ({
  status: 'SCHEDULED' as const,
  endsAt: { gt: new Date() },
});

/** Answers the questions `venues` and `catalog` have about shows (see `UPCOMING_SHOWS_LOOKUP`). */
@Injectable()
export class UpcomingShowsService implements UpcomingShowsLookup {
  async hasUpcoming(target: UpcomingShowsTarget, db: Db): Promise<boolean> {
    const where =
      'screenId' in target
        ? { screenId: target.screenId }
        : 'theaterId' in target
          ? { screen: { theaterId: target.theaterId } }
          : { movieId: target.movieId };
    const show = await db.show.findFirst({
      where: { ...where, ...upcoming() },
      select: { id: true },
    });
    return show !== null;
  }

  async showsMissingPrice(
    screenId: string,
    categoryIds: readonly string[],
    db: Db,
  ): Promise<string[]> {
    const shows = await db.show.findMany({
      where: { screenId, ...upcoming() },
      select: { id: true, prices: { select: { seatCategoryId: true } } },
    });
    return shows
      .filter((show) => {
        const priced = new Set(show.prices.map((p) => p.seatCategoryId));
        return categoryIds.some((id) => !priced.has(id));
      })
      .map((show) => show.id);
  }
}
