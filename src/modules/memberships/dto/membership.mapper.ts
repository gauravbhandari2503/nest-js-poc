import type {
  CompanyMembershipOffer,
  MembershipOptOutRequest,
  MembershipPlan,
} from '../../../generated/prisma/client.js';
import { offerState } from '../domain/offer-state.js';
import type {
  AdminMembershipPlanDto,
  OfferDto,
  OptOutRequestSummaryDto,
} from './membership-offer.dto.js';
import type { MembershipPlanDto } from './membership-plan.dto.js';

export const toPlanDto = (plan: MembershipPlan): MembershipPlanDto => ({
  id: plan.id,
  name: plan.name,
  durationDays: plan.durationDays,
  discountBps: plan.discountBps,
  benefits: plan.benefits,
  suggestedPrice: plan.suggestedPrice,
  isActive: plan.isActive,
  createdAt: plan.createdAt,
});

export const toOfferDto = (offer: CompanyMembershipOffer): OfferDto => ({
  id: offer.id,
  price: offer.price,
  state: offerState(offer),
  optedInAt: offer.createdAt,
  terminatedAt: offer.terminatedAt,
});

export const toOptOutSummary = (
  request: MembershipOptOutRequest,
): OptOutRequestSummaryDto => ({
  id: request.id,
  status: request.status,
  reason: request.reason,
  decisionNote: request.decisionNote,
  createdAt: request.createdAt,
  decidedAt: request.decidedAt,
});

export const toAdminPlanDto = (
  plan: MembershipPlan,
  offer: CompanyMembershipOffer | null,
  request: MembershipOptOutRequest | null,
): AdminMembershipPlanDto => ({
  plan: toPlanDto(plan),
  offer: offer ? toOfferDto(offer) : null,
  optOutRequest: request ? toOptOutSummary(request) : null,
});
