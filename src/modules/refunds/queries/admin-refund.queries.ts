import { Injectable } from '@nestjs/common';
import {
  buildPage,
  keysetOrderBy,
  keysetWhere,
  type Page,
  pageQueryLimit,
} from '../../../common/utils/pagination/index.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { TheaterScopeService } from '../../rbac/index.js';
import type {
  AdminRefundRequestDto,
  ListAdminRefundRequestsQueryDto,
} from '../dto/refund.dto.js';
import {
  REFUND_REQUEST_INCLUDE,
  toAdminRefundRequestDto,
} from '../dto/refund.mapper.js';

/** The review queue: the company's refund requests for theaters the caller may act on. */
@Injectable()
export class AdminRefundQueries {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scopes: TheaterScopeService,
  ) {}

  async list(
    caller: { id: string; kind: 'STAFF' | 'SUPER_ADMIN' | 'CLIENT' },
    companyId: string,
    query: ListAdminRefundRequestsQueryDto,
  ): Promise<Page<AdminRefundRequestDto>> {
    const scope = await this.scopes.forActor(caller, companyId);
    const rows = await this.prisma.refundRequest.findMany({
      where: {
        AND: [
          {
            status: query.status ?? 'REQUESTED',
            booking: {
              companyId,
              ...(scope.all
                ? {}
                : {
                    show: {
                      screen: { theaterId: { in: [...scope.theaterIds] } },
                    },
                  }),
            },
          },
          // Oldest first for the waiting queue, so nobody is left at the bottom.
          keysetWhere(
            'createdAt',
            query.decodedCursor(),
            'asc',
            (v) => new Date(v),
          ),
        ],
      },
      orderBy: keysetOrderBy('createdAt', 'asc'),
      take: pageQueryLimit(query.limit),
      include: REFUND_REQUEST_INCLUDE,
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.createdAt.toISOString(),
      id: row.id,
    }));
    return { items: page.items.map(toAdminRefundRequestDto), page: page.page };
  }
}
