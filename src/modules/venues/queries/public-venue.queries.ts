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
  ListPublicTheatersQueryDto,
  PublicTheaterDto,
} from '../dto/public-venue.dto.js';

/** Theaters for customers (no login): live theaters of companies that are still active. */
@Injectable()
export class PublicVenueQueries {
  constructor(private readonly prisma: PrismaService) {}

  async theaters(
    query: ListPublicTheatersQueryDto,
  ): Promise<Page<PublicTheaterDto>> {
    const rows = await this.prisma.theater.findMany({
      where: {
        AND: [
          {
            cityId: query.cityId,
            deletedAt: null,
            company: { status: 'ACTIVE' },
            city: { isActive: true },
          },
          keysetWhere('name', query.decodedCursor(), 'asc'),
        ],
      },
      orderBy: keysetOrderBy('name', 'asc'),
      take: pageQueryLimit(query.limit),
      select: {
        id: true,
        name: true,
        address: true,
        pincode: true,
        cityId: true,
        company: { select: { id: true, name: true } },
      },
    });
    return buildPage(rows, query.limit, (row) => ({
      sortKey: row.name,
      id: row.id,
    }));
  }
}
