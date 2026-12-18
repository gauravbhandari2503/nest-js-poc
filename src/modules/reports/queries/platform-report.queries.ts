import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { resolvePeriod } from '../domain/report-period.js';
import type {
  PlatformSalesReportDto,
  PlatformSalesReportQueryDto,
} from '../dto/report.dto.js';
import {
  bucketOf,
  commissionOf,
  MEASURES,
  type MeasureRow,
  salesCte,
  toNumber,
  totalsOf,
} from './sales-sql.js';

/** Sales across all companies (or one) with what the platform earns on them. Super admin only. */
@Injectable()
export class PlatformReportQueries {
  constructor(private readonly prisma: PrismaService) {}

  async sales(
    query: PlatformSalesReportQueryDto,
  ): Promise<PlatformSalesReportDto> {
    const period = resolvePeriod(query.from, query.to, new Date());
    if (query.companyId) {
      const company = await this.prisma.company.findUnique({
        where: { id: query.companyId },
        select: { id: true },
      });
      if (!company)
        throw new DomainError(ErrorCode.NotFound, 'Company not found');
    }
    const cte = salesCte({ companyId: query.companyId }, period);
    const membershipFilter = query.companyId
      ? Prisma.sql`AND cm.company_id = ${query.companyId}::uuid`
      : Prisma.empty;

    const [totals, byDay, byCompany, memberships] = await Promise.all([
      this.prisma.$queryRaw<MeasureRow[]>(
        Prisma.sql`${cte} SELECT ${MEASURES} FROM scoped`,
      ),
      this.prisma.$queryRaw<(MeasureRow & { day: Date })[]>(
        Prisma.sql`${cte} SELECT day, ${MEASURES} FROM scoped GROUP BY day ORDER BY day`,
      ),
      this.prisma.$queryRaw<
        (MeasureRow & { company_id: string; company_name: string })[]
      >(
        Prisma.sql`${cte} SELECT company_id, company_name, ${MEASURES} FROM scoped
                   GROUP BY company_id, company_name ORDER BY SUM(paid_amount) DESC, company_name, company_id`,
      ),
      // Memberships count when they became active; their commission is income at once.
      this.prisma.$queryRaw<
        { sold: bigint; sales: bigint; tax: bigint; commission: bigint }[]
      >(Prisma.sql`
        SELECT
          count(*)::bigint AS sold,
          COALESCE(SUM(cm.price_paid), 0)::bigint AS sales,
          COALESCE(SUM(cm.tax_amount), 0)::bigint AS tax,
          COALESCE(SUM((SELECT COALESCE(SUM(le.amount), 0) FROM ledger_entries le
                        WHERE le.customer_membership_id = cm.id
                          AND le.entry_type = 'MEMBERSHIP_COMMISSION')), 0)::bigint AS commission
        FROM customer_memberships cm
        WHERE cm.status = 'ACTIVE'
          AND cm.price_paid > 0
          AND cm.starts_at >= ${period.start}
          AND cm.starts_at < ${period.end}
          ${membershipFilter}`),
    ]);

    const m = memberships[0]!;
    return {
      period: { from: period.from, to: period.to },
      companyId: query.companyId ?? null,
      totals: { ...totalsOf(totals[0]!), ...commissionOf(totals[0]!) },
      byDay: byDay.map((row) => ({
        date: row.day.toISOString().slice(0, 10),
        ...bucketOf(row),
      })),
      byCompany: byCompany.map((row) => ({
        company: { id: row.company_id, name: row.company_name },
        ...bucketOf(row),
        ...commissionOf(row),
      })),
      memberships: {
        sold: toNumber(m.sold),
        sales: toNumber(m.sales),
        taxCollected: toNumber(m.tax),
        commission: toNumber(m.commission),
      },
    };
  }
}
