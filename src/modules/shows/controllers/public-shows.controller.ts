import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { PublicApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import { PUBLIC_CACHE_SHORT } from '../../../common/utils/http-cache.js';
import {
  ListPublicShowsQueryDto,
  type PublicShowDto,
  type PublicShowListDto,
} from '../dto/public-show.dto.js';
import { PublicShowQueries } from '../queries/public-show.queries.js';

@PublicApi()
@Controller('v1/public/shows')
export class PublicShowsController {
  constructor(private readonly queries: PublicShowQueries) {}

  /** One day's bookable shows in a city, grouped by theater. */
  @Get()
  @Header('Cache-Control', PUBLIC_CACHE_SHORT)
  list(@Query() query: ListPublicShowsQueryDto): Promise<PublicShowListDto> {
    return this.queries.shows(query);
  }

  /** The show with its prices and the company's cancellation and refund policy. */
  @Get(':id')
  @Header('Cache-Control', PUBLIC_CACHE_SHORT)
  get(@Param('id', uuidParam) id: string): Promise<PublicShowDto> {
    return this.queries.show(id);
  }
}
