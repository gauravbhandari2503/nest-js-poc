import type {
  Prisma,
  Show,
  ShowPrice,
} from '../../../generated/prisma/client.js';
import type { ShowDto } from './show.dto.js';

export const SHOW_INCLUDE = {
  screen: {
    select: {
      id: true,
      name: true,
      theater: { select: { id: true, name: true } },
    },
  },
  movie: {
    select: {
      id: true,
      title: true,
      durationMinutes: true,
      releaseDate: true,
    },
  },
  prices: {
    include: { seatCategory: { select: { name: true, sortOrder: true } } },
  },
} satisfies Prisma.ShowInclude;

export type ShowWithDetails = Show &
  Prisma.ShowGetPayload<{ include: typeof SHOW_INCLUDE }>;

type PriceRow = ShowPrice & {
  seatCategory: { name: string; sortOrder: number };
};

const byCategoryOrder = (a: PriceRow, b: PriceRow) =>
  a.seatCategory.sortOrder - b.seatCategory.sortOrder ||
  a.seatCategory.name.localeCompare(b.seatCategory.name);

export const toShowDto = (show: ShowWithDetails): ShowDto => ({
  id: show.id,
  theater: { id: show.screen.theater.id, name: show.screen.theater.name },
  screen: { id: show.screen.id, name: show.screen.name },
  movie: {
    id: show.movie.id,
    title: show.movie.title,
    durationMinutes: show.movie.durationMinutes,
  },
  startsAt: show.startsAt,
  endsAt: show.endsAt,
  intervalOffsetMinutes: show.intervalOffsetMinutes,
  intervalDurationMinutes: show.intervalDurationMinutes,
  status: show.status,
  prices: [...show.prices].sort(byCategoryOrder).map((row) => ({
    seatCategoryId: row.seatCategoryId,
    seatCategoryName: row.seatCategory.name,
    price: row.price,
  })),
  createdAt: show.createdAt,
});
