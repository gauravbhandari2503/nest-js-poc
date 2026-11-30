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
import { TheaterScopeService } from '../../rbac/index.js';
import type {
  ListPlatformBookingsQueryDto,
  ListStaffBookingsQueryDto,
  PlatformBookingDto,
  StaffBookingDto,
} from '../dto/staff-booking.dto.js';
import {
  STAFF_BOOKING_INCLUDE,
  toPlatformBookingDto,
  toStaffBookingDto,
} from '../dto/staff-booking.mapper.js';

type Caller = { id: string; kind: 'STAFF' | 'SUPER_ADMIN' | 'CLIENT' };

const notFound = () => new DomainError(ErrorCode.NotFound, 'Booking not found');

/** Unpaid and expired bookings are noise for the people running a theater, so they are opt-in. */
const statusFilter = (
  status: ListStaffBookingsQueryDto['status'],
): Prisma.BookingWhereInput =>
  status
    ? { status }
    : { status: { in: ['CONFIRMED', 'COMPLETED', 'CANCELLED'] } };

/**
 * Bookings for the people who run things. Company staff see their company's bookings
 * inside their theater scope, without commission; the super admin sees every company's
 * with the commission earned on each.
 */
@Injectable()
export class StaffBookingQueries {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scopes: TheaterScopeService,
  ) {}

  async listForCompany(
    caller: Caller,
    companyId: string,
    query: ListStaffBookingsQueryDto,
  ): Promise<Page<StaffBookingDto>> {
    const scope = await this.scopes.forActor(caller, companyId);
    const page = await this.page(
      {
        companyId,
        ...statusFilter(query.status),
        ...(query.showId ? { showId: query.showId } : {}),
        ...(scope.all
          ? {}
          : { show: { screen: { theaterId: { in: [...scope.theaterIds] } } } }),
      },
      query,
    );
    const now = new Date();
    return {
      items: page.items.map((row) => toStaffBookingDto(row, now)),
      page: page.page,
    };
  }

  async getForCompany(
    caller: Caller,
    companyId: string,
    id: string,
  ): Promise<StaffBookingDto> {
    const scope = await this.scopes.forActor(caller, companyId);
    const row = await this.prisma.booking.findFirst({
      where: {
        id,
        companyId,
        ...(scope.all
          ? {}
          : { show: { screen: { theaterId: { in: [...scope.theaterIds] } } } }),
      },
      include: STAFF_BOOKING_INCLUDE,
    });
    if (!row) throw notFound();
    return toStaffBookingDto(row, new Date());
  }

  async listForPlatform(
    query: ListPlatformBookingsQueryDto,
  ): Promise<Page<PlatformBookingDto>> {
    const page = await this.page(
      {
        ...statusFilter(query.status),
        ...(query.companyId ? { companyId: query.companyId } : {}),
        ...(query.showId ? { showId: query.showId } : {}),
      },
      query,
    );
    const now = new Date();
    return {
      items: page.items.map((row) => toPlatformBookingDto(row, now)),
      page: page.page,
    };
  }

  async getForPlatform(id: string): Promise<PlatformBookingDto> {
    const row = await this.prisma.booking.findUnique({
      where: { id },
      include: STAFF_BOOKING_INCLUDE,
    });
    if (!row) throw notFound();
    return toPlatformBookingDto(row, new Date());
  }

  private async page(
    where: Prisma.BookingWhereInput,
    query: ListStaffBookingsQueryDto,
  ) {
    const rows = await this.prisma.booking.findMany({
      where: {
        AND: [
          where,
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
      include: STAFF_BOOKING_INCLUDE,
    });
    return buildPage(rows, query.limit, (row) => ({
      sortKey: row.createdAt.toISOString(),
      id: row.id,
    }));
  }
}
