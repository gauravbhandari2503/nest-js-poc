import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { SeatMapDto, SeatMapSeatDto } from '../dto/booking.dto.js';

/** The live seat map of a show for customers: what can be picked right now. */
@Injectable()
export class SeatMapQueries {
  constructor(private readonly prisma: PrismaService) {}

  async get(showId: string): Promise<SeatMapDto> {
    const now = new Date();
    const show = await this.prisma.show.findFirst({
      where: {
        id: showId,
        screen: {
          deletedAt: null,
          theater: { deletedAt: null, company: { status: 'ACTIVE' } },
        },
      },
      include: {
        prices: { include: { seatCategory: true } },
        screen: {
          select: {
            seats: {
              where: { isActive: true },
              orderBy: [{ rowLabel: 'asc' }, { colIndex: 'asc' }],
            },
          },
        },
      },
    });
    if (!show) throw new DomainError(ErrorCode.NotFound, 'Show not found');

    // A hold past its deadline counts as free even if the sweeper has not run yet.
    const taken = await this.prisma.bookingSeat.findMany({
      where: {
        showId,
        OR: [{ status: 'SOLD' }, { status: 'HELD', heldUntil: { gt: now } }],
      },
      select: { seatId: true, status: true },
    });
    const statusOf = new Map(taken.map((t) => [t.seatId, t.status]));
    const priceOf = new Map(
      show.prices.map((p) => [p.seatCategoryId, p.price]),
    );

    const rows = new Map<string, SeatMapSeatDto[]>();
    for (const seat of show.screen.seats) {
      const state = statusOf.get(seat.id);
      const list = rows.get(seat.rowLabel) ?? [];
      list.push({
        id: seat.id,
        label: `${seat.rowLabel}${seat.seatNumber}`,
        number: seat.seatNumber,
        col: seat.colIndex,
        seatCategoryId: seat.seatCategoryId,
        price: priceOf.get(seat.seatCategoryId) ?? null,
        status:
          state === 'SOLD' ? 'SOLD' : state === 'HELD' ? 'HELD' : 'AVAILABLE',
      });
      rows.set(seat.rowLabel, list);
    }

    return {
      showId,
      bookable: show.status === 'SCHEDULED' && show.startsAt > now,
      categories: [...show.prices]
        .sort(
          (a, b) =>
            a.seatCategory.sortOrder - b.seatCategory.sortOrder ||
            a.seatCategory.name.localeCompare(b.seatCategory.name),
        )
        .map((p) => ({
          id: p.seatCategoryId,
          name: p.seatCategory.name,
          price: p.price,
          sortOrder: p.seatCategory.sortOrder,
        })),
      rows: [...rows].map(([label, seats]) => ({ label, seats })),
    };
  }
}
