import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { canAccessTheater, TheaterScopeService } from '../../rbac/index.js';
import { resolvePeriod } from '../domain/report-period.js';
import type {
  AdminSalesReportDto,
  AdminSalesReportQueryDto,
} from '../dto/report.dto.js';
import {
  bucketOf,
  MEASURES,
  type MeasureRow,
  salesCte,
  totalsOf,
} from './sales-sql.js';

type Caller = { id: string; kind: 'STAFF' | 'SUPER_ADMIN' | 'CLIENT' };

/** A company's sales. Always one company, always inside the caller's theaters, never any commission. */
@Injectable()
export class AdminReportQueries {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scopes: TheaterScopeService,
  ) {}

  async sales(
    caller: Caller,
    companyId: string,
    query: AdminSalesReportQueryDto,
  ): Promise<AdminSalesReportDto> {
    const period = resolvePeriod(query.from, query.to, new Date());
    const scope = await this.scopes.forActor(caller, companyId);

    if (query.theaterId) {
      const theater = await this.prisma.theater.findFirst({
        where: { id: query.theaterId, companyId },
        select: { id: true },
      });
      if (!theater || !canAccessTheater(scope, theater.id)) {
        throw new DomainError(ErrorCode.NotFound, 'Theater not found');
      }
    }
    const cte = salesCte(
      {
        companyId,
        theaterId: query.theaterId,
        ...(scope.all ? {} : { theaterIds: scope.theaterIds }),
      },
      period,
    );

    const [totals, byDay, byTheater, byMovie] = await Promise.all([
      this.prisma.$queryRaw<MeasureRow[]>(
        Prisma.sql`${cte} SELECT ${MEASURES} FROM scoped`,
      ),
      this.prisma.$queryRaw<(MeasureRow & { day: Date })[]>(
        Prisma.sql`${cte} SELECT day, ${MEASURES} FROM scoped GROUP BY day ORDER BY day`,
      ),
      this.prisma.$queryRaw<
        (MeasureRow & { theater_id: string; theater_name: string })[]
      >(
        Prisma.sql`${cte} SELECT theater_id, theater_name, ${MEASURES} FROM scoped
                   GROUP BY theater_id, theater_name ORDER BY SUM(paid_amount) DESC, theater_name, theater_id`,
      ),
      this.prisma.$queryRaw<
        (MeasureRow & { movie_id: string; movie_title: string })[]
      >(
        Prisma.sql`${cte} SELECT movie_id, movie_title, ${MEASURES} FROM scoped
                   GROUP BY movie_id, movie_title ORDER BY SUM(paid_amount) DESC, movie_title, movie_id`,
      ),
    ]);

    return {
      period: { from: period.from, to: period.to },
      theaterId: query.theaterId ?? null,
      totals: totalsOf(totals[0]!),
      byDay: byDay.map((row) => ({
        date: row.day.toISOString().slice(0, 10),
        ...bucketOf(row),
      })),
      byTheater: byTheater.map((row) => ({
        theater: { id: row.theater_id, name: row.theater_name },
        ...bucketOf(row),
      })),
      byMovie: byMovie.map((row) => ({
        movie: { id: row.movie_id, title: row.movie_title },
        ...bucketOf(row),
      })),
    };
  }
}
