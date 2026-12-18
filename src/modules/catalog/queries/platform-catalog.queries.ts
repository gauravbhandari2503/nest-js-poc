import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { ObjectStorage } from '../../../infra/storage/object-storage.js';
import { toCityDto, toPlatformMovieDto } from '../dto/catalog.mapper.js';
import type { CityDto, ListCitiesQueryDto } from '../dto/city.dto.js';
import type {
  ListPlatformMoviesQueryDto,
  PlatformMovieDto,
} from '../dto/movie.dto.js';
import { findCityPage, findMoviePage } from './catalog-pages.js';

/** The full catalog for the super admin, removed movies and inactive cities included. */
@Injectable()
export class PlatformCatalogQueries {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorage,
  ) {}

  cities(query: ListCitiesQueryDto): Promise<Page<CityDto>> {
    return findCityPage(this.prisma, query, query.isActive);
  }

  async city(id: string): Promise<CityDto> {
    const city = await this.prisma.city.findUnique({ where: { id } });
    if (!city) throw new DomainError(ErrorCode.NotFound, 'City not found');
    return toCityDto(city);
  }

  movies(query: ListPlatformMoviesQueryDto): Promise<Page<PlatformMovieDto>> {
    return findMoviePage(
      this.prisma,
      query,
      query.includeDeleted === true,
      (movie) =>
        toPlatformMovieDto(movie, (key) => this.storage.publicUrl(key)),
    );
  }

  async movie(id: string): Promise<PlatformMovieDto> {
    const movie = await this.prisma.movie.findUnique({ where: { id } });
    if (!movie) throw new DomainError(ErrorCode.NotFound, 'Movie not found');
    return toPlatformMovieDto(movie, (key) => this.storage.publicUrl(key));
  }
}
