import { Controller, Get, Header, Param } from '@nestjs/common';
import { PublicApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { SeatMapDto } from '../dto/booking.dto.js';
import { SeatMapQueries } from '../queries/seat-map.queries.js';

@PublicApi()
@Controller('v1/public/shows')
export class PublicSeatMapController {
  constructor(private readonly queries: SeatMapQueries) {}

  /** Every seat of the show with its price and whether it can be picked. Never cached: it is live. */
  @Get(':id/seats')
  @Header('Cache-Control', 'no-store')
  get(@Param('id', uuidParam) id: string): Promise<SeatMapDto> {
    return this.queries.get(id);
  }
}
