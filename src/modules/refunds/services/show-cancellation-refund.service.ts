import { Injectable } from '@nestjs/common';
import { OutboxService } from '../../../infra/outbox/outbox.service.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import {
  BOOKING_SHOW_CANCELLED,
  REFUND_CREATED,
} from '../constants/refund-events.js';

const BATCH = 200;

/**
 * When a company cancels a show, every booking for it is refunded in full. Per booking, in
 * its own transaction: cancel it, void the ticket, free the seats, and write a refund for
 * whatever is still owed (paid, less already refunded, less refunds already on the way).
 * Re-running changes nothing, because a second pass finds nothing owed.
 */
@Injectable()
export class ShowCancellationRefundService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
  ) {}

  async refundShow(showId: string): Promise<void> {
    await this.releaseUnpaid(showId);

    let after: string | undefined;
    for (;;) {
      const batch = await this.prisma.booking.findMany({
        where: {
          showId,
          status: { in: ['CONFIRMED', 'CANCELLED'] },
          paidAmount: { gt: 0 },
          ...(after ? { id: { gt: after } } : {}),
        },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: BATCH,
      });
      if (batch.length === 0) return;
      for (const { id } of batch) await this.refundBooking(id);
      after = batch.at(-1)!.id;
      if (batch.length < BATCH) return;
    }
  }

  /** Holds nobody can pay for any more: a late payment is refunded by the confirmation rules. */
  private async releaseUnpaid(showId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.booking.updateMany({
        where: { showId, status: 'PENDING' },
        data: { status: 'EXPIRED', cancelReason: 'Show cancelled' },
      });
      await tx.bookingSeat.updateMany({
        where: { showId, status: 'HELD', booking: { status: 'EXPIRED' } },
        data: { status: 'RELEASED' },
      });
    });
  }

  private async refundBooking(bookingId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
      const booking = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: {
          payments: { where: { status: 'SUCCEEDED' } },
        },
      });
      const payment = booking.payments[0];
      if (!payment) return;

      const wasConfirmed = booking.status === 'CONFIRMED';
      if (wasConfirmed) {
        await tx.booking.update({
          where: { id: bookingId },
          data: {
            status: 'CANCELLED',
            cancelledAt: new Date(),
            cancelReason: 'Show cancelled',
          },
        });
      }
      await tx.ticket.updateMany({
        where: { bookingId, status: 'ISSUED' },
        data: { status: 'VOID' },
      });
      await tx.bookingSeat.updateMany({
        where: { bookingId, status: { in: ['SOLD', 'HELD'] } },
        data: { status: 'RELEASED' },
      });

      const onTheWay = await tx.refund.aggregate({
        where: { paymentId: payment.id, status: 'PENDING' },
        _sum: { amount: true },
      });
      const owed =
        booking.paidAmount -
        booking.refundedAmount -
        (onTheWay._sum.amount ?? 0);
      if (owed > 0) {
        const refund = await tx.refund.create({
          data: { paymentId: payment.id, amount: owed },
        });
        await this.outbox.add(tx, {
          type: REFUND_CREATED,
          aggregateId: refund.id,
          data: { refundId: refund.id },
        });
      }
      if (wasConfirmed || owed > 0) {
        await this.outbox.add(tx, {
          type: BOOKING_SHOW_CANCELLED,
          aggregateId: bookingId,
          data: { bookingId },
        });
      }
    });
  }
}
