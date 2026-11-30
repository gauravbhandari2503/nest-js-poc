import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  CurrentCompany,
  CurrentUser,
  RequirePermissions,
} from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { Permission } from '../../../common/auth/permissions.js';
import { AdminApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import {
  ListStaffBookingsQueryDto,
  type StaffBookingDto,
} from '../dto/staff-booking.dto.js';
import { StaffBookingQueries } from '../queries/staff-booking.queries.js';

@AdminApi()
@Controller('v1/admin/bookings')
export class AdminBookingsController {
  constructor(private readonly queries: StaffBookingQueries) {}

  /** The company's bookings in the caller's theaters, newest first. No commission shown. */
  @Get()
  @RequirePermissions(Permission.BookingRead)
  list(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Query() query: ListStaffBookingsQueryDto,
  ): Promise<Page<StaffBookingDto>> {
    return this.queries.listForCompany(user, companyId, query);
  }

  @Get(':id')
  @RequirePermissions(Permission.BookingRead)
  get(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
  ): Promise<StaffBookingDto> {
    return this.queries.getForCompany(user, companyId, id);
  }
}
