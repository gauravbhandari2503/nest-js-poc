import { Controller, Get, Query } from '@nestjs/common';
import { PlatformApi } from '../../../common/auth/surfaces.js';
import {
  type DashboardDto,
  PlatformSalesReportQueryDto,
  type PlatformSalesReportDto,
} from '../dto/report.dto.js';
import { PlatformDashboardQueries } from '../queries/platform-dashboard.queries.js';
import { PlatformReportQueries } from '../queries/platform-report.queries.js';

@PlatformApi()
@Controller('v1/platform')
export class PlatformReportsController {
  constructor(
    private readonly reports: PlatformReportQueries,
    private readonly dashboard: PlatformDashboardQueries,
  ) {}

  /** Sales across all companies (or one) with the commission earned and expected. */
  @Get('reports/sales')
  sales(
    @Query() query: PlatformSalesReportQueryDto,
  ): Promise<PlatformSalesReportDto> {
    return this.reports.sales(query);
  }

  /** The front page: income, what is held, what is owed, companies and bookings. */
  @Get('dashboard')
  get(): Promise<DashboardDto> {
    return this.dashboard.get();
  }
}
