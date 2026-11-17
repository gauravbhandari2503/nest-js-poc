import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import { canRequestOptOut, offerState } from '../domain/offer-state.js';
import type {
  AdminMembershipPlanDto,
  RequestOptOutDto,
} from '../dto/membership-offer.dto.js';
import { toAdminPlanDto } from '../dto/membership.mapper.js';

const stateError = (message: string) =>
  new DomainError(ErrorCode.InvalidStateTransition, message);

/**
 * A company's stand on the platform's membership plans. Opting in is a commitment: the
 * owner can switch an offer on and off and change its price, but leaving needs the super
 * admin's approval (`requestOptOut`, then `MembershipOptOutService.approve`).
 */
@Injectable()
export class MembershipOfferService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Opts in with the company's own price, or changes the price of an existing offer. A
   * plan the super admin retired cannot be opted in to. A company whose opt-out was
   * approved may opt in again.
   */
  async setPrice(
    actor: AuditActor,
    companyId: string,
    planId: string,
    price: number,
    ip?: string,
  ): Promise<AdminMembershipPlanDto> {
    return this.prisma.$transaction(async (tx) => {
      const plan = await this.findPlan(tx, planId);
      const offer = await tx.companyMembershipOffer.findUnique({
        where: { companyId_planId: { companyId, planId } },
      });

      const optingIn = !offer || offer.terminatedAt !== null;
      if (optingIn && !plan.isActive) {
        throw stateError('This plan is no longer offered');
      }

      if (!offer) {
        const created = await tx.companyMembershipOffer.create({
          data: { companyId, planId, price },
        });
        await this.record(tx, actor, companyId, created.id, 'opted_in', ip, {
          after: { planId, price },
        });
      } else if (offer.terminatedAt) {
        await tx.companyMembershipOffer.update({
          where: { id: offer.id },
          data: { price, isActive: true, terminatedAt: null },
        });
        await this.record(
          tx,
          actor,
          companyId,
          offer.id,
          'opted_in_again',
          ip,
          {
            before: {
              price: offer.price,
              terminatedAt: offer.terminatedAt.toISOString(),
            },
            after: { planId, price },
          },
        );
      } else if (offer.price !== price) {
        await tx.companyMembershipOffer.update({
          where: { id: offer.id },
          data: { price },
        });
        await this.record(tx, actor, companyId, offer.id, 'price_changed', ip, {
          before: { price: offer.price },
          after: { price },
        });
      }
      return this.view(tx, companyId, plan);
    });
  }

  /** The owner's on/off switch. Off stops new sales; members keep their benefits. */
  async setActive(
    actor: AuditActor,
    companyId: string,
    planId: string,
    isActive: boolean,
    ip?: string,
  ): Promise<AdminMembershipPlanDto> {
    return this.prisma.$transaction(async (tx) => {
      const plan = await this.findPlan(tx, planId);
      const offer = await tx.companyMembershipOffer.findUnique({
        where: { companyId_planId: { companyId, planId } },
      });
      if (!offer) {
        throw new DomainError(
          ErrorCode.NotFound,
          'Your company has not opted in to this plan',
        );
      }
      if (offer.terminatedAt) {
        throw stateError(
          'Your opt-out of this plan was approved. Opt in again to sell it',
        );
      }
      if (offer.isActive !== isActive) {
        await tx.companyMembershipOffer.update({
          where: { id: offer.id },
          data: { isActive },
        });
        await this.record(
          tx,
          actor,
          companyId,
          offer.id,
          isActive ? 'activated' : 'deactivated',
          ip,
          { before: { isActive: offer.isActive }, after: { isActive } },
        );
      }
      return this.view(tx, companyId, plan);
    });
  }

  /** Asks the super admin to let the company leave a plan. One open request per plan. */
  async requestOptOut(
    actor: AuditActor,
    companyId: string,
    planId: string,
    dto: RequestOptOutDto,
    ip?: string,
  ): Promise<AdminMembershipPlanDto> {
    return this.prisma
      .$transaction(async (tx) => {
        const plan = await this.findPlan(tx, planId);
        const offer = await tx.companyMembershipOffer.findUnique({
          where: { companyId_planId: { companyId, planId } },
        });
        if (!offer) {
          throw new DomainError(
            ErrorCode.NotFound,
            'Your company has not opted in to this plan',
          );
        }
        if (!canRequestOptOut(offerState(offer))) {
          throw stateError('Your company has already left this plan');
        }
        const open = await tx.membershipOptOutRequest.findFirst({
          where: { offerId: offer.id, status: 'PENDING' },
          select: { id: true },
        });
        if (open) {
          throw stateError(
            'An opt-out request for this plan is already waiting for the super admin',
          );
        }
        const request = await tx.membershipOptOutRequest.create({
          data: {
            companyId,
            offerId: offer.id,
            requestedBy: actor.id,
            reason: dto.reason || null,
          },
        });
        await this.audit.record(tx, {
          actor,
          companyId,
          module: 'memberships',
          action: 'membership_opt_out.requested',
          entityType: 'membership_opt_out_request',
          entityId: request.id,
          after: { planId, reason: request.reason },
          ip,
        });
        return this.view(tx, companyId, plan);
      })
      .catch((error: unknown) => {
        // Two requests racing past the check hit the one-pending-per-offer index.
        if ((error as { code?: string })?.code === 'P2002') {
          throw stateError(
            'An opt-out request for this plan is already waiting for the super admin',
          );
        }
        throw error;
      });
  }

  private async findPlan(tx: Prisma.TransactionClient, planId: string) {
    const plan = await tx.membershipPlan.findUnique({ where: { id: planId } });
    if (!plan) {
      throw new DomainError(ErrorCode.NotFound, 'Membership plan not found');
    }
    return plan;
  }

  private async view(
    tx: Prisma.TransactionClient,
    companyId: string,
    plan: Awaited<ReturnType<MembershipOfferService['findPlan']>>,
  ): Promise<AdminMembershipPlanDto> {
    const offer = await tx.companyMembershipOffer.findUnique({
      where: { companyId_planId: { companyId, planId: plan.id } },
    });
    const request = offer
      ? await tx.membershipOptOutRequest.findFirst({
          where: { offerId: offer.id },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    return toAdminPlanDto(plan, offer, request);
  }

  private record(
    tx: Prisma.TransactionClient,
    actor: AuditActor,
    companyId: string,
    offerId: string,
    verb: string,
    ip: string | undefined,
    facts: { before?: Prisma.InputJsonValue; after?: Prisma.InputJsonValue },
  ) {
    return this.audit.record(tx, {
      actor,
      companyId,
      module: 'memberships',
      action: `membership_offer.${verb}`,
      entityType: 'membership_offer',
      entityId: offerId,
      ...facts,
      ip,
    });
  }
}
