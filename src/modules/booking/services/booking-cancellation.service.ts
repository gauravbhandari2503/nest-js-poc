import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { isHoldLive } from '../domain/hold.js';
import type { BookingDto } from '../dto/booking.dto.js';
import { BOOKING_INCLUDE, toBookingDto } from '../dto/booking.mapper.js';
import { BookingExpiryService } from './booking-expiry.service.js';

/** A customer walking away from an unpaid booking. Paid bookings go through refunds instead. */
@Injectable()
export class BookingCancellationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly expiry: BookingExpiryService,
  ) {}

  /** Releases the held seats at once. Someone else's booking is a 404. */
  async abandon(customerId: string, bookingId: string): Promise<BookingDto> {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const booking = await tx.booking.findFirst({
        where: { id: bookingId, customerId },
        select: { id: true, status: true, heldUntil: true },
      });
      if (!booking)
        throw new DomainError(ErrorCode.NotFound, 'Booking not found');

      if (booking.status === 'PENDING' && !isHoldLive(booking.heldUntil, now)) {
        await this.expiry.expireBookings(tx, [booking.id], now);
        throw new DomainError(
          ErrorCode.BookingExpired,
          'This booking expired before it was cancelled',
        );
      }
      // The status check is in the update, so a payment landing at the same moment wins.
      const { count } = await tx.booking.updateMany({
        where: { id: booking.id, status: 'PENDING' },
        data: {
          status: 'CANCELLED',
          cancelledAt: now,
          cancelReason: 'Abandoned by the customer',
        },
      });
      if (count === 0) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'Only an unpaid booking can be cancelled this way',
        );
      }
      await tx.bookingSeat.updateMany({
        where: { bookingId: booking.id, status: 'HELD' },
        data: { status: 'RELEASED' },
      });
      const row = await tx.booking.findUniqueOrThrow({
        where: { id: booking.id },
        include: BOOKING_INCLUDE,
      });
      return toBookingDto(row, now);
    });
  }
}
