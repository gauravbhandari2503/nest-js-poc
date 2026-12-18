import { Controller, Get, Header, Param } from '@nestjs/common';
import { PublicApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import { PUBLIC_CACHE_SHORT } from '../../../common/utils/http-cache.js';
import type { PublicFoodMenuDto } from '../dto/food.dto.js';
import { PublicFoodQueries } from '../queries/public-food.queries.js';

@PublicApi()
@Controller('v1/public/shows')
export class PublicFoodController {
  constructor(private readonly queries: PublicFoodQueries) {}

  /** What can be added to a booking at this show, with the delivery slots. */
  @Get(':id/food')
  @Header('Cache-Control', PUBLIC_CACHE_SHORT)
  menu(@Param('id', uuidParam) id: string): Promise<PublicFoodMenuDto> {
    return this.queries.menu(id);
  }
}
