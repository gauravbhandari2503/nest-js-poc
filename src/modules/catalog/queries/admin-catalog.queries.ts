import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { ObjectStorage } from '../../../infra/storage/object-storage.js';
import { toMovieDto } from '../dto/catalog.mapper.js';
import type { CityDto, ListCitiesQueryDto } from '../dto/city.dto.js';
import type { ListMoviesQueryDto, MovieDto } from '../dto/movie.dto.js';
import { findCityPage, findMoviePage } from './catalog-pages.js';

/** Read-only catalog for company staff scheduling shows: active cities, listed movies. */
@Injectable()
export class AdminCatalogQueries {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorage,
  ) {}

  cities(query: ListCitiesQueryDto): Promise<Page<CityDto>> {
    return findCityPage(this.prisma, query, true);
  }

  movies(query: ListMoviesQueryDto): Promise<Page<MovieDto>> {
    return findMoviePage(this.prisma, query, false, (movie) =>
      toMovieDto(movie, (key) => this.storage.publicUrl(key)),
    );
  }

  async movie(id: string): Promise<MovieDto> {
    const movie = await this.prisma.movie.findFirst({
      where: { id, deletedAt: null },
    });
    if (!movie) throw new DomainError(ErrorCode.NotFound, 'Movie not found');
    return toMovieDto(movie, (key) => this.storage.publicUrl(key));
  }
}
