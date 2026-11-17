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
  ListOptOutRequestsQueryDto,
  PlatformOptOutRequestDto,
} from '../dto/membership-opt-out.dto.js';
import type {
  ListMembershipPlansQueryDto,
  MembershipPlanDto,
} from '../dto/membership-plan.dto.js';
import { toPlanDto } from '../dto/membership.mapper.js';

/** Membership plans and opt-out requests across every company, for the super admin. */
@Injectable()
export class PlatformMembershipQueries {
  constructor(private readonly prisma: PrismaService) {}

  async plans(
    query: ListMembershipPlansQueryDto,
  ): Promise<Page<MembershipPlanDto>> {
    const rows = await this.prisma.membershipPlan.findMany({
      where: {
        AND: [
          query.isActive === undefined ? {} : { isActive: query.isActive },
          query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {},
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
    return { items: page.items.map(toPlanDto), page: page.page };
  }

  async plan(id: string): Promise<MembershipPlanDto> {
    const plan = await this.prisma.membershipPlan.findUnique({ where: { id } });
    if (!plan) {
      throw new DomainError(ErrorCode.NotFound, 'Membership plan not found');
    }
    return toPlanDto(plan);
  }

  /** Newest first. The usual view is `status=PENDING`: what is waiting for a decision. */
  async optOutRequests(
    query: ListOptOutRequestsQueryDto,
  ): Promise<Page<PlatformOptOutRequestDto>> {
    const rows = await this.prisma.membershipOptOutRequest.findMany({
      where: {
        AND: [
          query.status ? { status: query.status } : {},
          query.companyId ? { companyId: query.companyId } : {},
          keysetWhere(
            'createdAt',
            query.decodedCursor(),
            'desc',
            (value) => new Date(value),
          ),
        ],
      },
      orderBy: keysetOrderBy('createdAt', 'desc'),
      take: pageQueryLimit(query.limit),
      include: {
        company: { select: { id: true, name: true } },
        offer: {
          select: {
            id: true,
            price: true,
            plan: { select: { id: true, name: true } },
          },
        },
      },
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.createdAt.toISOString(),
      id: row.id,
    }));

    const members = await this.prisma.customerMembership.groupBy({
      by: ['offerId'],
      where: {
        offerId: { in: page.items.map((row) => row.offerId) },
        status: 'ACTIVE',
        endsAt: { gt: new Date() },
      },
      _count: { _all: true },
    });
    const activeByOffer = new Map(
      members.map((m) => [m.offerId, m._count._all]),
    );

    return {
      items: page.items.map((row) => ({
        id: row.id,
        status: row.status,
        company: row.company,
        plan: row.offer.plan,
        offerPrice: row.offer.price,
        activeMembers: activeByOffer.get(row.offerId) ?? 0,
        reason: row.reason,
        decisionNote: row.decisionNote,
        createdAt: row.createdAt,
        decidedAt: row.decidedAt,
      })),
      page: page.page,
    };
  }
}
