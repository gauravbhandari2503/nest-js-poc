import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { PaymentsModule } from '../payments/index.js';
import { PricingModule } from '../pricing/index.js';
import { AdminMembershipOffersController } from './controllers/admin-membership-offers.controller.js';
import { ClientMembershipsController } from './controllers/client-memberships.controller.js';
import { PublicMembershipOffersController } from './controllers/public-membership-offers.controller.js';
import { PlatformMembershipOptOutsController } from './controllers/platform-membership-opt-outs.controller.js';
import { PlatformMembershipPlansController } from './controllers/platform-membership-plans.controller.js';
import { ClientMembershipQueries } from './queries/client-membership.queries.js';
import { PublicMembershipQueries } from './queries/public-membership.queries.js';
import { AdminMembershipQueries } from './queries/admin-membership.queries.js';
import { PlatformMembershipQueries } from './queries/platform-membership.queries.js';
import { MembershipActivationService } from './services/membership-activation.service.js';
import { MembershipLookupService } from './services/membership-lookup.service.js';
import { MembershipPurchaseService } from './services/membership-purchase.service.js';
import { MembershipOfferService } from './services/membership-offer.service.js';
import { MembershipOptOutService } from './services/membership-opt-out.service.js';
import { MembershipPlanService } from './services/membership-plan.service.js';

@Module({
  imports: [AuditModule, PricingModule, PaymentsModule],
  controllers: [
    PlatformMembershipPlansController,
    PlatformMembershipOptOutsController,
    AdminMembershipOffersController,
    PublicMembershipOffersController,
    ClientMembershipsController,
  ],
  providers: [
    MembershipPlanService,
    MembershipOfferService,
    MembershipOptOutService,
    PlatformMembershipQueries,
    AdminMembershipQueries,
    PublicMembershipQueries,
    ClientMembershipQueries,
    MembershipPurchaseService,
    MembershipActivationService,
    MembershipLookupService,
  ],
  exports: [MembershipLookupService],
})
export class MembershipsModule {}
