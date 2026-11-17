import {
  buildPage,
  dateSortKey,
  keysetOrderBy,
  keysetWhere,
  type Page,
  pageQueryLimit,
} from '../../../common/utils/pagination/index.js';
import type { Movie, Prisma } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { normalizeGenres } from '../domain/movie-fields.js';
import { toCityDto } from '../dto/catalog.mapper.js';
import type { CityDto, ListCitiesQueryDto } from '../dto/city.dto.js';
import type { ListMoviesQueryDto } from '../dto/movie.dto.js';

/** Movie filters shared by the platform and admin lists. */
export function movieFilters(
  query: ListMoviesQueryDto,
): Prisma.MovieWhereInput[] {
  const genre = query.genre ? normalizeGenres([query.genre])[0] : undefined;
  return [
    query.q ? { title: { contains: query.q, mode: 'insensitive' } } : {},
    genre ? { genres: { has: genre } } : {},
    query.language
      ? { language: { equals: query.language, mode: 'insensitive' } }
      : {},
  ];
}

/** One page of cities by name; `isActive` forces the filter (the admin list shows active ones only). */
export async function findCityPage(
  prisma: PrismaService,
  query: ListCitiesQueryDto,
  isActive: boolean | undefined,
): Promise<Page<CityDto>> {
  const rows = await prisma.city.findMany({
    where: {
      AND: [
        isActive === undefined ? {} : { isActive },
        query.q
          ? {
              OR: [
                { name: { contains: query.q, mode: 'insensitive' } },
                { state: { contains: query.q, mode: 'insensitive' } },
              ],
            }
          : {},
        keysetWhere('name', query.decodedCursor(), 'asc'),
      ],
    },
    orderBy: keysetOrderBy('name', 'asc'),
    take: pageQueryLimit(query.limit),
  });
  const page = buildPage(rows, query.limit, (row) => ({
    sortKey: row.name,
    id: row.id,
  }));
  return { items: page.items.map(toCityDto), page: page.page };
}

/** One page of movies, newest first; `deleted` decides whether removed movies are included. */
export async function findMoviePage<T>(
  prisma: PrismaService,
  query: ListMoviesQueryDto,
  includeDeleted: boolean,
  map: (movie: Movie) => T,
): Promise<Page<T>> {
  const rows = await prisma.movie.findMany({
    where: {
      AND: [
        includeDeleted ? {} : { deletedAt: null },
        ...movieFilters(query),
        keysetWhere(
          'createdAt',
          query.decodedCursor(),
          'desc',
          (v) => new Date(v),
        ),
      ],
    },
    orderBy: keysetOrderBy('createdAt', 'desc'),
    take: pageQueryLimit(query.limit),
  });
  const page = buildPage(rows, query.limit, (row) => ({
    sortKey: dateSortKey(row.createdAt),
    id: row.id,
  }));
  return { items: page.items.map(map), page: page.page };
}
