import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { AdminMembershipOffersController } from './controllers/admin-membership-offers.controller.js';
import { PlatformMembershipOptOutsController } from './controllers/platform-membership-opt-outs.controller.js';
import { PlatformMembershipPlansController } from './controllers/platform-membership-plans.controller.js';
import { AdminMembershipQueries } from './queries/admin-membership.queries.js';
import { PlatformMembershipQueries } from './queries/platform-membership.queries.js';
import { MembershipOfferService } from './services/membership-offer.service.js';
import { MembershipOptOutService } from './services/membership-opt-out.service.js';
import { MembershipPlanService } from './services/membership-plan.service.js';

@Module({
  imports: [AuditModule],
  controllers: [
    PlatformMembershipPlansController,
    PlatformMembershipOptOutsController,
    AdminMembershipOffersController,
  ],
  providers: [
    MembershipPlanService,
    MembershipOfferService,
    MembershipOptOutService,
    PlatformMembershipQueries,
    AdminMembershipQueries,
  ],
})
export class MembershipsModule {}
