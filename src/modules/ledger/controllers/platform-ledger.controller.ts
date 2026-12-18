import {
  Body,
  Controller,
  Get,
  HttpCode,
  Ip,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { PlatformApi } from '../../../common/auth/surfaces.js';
import { Idempotent } from '../../../common/interceptors/idempotency.interceptor.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import {
  type CompanyBalanceDto,
  CreateAdjustmentDto,
  type LedgerEntryDto,
  ListLedgerEntriesQueryDto,
  ListSettlementsQueryDto,
  RecordSettlementDto,
  type SettlementDto,
} from '../dto/ledger.dto.js';
import { LedgerQueries } from '../queries/ledger.queries.js';
import { LedgerAdjustmentService } from '../services/ledger-adjustment.service.js';
import { SettlementService } from '../services/settlement.service.js';

const actorOf = (user: AuthenticatedUser) => ({ id: user.id, kind: user.kind });

/** The super admin's books: what each company is owed, payouts, and corrections. */
@PlatformApi()
@Controller('v1/platform')
export class PlatformLedgerController {
  constructor(
    private readonly queries: LedgerQueries,
    private readonly settlements: SettlementService,
    private readonly adjustments: LedgerAdjustmentService,
  ) {}

  @Get('companies/:companyId/balance')
  balance(
    @Param('companyId', uuidParam) companyId: string,
  ): Promise<CompanyBalanceDto> {
    return this.queries.balance(companyId);
  }

  @Get('settlements')
  list(@Query() query: ListSettlementsQueryDto): Promise<Page<SettlementDto>> {
    return this.queries.settlements(query);
  }

  /** Records a bank payout and takes it off the company's balance. Needs an `Idempotency-Key`. */
  @Post('settlements')
  @Idempotent()
  record(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RecordSettlementDto,
    @Ip() ip: string,
  ): Promise<SettlementDto> {
    return this.settlements.record(actorOf(user), dto, ip);
  }

  /** Every ledger entry, newest first. For checking the books. */
  @Get('ledger-entries')
  entries(
    @Query() query: ListLedgerEntriesQueryDto,
  ): Promise<Page<LedgerEntryDto>> {
    return this.queries.entries(query);
  }

  /** A correction with a reason (a new entry, never an edit). Needs an `Idempotency-Key`. */
  @Post('ledger-adjustments')
  @HttpCode(201)
  @Idempotent()
  adjust(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAdjustmentDto,
    @Ip() ip: string,
  ): Promise<LedgerEntryDto> {
    return this.adjustments.adjust(actorOf(user), dto, ip);
  }
}
