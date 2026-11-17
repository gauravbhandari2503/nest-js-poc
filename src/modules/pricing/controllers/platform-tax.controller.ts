import { Body, Controller, Get, Ip, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { PlatformApi } from '../../../common/auth/surfaces.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import {
  CreateTaxRateDto,
  ListTaxRatesQueryDto,
  type TaxRateDto,
} from '../dto/tax-rate.dto.js';
import { PlatformTaxQueries } from '../queries/platform-tax.queries.js';
import { TaxRateService } from '../services/tax-rate.service.js';

@PlatformApi()
@Controller('v1/platform/tax-rates')
export class PlatformTaxController {
  constructor(
    private readonly taxRates: TaxRateService,
    private readonly queries: PlatformTaxQueries,
  ) {}

  @Get()
  list(@Query() query: ListTaxRatesQueryDto): Promise<Page<TaxRateDto>> {
    return this.queries.list(query);
  }

  /** Adds a new rate; existing rows are never edited. */
  @Post()
  add(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTaxRateDto,
    @Ip() ip: string,
  ): Promise<TaxRateDto> {
    return this.taxRates.add({ id: user.id, kind: user.kind }, dto, ip);
  }
}
