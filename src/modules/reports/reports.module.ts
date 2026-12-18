import { Module } from '@nestjs/common';
import { AdminReportsController } from './controllers/admin-reports.controller.js';
import { PlatformReportsController } from './controllers/platform-reports.controller.js';
import { AdminReportQueries } from './queries/admin-report.queries.js';
import { PlatformDashboardQueries } from './queries/platform-dashboard.queries.js';
import { PlatformReportQueries } from './queries/platform-report.queries.js';

@Module({
  controllers: [AdminReportsController, PlatformReportsController],
  providers: [
    AdminReportQueries,
    PlatformReportQueries,
    PlatformDashboardQueries,
  ],
})
export class ReportsModule {}
