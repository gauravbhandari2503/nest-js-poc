import { Injectable } from '@nestjs/common';
import {
  buildPage,
  keysetOrderBy,
  keysetWhere,
  type Page,
  pageQueryLimit,
} from '../../../common/utils/pagination/index.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { rateInForce, TAX_ITEM_TYPES } from '../domain/tax-rate.js';
import type { ListTaxRatesQueryDto, TaxRateDto } from '../dto/tax-rate.dto.js';
import { toTaxRateDto } from '../dto/tax-rate.mapper.js';

/** Tax rate history for the super admin, newest start date first. */
@Injectable()
export class PlatformTaxQueries {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListTaxRatesQueryDto): Promise<Page<TaxRateDto>> {
    const now = new Date();
    const rows = await this.prisma.taxRate.findMany({
      where: {
        AND: [
          query.itemType ? { itemType: query.itemType } : {},
          keysetWhere(
            'effectiveFrom',
            query.decodedCursor(),
            'desc',
            (value) => new Date(value),
          ),
        ],
      },
      orderBy: keysetOrderBy('effectiveFrom', 'desc'),
      take: pageQueryLimit(query.limit),
    });

    // "Current" depends on every row of the type, not just this page.
    const all = await this.prisma.taxRate.findMany({
      where: { effectiveFrom: { lte: now } },
      select: { id: true, itemType: true, rateBps: true, effectiveFrom: true },
    });
    const currentIds = new Set(
      TAX_ITEM_TYPES.map((type) => rateInForce(all, type, now)?.id),
    );

    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.effectiveFrom.toISOString(),
      id: row.id,
    }));
    return {
      items: page.items.map((row) => toTaxRateDto(row, currentIds.has(row.id))),
      page: page.page,
    };
  }
}
