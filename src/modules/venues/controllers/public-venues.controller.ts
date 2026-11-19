import { Controller, Get, Header, Query } from '@nestjs/common';
import { PublicApi } from '../../../common/auth/surfaces.js';
import { PUBLIC_CACHE_LONG } from '../../../common/utils/http-cache.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import {
  ListPublicTheatersQueryDto,
  type PublicTheaterDto,
} from '../dto/public-venue.dto.js';
import { PublicVenueQueries } from '../queries/public-venue.queries.js';

@PublicApi()
@Controller('v1/public')
export class PublicVenuesController {
  constructor(private readonly queries: PublicVenueQueries) {}

  /** Theaters in a city (`cityId` is required), by name. */
  @Get('theaters')
  @Header('Cache-Control', PUBLIC_CACHE_LONG)
  theaters(
    @Query() query: ListPublicTheatersQueryDto,
  ): Promise<Page<PublicTheaterDto>> {
    return this.queries.theaters(query);
  }
}
