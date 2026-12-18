import { Controller, Get, Query } from '@nestjs/common';
import {
  CurrentCompany,
  RequirePermissions,
} from '../../../common/auth/auth.decorators.js';
import { Permission } from '../../../common/auth/permissions.js';
import { AdminApi } from '../../../common/auth/surfaces.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import {
  type CompanyPayoutBalanceDto,
  ListSettlementsQueryDto,
  type SettlementDto,
} from '../dto/ledger.dto.js';
import { LedgerQueries } from '../queries/ledger.queries.js';

/** What the company is owed and what it has been paid. Read-only; the company comes from the token. */
@AdminApi()
@Controller('v1/admin/payouts')
export class AdminPayoutsController {
  constructor(private readonly queries: LedgerQueries) {}

  /** The company's balance. No commission rates, only the amounts. */
  @Get('balance')
  @RequirePermissions(Permission.ReportRead)
  balance(
    @CurrentCompany() companyId: string,
  ): Promise<CompanyPayoutBalanceDto> {
    return this.queries.payoutBalance(companyId);
  }

  /** Payouts the platform has sent to this company, newest first. */
  @Get()
  @RequirePermissions(Permission.ReportRead)
  list(
    @CurrentCompany() companyId: string,
    @Query() query: ListSettlementsQueryDto,
  ): Promise<Page<SettlementDto>> {
    return this.queries.settlements(query, companyId);
  }
}
