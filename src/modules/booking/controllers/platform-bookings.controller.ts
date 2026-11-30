import { Controller, Get, Param, Query } from '@nestjs/common';
import { PlatformApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import {
  ListPlatformBookingsQueryDto,
  type PlatformBookingDto,
} from '../dto/staff-booking.dto.js';
import { StaffBookingQueries } from '../queries/staff-booking.queries.js';

@PlatformApi()
@Controller('v1/platform/bookings')
export class PlatformBookingsController {
  constructor(private readonly queries: StaffBookingQueries) {}

  /** Every company's bookings with the commission the platform earns on each. */
  @Get()
  list(
    @Query() query: ListPlatformBookingsQueryDto,
  ): Promise<Page<PlatformBookingDto>> {
    return this.queries.listForPlatform(query);
  }

  @Get(':id')
  get(@Param('id', uuidParam) id: string): Promise<PlatformBookingDto> {
    return this.queries.getForPlatform(id);
  }
}
