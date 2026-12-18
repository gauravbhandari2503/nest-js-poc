import { Injectable } from '@nestjs/common';
import {
  buildPage,
  keysetOrderBy,
  keysetWhere,
  type Page,
  pageQueryLimit,
} from '../../../common/utils/pagination/index.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { ListPaymentsQueryDto, PaymentDto } from '../dto/payment.dto.js';

/** A customer's payment history, newest first. */
@Injectable()
export class ClientPaymentQueries {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    customerId: string,
    query: ListPaymentsQueryDto,
  ): Promise<Page<PaymentDto>> {
    const rows = await this.prisma.payment.findMany({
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
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.createdAt.toISOString(),
      id: row.id,
    }));
    return {
      items: page.items.map((p) => ({
        id: p.id,
        kind: p.kind,
        bookingId: p.bookingId,
        customerMembershipId: p.customerMembershipId,
        amount: p.amount,
        currency: p.currency,
        status: p.status,
        createdAt: p.createdAt,
      })),
      page: page.page,
    };
  }
}
