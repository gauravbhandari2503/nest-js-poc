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
  payments: { orderBy: { createdAt: 'desc' }, take: 1 },
  foodLines: { orderBy: [{ slot: 'asc' }, { name: 'asc' }] },
  customerMembership: {
    select: {
      id: true,
      offer: { select: { plan: { select: { name: true } } } },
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
  membership: row.customerMembership
    ? {
        id: row.customerMembership.id,
        planName: row.customerMembership.offer.plan.name,
        discountBps: row.discountBps,
      }
    : null,
  food: row.foodLines.map((line) => ({
    foodItemId: line.foodItemId,
    name: line.name,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    slot: line.slot,
    taxAmount: line.taxAmount,
  })),
  payment: row.payments[0]
    ? {
        id: row.payments[0].id,
        provider: row.payments[0].provider,
        orderId: row.payments[0].providerRef,
        amount: row.payments[0].amount,
        currency: row.payments[0].currency,
        status: row.payments[0].status,
      }
    : null,
  seatsSubtotal: row.seatsSubtotal,
  discountAmount: row.discountAmount,
  foodSubtotal: row.foodSubtotal,
  taxAmount: row.taxAmount,
  totalAmount: row.totalAmount,
  createdAt: row.createdAt,
});
