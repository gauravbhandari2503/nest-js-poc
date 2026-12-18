import { Module } from '@nestjs/common';
import { CoreModule } from './core.module.js';
import { BookingJobsModule } from './modules/booking/index.js';
import { LedgerJobsModule } from './modules/ledger/index.js';
import { MembershipsJobsModule } from './modules/memberships/index.js';
import { RefundsJobsModule } from './modules/refunds/index.js';
import { IdentityJobsModule } from './modules/identity/index.js';
import { RbacJobsModule } from './modules/rbac/index.js';
import { OutboxDispatcher } from './infra/outbox/outbox-dispatcher.js';
import { OutboxModule } from './infra/outbox/outbox.module.js';

/** Root module of the worker process: shared infrastructure, the outbox dispatcher, and (later) queue processors. */
@Module({
  imports: [
    CoreModule,
    OutboxModule,
    IdentityJobsModule,
    RbacJobsModule,
    BookingJobsModule,
    RefundsJobsModule,
    MembershipsJobsModule,
    LedgerJobsModule,
  ],
  providers: [OutboxDispatcher],
})
export class WorkerModule {}
