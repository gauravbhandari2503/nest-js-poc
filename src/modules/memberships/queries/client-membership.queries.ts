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
  CustomerMembershipDto,
  ListMyMembershipsQueryDto,
  MembershipInvoiceDto,
} from '../dto/customer-membership.dto.js';
import {
  MEMBERSHIP_INCLUDE,
  toCustomerMembershipDto,
} from '../dto/customer-membership.mapper.js';

/** A customer's own memberships. Someone else's id is a 404. */
@Injectable()
export class ClientMembershipQueries {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    customerId: string,
    query: ListMyMembershipsQueryDto,
  ): Promise<Page<CustomerMembershipDto>> {
    const now = new Date();
    const rows = await this.prisma.customerMembership.findMany({
      where: {
        AND: [
          { customerId },
          keysetWhere(
            'createdAt',
            query.decodedCursor(),
            'desc',
            (v) => new Date(v),
          ),
        ],
      },
      orderBy: keysetOrderBy('createdAt', 'desc'),
      take: pageQueryLimit(query.limit),
      include: MEMBERSHIP_INCLUDE,
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.createdAt.toISOString(),
      id: row.id,
    }));
    return {
      items: page.items.map((row) => toCustomerMembershipDto(row, now)),
      page: page.page,
    };
  }

  async get(customerId: string, id: string): Promise<CustomerMembershipDto> {
    const row = await this.prisma.customerMembership.findFirst({
      where: { id, customerId },
      include: MEMBERSHIP_INCLUDE,
    });
    if (!row) throw new DomainError(ErrorCode.NotFound, 'Membership not found');
    return toCustomerMembershipDto(row, new Date());
  }

  /** Exists once the membership is paid. */
  async invoice(customerId: string, id: string): Promise<MembershipInvoiceDto> {
    const invoice = await this.prisma.invoice.findFirst({
      where: { customerMembership: { id, customerId } },
      include: {
        customerMembership: {
          include: {
            customer: { select: { fullName: true, email: true } },
            company: { select: { name: true } },
            offer: { select: { plan: { select: { name: true } } } },
          },
        },
      },
    });
    const m = invoice?.customerMembership;
    if (!invoice || !m) {
      throw new DomainError(ErrorCode.NotFound, 'Invoice not found');
    }
    return {
      number: invoice.number,
      issuedAt: invoice.issuedAt,
      company: { name: m.company.name },
      customer: m.customer,
      plan: { name: m.offer.plan.name, durationDays: m.durationDays },
      startsAt: m.startsAt,
      endsAt: m.endsAt,
      price: m.pricePaid,
      taxAmount: m.taxAmount,
      totalAmount: m.pricePaid + m.taxAmount,
    };
  }
}
