import { Controller, Get, Header, Query } from '@nestjs/common';
import { PublicApi } from '../../../common/auth/surfaces.js';
import { PUBLIC_CACHE_SHORT } from '../../../common/utils/http-cache.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import {
  ListPublicMoviesQueryDto,
  type PublicMovieDto,
} from '../dto/public-show.dto.js';
import { PublicShowQueries } from '../queries/public-show.queries.js';

@PublicApi()
@Controller('v1/public')
export class PublicMoviesController {
  constructor(private readonly queries: PublicShowQueries) {}

  /** Movies with shows still bookable in the city (`cityId` is required), by title. */
  @Get('movies')
  @Header('Cache-Control', PUBLIC_CACHE_SHORT)
  movies(
    @Query() query: ListPublicMoviesQueryDto,
  ): Promise<Page<PublicMovieDto>> {
    return this.queries.movies(query);
  }
}
