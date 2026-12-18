import type { Prisma } from '../../../generated/prisma/client.js';
import { applyBps } from '../../../common/utils/money/index.js';
import { effectiveStatus } from '../domain/hold.js';
import type {
  PlatformBookingDto,
  StaffBookingDto,
} from './staff-booking.dto.js';

export const STAFF_BOOKING_INCLUDE = {
  customer: { select: { fullName: true, email: true } },
  show: {
    select: {
      id: true,
      startsAt: true,
      movie: { select: { title: true } },
      screen: {
        select: {
          name: true,
          theater: {
            select: {
              name: true,
              company: { select: { id: true, name: true } },
            },
          },
        },
      },
    },
  },
  seats: {
    where: { status: { in: ['HELD', 'SOLD'] } },
    include: { seat: { select: { rowLabel: true, seatNumber: true } } },
  },
  foodLines: { orderBy: [{ slot: 'asc' }, { name: 'asc' }] },
} satisfies Prisma.BookingInclude;

export type StaffBookingRow = Prisma.BookingGetPayload<{
  include: typeof STAFF_BOOKING_INCLUDE;
}>;

export const toStaffBookingDto = (
  row: StaffBookingRow,
  now: Date,
): StaffBookingDto => ({
  id: row.id,
  reference: row.reference,
  status: effectiveStatus(row.status, row.heldUntil, now),
  customer: { fullName: row.customer.fullName },
  show: {
    id: row.show.id,
    startsAt: row.show.startsAt,
    movieTitle: row.show.movie.title,
    theaterName: row.show.screen.theater.name,
    screenName: row.show.screen.name,
  },
  seats: row.seats.map((s) => `${s.seat.rowLabel}${s.seat.seatNumber}`).sort(),
  food: row.foodLines.map((line) => ({
    name: line.name,
    quantity: line.quantity,
    slot: line.slot,
  })),
  seatsSubtotal: row.seatsSubtotal,
  discountAmount: row.discountAmount,
  foodSubtotal: row.foodSubtotal,
  taxAmount: row.taxAmount,
  totalAmount: row.totalAmount,
  paidAmount: row.paidAmount,
  refundedAmount: row.refundedAmount,
  createdAt: row.createdAt,
  confirmedAt: row.confirmedAt,
});

const earnsCommission = (status: string) =>
  status === 'CONFIRMED' || status === 'COMPLETED';

export const toPlatformBookingDto = (
  row: StaffBookingRow,
  now: Date,
): PlatformBookingDto => ({
  ...toStaffBookingDto(row, now),
  company: row.show.screen.theater.company,
  customer: row.customer,
  commissionBps: row.commissionBps,
  commissionAmount: earnsCommission(row.status)
    ? applyBps(row.seatsSubtotal - row.discountAmount, row.commissionBps) +
      applyBps(row.foodSubtotal, row.commissionBps)
    : 0,
  commissionRecognised: row.ledgerRecognisedAt !== null,
});
