import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
import { OutboxService } from '../../../infra/outbox/outbox.service.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import {
  BOOKING_CONFIRMATION_FAILED,
  BOOKING_CONFIRMED,
} from '../constants/booking-events.js';
import { SeatClaimRepository } from '../repositories/seat-claim.repository.js';
import { InvoiceService } from './invoice.service.js';
import { TicketService } from './ticket.service.js';

/** The payment is real but the booking cannot be honoured. */
class CannotConfirm extends Error {}

/**
 * Reacts to a settled payment (`payment.succeeded` / `payment.failed`, from the outbox).
 * Every path is safe to run twice: the work is guarded by the booking's current state.
 *
 * Payment succeeded:
 * - booking still `PENDING`: confirm it (seats become `SOLD`), issue ticket and invoice;
 * - the hold already ran out (`EXPIRED`/`CANCELLED`): the customer paid in good faith, so try
 *   to take the same seats back; if every one is free the booking is confirmed;
 * - otherwise (a seat was sold on, the show closed): leave the booking alone, record a
 *   full refund owed, and tell the customer.
 */
@Injectable()
export class BookingConfirmationService {
  private readonly logger = new Logger(BookingConfirmationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly claims: SeatClaimRepository,
    private readonly tickets: TicketService,
    private readonly invoices: InvoiceService,
  ) {}

  async onPaymentSucceeded(paymentId: string): Promise<void> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
    });
    if (
      !payment ||
      payment.kind !== 'BOOKING' ||
      !payment.bookingId ||
      payment.status !== 'SUCCEEDED'
    ) {
      return;
    }
    const bookingId = payment.bookingId;
    try {
      await this.prisma.$transaction((tx) =>
        this.confirmIn(tx, bookingId, payment.id, payment.amount, new Date()),
      );
    } catch (error) {
      if (!(error instanceof CannotConfirm)) throw error;
      this.logger.warn(
        `Booking ${bookingId} not confirmed after payment ${payment.id}: ${error.message}`,
      );
      await this.recordRefundOwed(
        bookingId,
        payment.id,
        payment.amount,
        error.message,
      );
    }
  }

  /** A booking that costs nothing has no payment to wait for: confirm it straight away. */
  async confirmFree(bookingId: string): Promise<void> {
    await this.prisma.$transaction((tx) =>
      this.confirmIn(tx, bookingId, null, 0, new Date()),
    );
  }

  async onPaymentFailed(paymentId: string): Promise<void> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
    });
    if (!payment?.bookingId || payment.status !== 'FAILED') return;
    const bookingId = payment.bookingId;
    await this.prisma.$transaction(async (tx) => {
      // Only a booking still waiting for money is let go; a confirmed one is never touched.
      const { count } = await tx.booking.updateMany({
        where: { id: bookingId, status: 'PENDING' },
        data: { status: 'EXPIRED', cancelReason: 'Payment failed' },
      });
      if (count === 0) return;
      await tx.bookingSeat.updateMany({
        where: { bookingId, status: 'HELD' },
        data: { status: 'RELEASED' },
      });
    });
  }

  private async confirmIn(
    tx: Prisma.TransactionClient,
    bookingId: string,
    paymentId: string | null,
    paid: number,
    now: Date,
  ): Promise<void> {
    // Serialises this with a customer cancelling, the sweeper, or a second delivery.
    await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
    const booking = await tx.booking.findUniqueOrThrow({
      where: { id: bookingId },
      include: {
        show: true,
        seats: { include: { seat: { select: { isActive: true } } } },
      },
    });
    if (booking.status === 'CONFIRMED' || booking.status === 'COMPLETED')
      return;

    if (booking.status === 'PENDING') {
      if (booking.show.status !== 'SCHEDULED' || booking.show.endsAt <= now) {
        throw new CannotConfirm('the show is no longer on');
      }
      await tx.bookingSeat.updateMany({
        where: { bookingId, status: 'HELD' },
        data: { status: 'SOLD' },
      });
    } else {
      // The hold is gone. Take the seats back only if the show is still open and every
      // seat is free and still in use: all or nothing (a throw rolls the inserts back).
      if (booking.show.status !== 'SCHEDULED' || booking.show.startsAt <= now) {
        throw new CannotConfirm('the show is no longer open for booking');
      }
      const released = booking.seats.filter((s) => s.status === 'RELEASED');
      if (released.length === 0 || released.some((s) => !s.seat.isActive)) {
        throw new CannotConfirm('a seat is no longer available');
      }
      const lost = await this.claims.claim(tx, {
        bookingId,
        showId: booking.showId,
        heldUntil: now,
        status: 'SOLD',
        seats: released.map((s) => ({
          seatId: s.seatId,
          seatCategoryId: s.seatCategoryId,
          unitPrice: s.unitPrice,
          discountAmount: s.discountAmount,
          taxRateBps: s.taxRateBps,
          taxAmount: s.taxAmount,
        })),
      });
      if (lost.length > 0)
        throw new CannotConfirm('a seat was taken by someone else');
    }

    await tx.booking.update({
      where: { id: bookingId },
      data: {
        status: 'CONFIRMED',
        confirmedAt: now,
        paidAmount: paid,
        cancelledAt: null,
        cancelReason: null,
      },
    });
    await this.tickets.issue(tx, bookingId);
    await this.invoices.issue(tx, booking);
    await this.outbox.add(tx, {
      type: BOOKING_CONFIRMED,
      aggregateId: bookingId,
      data: { bookingId, paymentId },
    });
  }

  /** One refund row per payment, however many times the event is delivered. */
  private async recordRefundOwed(
    bookingId: string,
    paymentId: string,
    amount: number,
    reason: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
      const existing = await tx.refund.findFirst({ where: { paymentId } });
      if (existing) return;
      await tx.refund.create({
        data: { paymentId, amount },
      });
      await this.outbox.add(tx, {
        type: BOOKING_CONFIRMATION_FAILED,
        aggregateId: bookingId,
        data: { bookingId, paymentId, reason },
      });
    });
  }
}
