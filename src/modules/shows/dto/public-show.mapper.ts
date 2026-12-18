import type { Prisma } from '../../../generated/prisma/client.js';
import { movieMedia } from '../../catalog/index.js';
import type {
  PublicMovieDto,
  PublicSeatPriceDto,
  PublicShowDto,
  PublicShowSummaryDto,
} from './public-show.dto.js';

/** A show customers may see: scheduled, in a live theater of an active company, in an active city. */
export const visibleShowWhere = (
  now: Date,
  cityId?: string,
): Prisma.ShowWhereInput => ({
  status: 'SCHEDULED',
  startsAt: { gt: now },
  movie: { deletedAt: null },
  screen: {
    deletedAt: null,
    theater: {
      ...(cityId ? { cityId } : {}),
      deletedAt: null,
      company: { status: 'ACTIVE' },
      city: { isActive: true },
    },
  },
});

export const PUBLIC_SHOW_INCLUDE = {
  screen: {
    select: {
      id: true,
      name: true,
      theater: {
        select: {
          id: true,
          name: true,
          address: true,
          pincode: true,
          city: { select: { id: true, name: true, state: true } },
          company: {
            select: {
              id: true,
              name: true,
              cancellationPolicy: true,
              refundPolicy: true,
            },
          },
        },
      },
    },
  },
  movie: {
    select: {
      id: true,
      title: true,
      description: true,
      durationMinutes: true,
      language: true,
      certification: true,
      genres: true,
      releaseDate: true,
      posterKey: true,
      bannerKey: true,
      trailerUrl: true,
    },
  },
  prices: {
    include: { seatCategory: { select: { name: true, sortOrder: true } } },
  },
} satisfies Prisma.ShowInclude;

export type PublicShowRow = Prisma.ShowGetPayload<{
  include: typeof PUBLIC_SHOW_INCLUDE;
}>;

type MovieRow = PublicShowRow['movie'];

/** Turns a stored picture key into the address customers load it from. */
export type PublicUrl = (key: string) => string;

export const toPublicMovieDto = (
  movie: MovieRow,
  publicUrl: PublicUrl,
): PublicMovieDto => ({
  id: movie.id,
  title: movie.title,
  description: movie.description,
  durationMinutes: movie.durationMinutes,
  language: movie.language,
  certification: movie.certification,
  genres: movie.genres,
  releaseDate: movie.releaseDate.toISOString().slice(0, 10),
  ...movieMedia(movie, publicUrl),
});

const pricesOf = (show: PublicShowRow): PublicSeatPriceDto[] =>
  [...show.prices]
    .sort(
      (a, b) =>
        a.seatCategory.sortOrder - b.seatCategory.sortOrder ||
        a.seatCategory.name.localeCompare(b.seatCategory.name),
    )
    .map((row) => ({
      seatCategoryId: row.seatCategoryId,
      seatCategoryName: row.seatCategory.name,
      price: row.price,
    }));

const cheapest = (prices: PublicSeatPriceDto[]): number | null =>
  prices.length ? Math.min(...prices.map((p) => p.price)) : null;

export const toPublicShowSummary = (
  show: PublicShowRow,
  publicUrl: PublicUrl,
): PublicShowSummaryDto => {
  const prices = pricesOf(show);
  return {
    id: show.id,
    startsAt: show.startsAt,
    endsAt: show.endsAt,
    screen: { id: show.screen.id, name: show.screen.name },
    movie: {
      id: show.movie.id,
      title: show.movie.title,
      language: show.movie.language,
      certification: show.movie.certification,
      durationMinutes: show.movie.durationMinutes,
      posterUrl: show.movie.posterKey ? publicUrl(show.movie.posterKey) : null,
    },
    prices,
    fromPrice: cheapest(prices),
  };
};

export const toPublicShowDto = (
  show: PublicShowRow,
  now: Date,
  publicUrl: PublicUrl,
): PublicShowDto => {
  const prices = pricesOf(show);
  const { theater } = show.screen;
  return {
    id: show.id,
    status: show.status,
    bookable: show.status === 'SCHEDULED' && show.startsAt > now,
    startsAt: show.startsAt,
    endsAt: show.endsAt,
    intervalOffsetMinutes: show.intervalOffsetMinutes,
    intervalDurationMinutes: show.intervalDurationMinutes,
    movie: toPublicMovieDto(show.movie, publicUrl),
    theater: {
      id: theater.id,
      name: theater.name,
      address: theater.address,
      pincode: theater.pincode,
      city: theater.city,
    },
    screen: { id: show.screen.id, name: show.screen.name },
    prices,
    fromPrice: cheapest(prices),
    company: { id: theater.company.id, name: theater.company.name },
    policy: {
      cancellationPolicy: theater.company.cancellationPolicy,
      refundPolicy: theater.company.refundPolicy,
    },
  };
};
