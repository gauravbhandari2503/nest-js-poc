import { Injectable, Logger } from '@nestjs/common';
import { OutboxService } from '../../../infra/outbox/outbox.service.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { PaymentGateway } from '../../payments/index.js';
import { REFUND_SUCCEEDED } from '../constants/refund-events.js';

/**
 * Sends a `PENDING` refund back through the gateway. Safe to run any number of times for
 * one refund: a refund that already succeeded is skipped, and the gateway is given our
 * refund id as an idempotency key, so a retry after a crash or timeout cannot pay twice.
 * A failure is recorded on the row and re-thrown, so the outbox retries with backoff.
 */
@Injectable()
export class RefundExecutionService {
  private readonly logger = new Logger(RefundExecutionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: PaymentGateway,
    private readonly outbox: OutboxService,
  ) {}

  async execute(refundId: string): Promise<void> {
    const refund = await this.prisma.refund.findUnique({
      where: { id: refundId },
      include: { payment: true },
    });
    if (!refund || refund.status !== 'PENDING') return;

    let providerRef: string;
    try {
      if (refund.payment.provider !== this.gateway.name) {
        throw new Error(
          `Payment was taken through ${refund.payment.provider}, but ${this.gateway.name} is configured`,
        );
      }
      ({ providerRef } = await this.gateway.refund({
        orderId: refund.payment.providerRef,
        amount: refund.amount,
        idempotencyKey: refund.id,
      }));
    } catch (error) {
      this.logger.error(`Refund ${refund.id} failed: ${String(error)}`);
      await this.prisma.refund.updateMany({
        where: { id: refund.id, status: 'PENDING' },
        data: { failureReason: String(error).slice(0, 300) },
      });
      throw error;
    }

    await this.prisma.$transaction(async (tx) => {
      // The status is in the write: a second run that got this far changes nothing.
      const { count } = await tx.refund.updateMany({
        where: { id: refund.id, status: 'PENDING' },
        data: { status: 'SUCCEEDED', providerRef, failureReason: null },
      });
      if (count === 0) return;
      if (refund.payment.bookingId) {
        // Only a booking that was confirmed counts the money as paid. A payment that arrived
        // too late never did (its `paid_amount` is 0), so there is nothing to subtract from.
        const booking = await tx.booking.findUniqueOrThrow({
          where: { id: refund.payment.bookingId },
          select: { paidAmount: true },
        });
        if (booking.paidAmount > 0) {
          await tx.booking.update({
            where: { id: refund.payment.bookingId },
            data: { refundedAmount: { increment: refund.amount } },
          });
        }
      }
      if (refund.refundRequestId) {
        await tx.refundRequest.updateMany({
          where: { id: refund.refundRequestId, status: 'APPROVED' },
          data: { status: 'REFUNDED' },
        });
      }
      await this.outbox.add(tx, {
        type: REFUND_SUCCEEDED,
        aggregateId: refund.id,
        data: { refundId: refund.id },
      });
    });
  }

  /** Executes every pending refund of a payment (the late-payment case names the payment, not the refund). */
  async executeForPayment(paymentId: string): Promise<void> {
    const refunds = await this.prisma.refund.findMany({
      where: { paymentId, status: 'PENDING' },
      select: { id: true },
    });
    for (const { id } of refunds) await this.execute(id);
  }
}
