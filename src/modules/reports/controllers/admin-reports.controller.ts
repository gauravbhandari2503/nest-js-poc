import { Controller, Get, Query } from '@nestjs/common';
import {
  CurrentCompany,
  CurrentUser,
  RequirePermissions,
} from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { Permission } from '../../../common/auth/permissions.js';
import { AdminApi } from '../../../common/auth/surfaces.js';
import {
  AdminSalesReportQueryDto,
  type AdminSalesReportDto,
} from '../dto/report.dto.js';
import { AdminReportQueries } from '../queries/admin-report.queries.js';

@AdminApi()
@Controller('v1/admin/reports')
export class AdminReportsController {
  constructor(private readonly queries: AdminReportQueries) {}

  /** The company's sales for a period: totals, by day, by theater and by movie. No commission. */
  @Get('sales')
  @RequirePermissions(Permission.ReportRead)
  sales(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Query() query: AdminSalesReportQueryDto,
  ): Promise<AdminSalesReportDto> {
    return this.queries.sales(user, companyId, query);
  }
}
