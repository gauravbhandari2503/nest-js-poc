import { Injectable } from '@nestjs/common';
import {
  buildPage,
  keysetOrderBy,
  keysetWhere,
  type Page,
  pageQueryLimit,
} from '../../../common/utils/pagination/index.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type {
  ListClientRefundRequestsQueryDto,
  RefundRequestDto,
} from '../dto/refund.dto.js';
import {
  REFUND_REQUEST_INCLUDE,
  toRefundRequestDto,
} from '../dto/refund.mapper.js';

/** A customer's own refund requests, newest first. */
@Injectable()
export class ClientRefundQueries {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    customerId: string,
    query: ListClientRefundRequestsQueryDto,
  ): Promise<Page<RefundRequestDto>> {
    const rows = await this.prisma.refundRequest.findMany({
      where: {
        AND: [
          { requestedBy: customerId },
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
      include: REFUND_REQUEST_INCLUDE,
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.createdAt.toISOString(),
      id: row.id,
    }));
    return { items: page.items.map(toRefundRequestDto), page: page.page };
  }
}
