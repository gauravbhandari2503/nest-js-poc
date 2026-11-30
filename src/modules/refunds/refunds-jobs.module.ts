import { Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/index.js';
import { RefundExecutionHandler } from './jobs/refund-execution.handler.js';
import { RefundMailHandler } from './jobs/refund-mail.handler.js';
import { ShowCancelledHandler } from './jobs/show-cancelled.handler.js';
import { RefundExecutionService } from './services/refund-execution.service.js';
import { ShowCancellationRefundService } from './services/show-cancellation-refund.service.js';

/** Imported by `WorkerModule`: pays refunds back, refunds cancelled shows, emails the customer. */
@Module({
  imports: [PaymentsModule],
  providers: [
    RefundExecutionHandler,
    ShowCancelledHandler,
    RefundMailHandler,
    RefundExecutionService,
    ShowCancellationRefundService,
  ],
})
export class RefundsJobsModule {}
