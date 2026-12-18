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
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type {
  CompanyBalanceDto,
  CompanyPayoutBalanceDto,
  LedgerEntryDto,
  ListLedgerEntriesQueryDto,
  ListSettlementsQueryDto,
  SettlementDto,
} from '../dto/ledger.dto.js';
import {
  ENTRY_INCLUDE,
  SETTLEMENT_INCLUDE,
  toLedgerEntryDto,
  toSettlementDto,
} from '../dto/ledger.mapper.js';

/**
 * Reads the books. The platform side can look at any company; the company side
 * (`forCompany`) is always given the caller's own `companyId`.
 */
@Injectable()
export class LedgerQueries {
  constructor(private readonly prisma: PrismaService) {}

  async balance(companyId: string): Promise<CompanyBalanceDto> {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true, name: true },
    });
    if (!company)
      throw new DomainError(ErrorCode.NotFound, 'Company not found');

    const [payable, income, pending, settled, last] = await Promise.all([
      this.prisma.ledgerEntry.aggregate({
        where: { companyId, account: 'COMPANY_PAYABLE' },
        _sum: { amount: true },
      }),
      this.prisma.ledgerEntry.aggregate({
        where: { companyId, account: 'PLATFORM_INCOME' },
        _sum: { amount: true },
      }),
      this.prisma.booking.aggregate({
        where: { companyId, status: 'CONFIRMED' },
        _sum: { paidAmount: true, refundedAmount: true },
      }),
      this.prisma.settlement.aggregate({
        where: { companyId },
        _sum: { amount: true },
      }),
      this.prisma.settlement.findFirst({
        where: { companyId },
        orderBy: { paidAt: 'desc' },
        select: { paidAt: true },
      }),
    ]);
    return {
      company,
      payable: payable._sum.amount ?? 0,
      pendingNotYetEarned:
        (pending._sum.paidAmount ?? 0) - (pending._sum.refundedAmount ?? 0),
      platformIncome: income._sum.amount ?? 0,
      settledTotal: settled._sum.amount ?? 0,
      lastSettlementAt: last?.paidAt ?? null,
    };
  }

  /** What the company sees: the balance without the platform's income from it. */
  async payoutBalance(companyId: string): Promise<CompanyPayoutBalanceDto> {
    const { payable, pendingNotYetEarned, settledTotal, lastSettlementAt } =
      await this.balance(companyId);
    return { payable, pendingNotYetEarned, settledTotal, lastSettlementAt };
  }

  async settlements(
    query: ListSettlementsQueryDto,
    forCompany?: string,
  ): Promise<Page<SettlementDto>> {
    const companyId = forCompany ?? query.companyId;
    const rows = await this.prisma.settlement.findMany({
      where: {
        AND: [
          companyId ? { companyId } : {},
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
      include: SETTLEMENT_INCLUDE,
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.createdAt.toISOString(),
      id: row.id,
    }));
    return { items: page.items.map(toSettlementDto), page: page.page };
  }

  async entries(
    query: ListLedgerEntriesQueryDto,
  ): Promise<Page<LedgerEntryDto>> {
    const filters: Prisma.LedgerEntryWhereInput[] = [
      query.companyId ? { companyId: query.companyId } : {},
      query.account ? { account: query.account } : {},
      query.entryType ? { entryType: query.entryType } : {},
      query.bookingId ? { bookingId: query.bookingId } : {},
      query.from ? { createdAt: { gte: new Date(query.from) } } : {},
      query.to ? { createdAt: { lt: new Date(query.to) } } : {},
      keysetWhere(
        'createdAt',
        query.decodedCursor(),
        'desc',
        (v) => new Date(v),
      ),
    ];
    const rows = await this.prisma.ledgerEntry.findMany({
      where: { AND: filters },
      orderBy: keysetOrderBy('createdAt', 'desc'),
      take: pageQueryLimit(query.limit),
      include: ENTRY_INCLUDE,
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.createdAt.toISOString(),
      id: row.id,
    }));
    return { items: page.items.map(toLedgerEntryDto), page: page.page };
  }
}
