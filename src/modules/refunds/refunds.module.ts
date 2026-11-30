import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { AdminRefundRequestsController } from './controllers/admin-refund-requests.controller.js';
import { ClientRefundRequestsController } from './controllers/client-refund-requests.controller.js';
import { AdminRefundQueries } from './queries/admin-refund.queries.js';
import { ClientRefundQueries } from './queries/client-refund.queries.js';
import { RefundRequestService } from './services/refund-request.service.js';

/** The API side: customers ask, staff decide. Paying the money back runs in the worker. */
@Module({
  imports: [AuditModule],
  controllers: [ClientRefundRequestsController, AdminRefundRequestsController],
  providers: [RefundRequestService, ClientRefundQueries, AdminRefundQueries],
})
export class RefundsModule {}
