import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { PlatformTaxController } from './controllers/platform-tax.controller.js';
import { PlatformTaxQueries } from './queries/platform-tax.queries.js';
import { PricingService } from './services/pricing.service.js';
import { TaxRateService } from './services/tax-rate.service.js';

@Module({
  imports: [AuditModule],
  controllers: [PlatformTaxController],
  providers: [TaxRateService, PricingService, PlatformTaxQueries],
  exports: [PricingService],
})
export class PricingModule {}
