import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { PublicApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import { PUBLIC_CACHE_LONG } from '../../../common/utils/http-cache.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import type { MovieDto } from '../dto/movie.dto.js';
import {
  ListPublicCitiesQueryDto,
  type PublicCityDto,
} from '../dto/public-catalog.dto.js';
import { PublicCatalogQueries } from '../queries/public-catalog.queries.js';

@PublicApi()
@Controller('v1/public')
export class PublicCatalogController {
  constructor(private readonly queries: PublicCatalogQueries) {}

  /** Only cities with a theater customers can book at. */
  @Get('cities')
  @Header('Cache-Control', PUBLIC_CACHE_LONG)
  cities(
    @Query() query: ListPublicCitiesQueryDto,
  ): Promise<Page<PublicCityDto>> {
    return this.queries.cities(query);
  }

  @Get('movies/:id')
  @Header('Cache-Control', PUBLIC_CACHE_LONG)
  movie(@Param('id', uuidParam) id: string): Promise<MovieDto> {
    return this.queries.movie(id);
  }
}
