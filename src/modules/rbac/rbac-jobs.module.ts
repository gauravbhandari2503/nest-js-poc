import { Module } from '@nestjs/common';
import { StaffInvitationMailHandler } from './jobs/staff-invitation-mail.handler.js';

/** Imported by `WorkerModule`: the outbox handlers of `rbac`. */
@Module({ providers: [StaffInvitationMailHandler] })
export class RbacJobsModule {}
