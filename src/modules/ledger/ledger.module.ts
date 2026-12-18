import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { AdminPayoutsController } from './controllers/admin-payouts.controller.js';
import { PlatformLedgerController } from './controllers/platform-ledger.controller.js';
import { LedgerQueries } from './queries/ledger.queries.js';
import { LedgerAdjustmentService } from './services/ledger-adjustment.service.js';
import { SettlementService } from './services/settlement.service.js';

/** The API side of the books: balances, payouts, corrections. The worker side is `LedgerJobsModule`. */
@Module({
  imports: [AuditModule],
  controllers: [PlatformLedgerController, AdminPayoutsController],
  providers: [LedgerQueries, SettlementService, LedgerAdjustmentService],
})
export class LedgerModule {}
