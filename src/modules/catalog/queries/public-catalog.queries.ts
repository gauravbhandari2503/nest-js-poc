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
import { toMovieDto } from '../dto/catalog.mapper.js';
import type { MovieDto } from '../dto/movie.dto.js';
import type {
  ListPublicCitiesQueryDto,
  PublicCityDto,
} from '../dto/public-catalog.dto.js';

/** Catalog data for customers (no login). Nothing here exposes a company or a price. */
@Injectable()
export class PublicCatalogQueries {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorage,
  ) {}

  /**
   * Cities a customer can book in: switched on, with at least one live theater of a company
   * that is still active. A suspended company's theaters disappear from the app.
   */
  async cities(query: ListPublicCitiesQueryDto): Promise<Page<PublicCityDto>> {
    const rows = await this.prisma.city.findMany({
      where: {
        AND: [
          {
            isActive: true,
            theaters: {
              some: { deletedAt: null, company: { status: 'ACTIVE' } },
            },
          },
          keysetWhere('name', query.decodedCursor(), 'asc'),
        ],
      },
      orderBy: keysetOrderBy('name', 'asc'),
      take: pageQueryLimit(query.limit),
      select: { id: true, name: true, state: true },
    });
    return buildPage(rows, query.limit, (row) => ({
      sortKey: row.name,
      id: row.id,
    }));
  }

  /** A movie still listed in the catalog; a removed one is a 404. */
  async movie(id: string): Promise<MovieDto> {
    const movie = await this.prisma.movie.findFirst({
      where: { id, deletedAt: null },
    });
    if (!movie) throw new DomainError(ErrorCode.NotFound, 'Movie not found');
    return toMovieDto(movie, (key) => this.storage.publicUrl(key));
  }
}
