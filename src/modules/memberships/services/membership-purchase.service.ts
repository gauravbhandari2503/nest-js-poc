import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { applyBps } from '../../../common/utils/money/index.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { PaymentService } from '../../payments/index.js';
import { PricingService } from '../../pricing/index.js';
import { isInForce, isPurchaseInProgress } from '../domain/membership-rules.js';
import type { CustomerMembershipDto } from '../dto/customer-membership.dto.js';
import {
  MEMBERSHIP_INCLUDE,
  toCustomerMembershipDto,
} from '../dto/customer-membership.mapper.js';
import { offerState } from '../domain/offer-state.js';
import { MembershipActivationService } from './membership-activation.service.js';

/**
 * Buying a company's membership. The customer pays the company's price plus membership tax;
 * the plan's discount, length and the company's commission rate are copied onto the
 * membership, so later edits never change what was bought. The membership turns `ACTIVE`
 * when the payment settles (`MembershipActivationService`).
 */
@Injectable()
export class MembershipPurchaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: PricingService,
    private readonly payments: PaymentService,
    private readonly activation: MembershipActivationService,
  ) {}

  async purchase(
    customerId: string,
    offerId: string,
  ): Promise<CustomerMembershipDto> {
    const now = new Date();
    const created = await this.prisma.$transaction(async (tx) => {
      const offer = await tx.companyMembershipOffer.findFirst({
        where: { id: offerId, company: { status: 'ACTIVE' } },
        include: { plan: true, company: true },
      });
      // Switched off, terminated, or someone else's idea of an id: not for sale.
      if (!offer || offerState(offer) !== 'ACTIVE') {
        throw new DomainError(
          ErrorCode.NotFound,
          'This membership is not on sale',
        );
      }

      // One purchase at a time per customer and company: the check below would otherwise
      // pass for two requests made together.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`membership:${customerId}:${offer.companyId}`}))`;
      const mine = await tx.customerMembership.findMany({
        where: {
          customerId,
          companyId: offer.companyId,
          status: { in: ['ACTIVE', 'PENDING'] },
        },
      });
      if (mine.some((m) => isInForce(m, now))) {
        throw new DomainError(
          ErrorCode.MembershipAlreadyActive,
          'You already have an active membership with this company',
        );
      }
      const inProgress = mine.find((m) => isPurchaseInProgress(m, now));
      if (inProgress) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'You already have a membership payment in progress with this company',
          { membershipId: inProgress.id },
        );
      }
      // An unpaid attempt that ran out of time is let go; a late payment still activates it.
      await tx.customerMembership.updateMany({
        where: {
          customerId,
          companyId: offer.companyId,
          status: 'PENDING',
          id: { in: mine.map((m) => m.id) },
        },
        data: { status: 'FAILED' },
      });

      const rates = await this.pricing.ratesAt(now, tx);
      const taxAmount = applyBps(offer.price, rates.MEMBERSHIP);
      const membership = await tx.customerMembership.create({
        data: {
          customerId,
          companyId: offer.companyId,
          offerId: offer.id,
          durationDays: offer.plan.durationDays,
          discountBps: offer.plan.discountBps,
          pricePaid: offer.price,
          taxAmount,
          membershipCommissionBps: offer.company.membershipCommissionBps,
        },
      });
      return { id: membership.id, total: offer.price + taxAmount };
    });

    if (created.total === 0) {
      await this.activation.activateFree(created.id); // nothing to pay
    } else {
      try {
        await this.payments.initiateForMembership({
          customerMembershipId: created.id,
          customerId,
          amount: created.total,
          receipt: `MEM-${created.id.slice(-10).toUpperCase()}`,
        });
      } catch (error) {
        await this.prisma.customerMembership.updateMany({
          where: { id: created.id, status: 'PENDING' },
          data: { status: 'FAILED' },
        });
        throw error;
      }
    }

    const row = await this.prisma.customerMembership.findUniqueOrThrow({
      where: { id: created.id },
      include: MEMBERSHIP_INCLUDE,
    });
    return toCustomerMembershipDto(row, new Date());
  }
}
