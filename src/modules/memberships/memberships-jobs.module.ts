import { Module } from '@nestjs/common';
import { MembershipMailHandler } from './jobs/membership-mail.handler.js';
import { MembershipPaymentHandler } from './jobs/membership-payment.handler.js';
import { MembershipActivationService } from './services/membership-activation.service.js';

/** Imported by `WorkerModule`: activates memberships when their payments settle, and emails the customer. */
@Module({
  providers: [
    MembershipPaymentHandler,
    MembershipMailHandler,
    MembershipActivationService,
  ],
})
export class MembershipsJobsModule {}
