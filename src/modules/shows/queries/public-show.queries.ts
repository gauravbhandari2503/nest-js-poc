import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import {
  buildPage,
  keysetOrderBy,
  keysetWhere,
  type Page,
  pageQueryLimit,
} from '../../../common/utils/pagination/index.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { ObjectStorage } from '../../../infra/storage/object-storage.js';
import { istDateOf, istDayWindow } from '../domain/india-time.js';
import type {
  ListPublicMoviesQueryDto,
  ListPublicShowsQueryDto,
  PublicMovieDto,
  PublicShowDto,
  PublicShowListDto,
  PublicTheaterShowsDto,
} from '../dto/public-show.dto.js';
import {
  PUBLIC_SHOW_INCLUDE,
  toPublicMovieDto,
  toPublicShowDto,
  toPublicShowSummary,
  visibleShowWhere,
} from '../dto/public-show.mapper.js';

/** Hard ceiling on one day's shows in a city: a safety net, far above anything real. */
export const PUBLIC_SHOW_LIST_CAP = 1000;

/** Shows and movies for customers (no login). Never exposes commissions, staff or bookings. */
@Injectable()
export class PublicShowQueries {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorage,
  ) {}

  private readonly urlOf = (key: string) => this.storage.publicUrl(key);

  /** Movies with at least one show a customer can still book in the city, by title. */
  async movies(query: ListPublicMoviesQueryDto): Promise<Page<PublicMovieDto>> {
    const now = new Date();
    const rows = await this.prisma.movie.findMany({
      where: {
        AND: [
          {
            deletedAt: null,
            shows: { some: visibleShowWhere(now, query.cityId) },
          },
          query.q ? { title: { contains: query.q, mode: 'insensitive' } } : {},
          keysetWhere('title', query.decodedCursor(), 'asc'),
        ],
      },
      orderBy: keysetOrderBy('title', 'asc'),
      take: pageQueryLimit(query.limit),
      select: PUBLIC_SHOW_INCLUDE.movie.select,
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.title,
      id: row.id,
    }));
    return {
      items: page.items.map((movie) => toPublicMovieDto(movie, this.urlOf)),
      page: page.page,
    };
  }

  /**
   * One day's bookable shows in a city, grouped by theater. The day is an Indian calendar
   * day (default today); shows that have already started are left out.
   */
  async shows(query: ListPublicShowsQueryDto): Promise<PublicShowListDto> {
    const now = new Date();
    const date = query.date ?? istDateOf(now);
    const window = istDayWindow(date);
    if (!window) {
      throw new DomainError(
        ErrorCode.ValidationFailed,
        'Request validation failed',
        {
          errors: [
            { field: 'date', message: 'must be a real date like 2026-12-25' },
          ],
        },
      );
    }
    const rows = await this.prisma.show.findMany({
      where: {
        AND: [
          visibleShowWhere(now, query.cityId),
          query.movieId ? { movieId: query.movieId } : {},
          { startsAt: { gte: window.from, lt: window.to } },
        ],
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: PUBLIC_SHOW_LIST_CAP,
      include: PUBLIC_SHOW_INCLUDE,
    });

    const byTheater = new Map<string, PublicTheaterShowsDto>();
    for (const show of rows) {
      const { theater } = show.screen;
      const group = byTheater.get(theater.id) ?? {
        theater: {
          id: theater.id,
          name: theater.name,
          address: theater.address,
        },
        shows: [],
      };
      group.shows.push(toPublicShowSummary(show, this.urlOf));
      byTheater.set(theater.id, group);
    }
    const theaters = [...byTheater.values()].sort((a, b) =>
      a.theater.name.localeCompare(b.theater.name),
    );
    return { date, theaters };
  }

  /**
   * One show with its prices and the company's policy. A cancelled or finished show is
   * still returned (`bookable: false`), so an old link explains itself; a show of a deleted
   * theater or a suspended company is a 404.
   */
  async show(id: string): Promise<PublicShowDto> {
    const show = await this.prisma.show.findFirst({
      where: {
        id,
        screen: {
          deletedAt: null,
          theater: { deletedAt: null, company: { status: 'ACTIVE' } },
        },
      },
      include: PUBLIC_SHOW_INCLUDE,
    });
    if (!show) throw new DomainError(ErrorCode.NotFound, 'Show not found');
    return toPublicShowDto(show, new Date(), this.urlOf);
  }
}
