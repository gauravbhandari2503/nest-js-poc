import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { applyBps } from '../../../common/utils/money/index.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { PricingService } from '../../pricing/index.js';
import type { PublicMembershipOffersDto } from '../dto/customer-membership.dto.js';

/** The plans a company sells right now. A suspended company sells nothing and is a 404. */
@Injectable()
export class PublicMembershipQueries {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: PricingService,
  ) {}

  async offers(companyId: string): Promise<PublicMembershipOffersDto> {
    const company = await this.prisma.company.findFirst({
      where: { id: companyId, status: 'ACTIVE' },
      select: { id: true, name: true },
    });
    if (!company)
      throw new DomainError(ErrorCode.NotFound, 'Company not found');

    const [offers, rates] = await Promise.all([
      this.prisma.companyMembershipOffer.findMany({
        where: { companyId, isActive: true, terminatedAt: null },
        include: { plan: true },
        orderBy: [{ price: 'asc' }, { id: 'asc' }],
      }),
      this.pricing.ratesAt(new Date()),
    ]);
    return {
      company,
      offers: offers.map((offer) => {
        const taxAmount = applyBps(offer.price, rates.MEMBERSHIP);
        return {
          offerId: offer.id,
          plan: {
            id: offer.plan.id,
            name: offer.plan.name,
            durationDays: offer.plan.durationDays,
            discountBps: offer.plan.discountBps,
            benefits: offer.plan.benefits,
          },
          price: offer.price,
          taxAmount,
          totalAmount: offer.price + taxAmount,
        };
      }),
    };
  }
}
