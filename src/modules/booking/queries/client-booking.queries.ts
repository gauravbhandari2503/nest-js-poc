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
import type { BookingDto, ListBookingsQueryDto } from '../dto/booking.dto.js';
import { BOOKING_INCLUDE, toBookingDto } from '../dto/booking.mapper.js';

/** A customer's own bookings. Someone else's id is a 404. */
@Injectable()
export class ClientBookingQueries {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    customerId: string,
    query: ListBookingsQueryDto,
  ): Promise<Page<BookingDto>> {
    const now = new Date();
    const rows = await this.prisma.booking.findMany({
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
      include: BOOKING_INCLUDE,
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.createdAt.toISOString(),
      id: row.id,
    }));
    return {
      items: page.items.map((row) => toBookingDto(row, now)),
      page: page.page,
    };
  }

  async get(customerId: string, id: string): Promise<BookingDto> {
    const row = await this.prisma.booking.findFirst({
      where: { id, customerId },
      include: BOOKING_INCLUDE,
    });
    if (!row) throw new DomainError(ErrorCode.NotFound, 'Booking not found');
    return toBookingDto(row, new Date());
  }
}
