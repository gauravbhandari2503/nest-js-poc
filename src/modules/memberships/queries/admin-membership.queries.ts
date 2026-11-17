import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import {
  buildPage,
  keysetOrderBy,
  keysetWhere,
  type Page,
  pageQueryLimit,
} from '../../../common/utils/pagination/index.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type {
  AdminMembershipPlanDto,
  ListAdminMembershipPlansQueryDto,
} from '../dto/membership-offer.dto.js';
import { toAdminPlanDto } from '../dto/membership.mapper.js';

/** The platform's plans as one company sees them. Always filtered by `companyId`. */
@Injectable()
export class AdminMembershipQueries {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Every plan the company can opt in to (active ones) plus every plan it already has an
   * offer on, even one the super admin has since retired.
   */
  async list(
    companyId: string,
    query: ListAdminMembershipPlansQueryDto,
  ): Promise<Page<AdminMembershipPlanDto>> {
    const rows = await this.prisma.membershipPlan.findMany({
      where: {
        AND: [
          { OR: [{ isActive: true }, { offers: { some: { companyId } } }] },
          keysetWhere('name', query.decodedCursor(), 'asc'),
        ],
      },
      orderBy: keysetOrderBy('name', 'asc'),
      take: pageQueryLimit(query.limit),
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.name,
      id: row.id,
    }));
    return {
      items: await this.withOffers(companyId, page.items),
      page: page.page,
    };
  }

  async get(
    companyId: string,
    planId: string,
  ): Promise<AdminMembershipPlanDto> {
    const plan = await this.prisma.membershipPlan.findUnique({
      where: { id: planId },
    });
    if (!plan) {
      throw new DomainError(ErrorCode.NotFound, 'Membership plan not found');
    }
    const [item] = await this.withOffers(companyId, [plan]);
    if (!item?.offer && !plan.isActive) {
      throw new DomainError(ErrorCode.NotFound, 'Membership plan not found');
    }
    return item!;
  }

  private async withOffers(
    companyId: string,
    plans: Awaited<ReturnType<PrismaService['membershipPlan']['findMany']>>,
  ): Promise<AdminMembershipPlanDto[]> {
    const offers = await this.prisma.companyMembershipOffer.findMany({
      where: { companyId, planId: { in: plans.map((p) => p.id) } },
    });
    const requests = await this.prisma.membershipOptOutRequest.findMany({
      where: { companyId, offerId: { in: offers.map((o) => o.id) } },
      orderBy: { createdAt: 'desc' },
    });
    const offerByPlan = new Map(offers.map((o) => [o.planId, o]));
    const latestByOffer = new Map<string, (typeof requests)[number]>();
    for (const request of requests) {
      if (!latestByOffer.has(request.offerId)) {
        latestByOffer.set(request.offerId, request);
      }
    }
    return plans.map((plan) => {
      const offer = offerByPlan.get(plan.id) ?? null;
      return toAdminPlanDto(
        plan,
        offer,
        offer ? (latestByOffer.get(offer.id) ?? null) : null,
      );
    });
  }
}
