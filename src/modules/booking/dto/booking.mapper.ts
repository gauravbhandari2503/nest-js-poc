import type { Prisma } from '../../../generated/prisma/client.js';
import { effectiveStatus } from '../domain/hold.js';
import type { BookingDto } from './booking.dto.js';

export const BOOKING_INCLUDE = {
  show: {
    select: {
      id: true,
      startsAt: true,
      movie: { select: { title: true } },
      screen: {
        select: { name: true, theater: { select: { name: true } } },
      },
    },
  },
  seats: {
    where: { status: { in: ['HELD', 'SOLD'] } },
    include: {
      seat: { select: { rowLabel: true, seatNumber: true } },
      seatCategory: { select: { name: true } },
    },
  },
} satisfies Prisma.BookingInclude;

export type BookingRow = Prisma.BookingGetPayload<{
  include: typeof BOOKING_INCLUDE;
}>;

export const toBookingDto = (row: BookingRow, now: Date): BookingDto => ({
  id: row.id,
  reference: row.reference,
  status: effectiveStatus(row.status, row.heldUntil, now),
  heldUntil: row.heldUntil,
  show: {
    id: row.show.id,
    startsAt: row.show.startsAt,
    movieTitle: row.show.movie.title,
    theaterName: row.show.screen.theater.name,
    screenName: row.show.screen.name,
  },
  seats: [...row.seats]
    .sort(
      (a, b) =>
        a.seat.rowLabel.localeCompare(b.seat.rowLabel) ||
        a.seat.seatNumber - b.seat.seatNumber,
    )
    .map((s) => ({
      seatId: s.seatId,
      label: `${s.seat.rowLabel}${s.seat.seatNumber}`,
      seatCategoryId: s.seatCategoryId,
      seatCategoryName: s.seatCategory.name,
      unitPrice: s.unitPrice,
      discountAmount: s.discountAmount,
      taxAmount: s.taxAmount,
    })),
  seatsSubtotal: row.seatsSubtotal,
  discountAmount: row.discountAmount,
  foodSubtotal: row.foodSubtotal,
  taxAmount: row.taxAmount,
  totalAmount: row.totalAmount,
  createdAt: row.createdAt,
});
