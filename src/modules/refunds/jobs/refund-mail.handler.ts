import { Injectable, OnModuleInit } from '@nestjs/common';
import { MailService } from '../../../infra/mail/mail.service.js';
import { OutboxHandlerRegistry } from '../../../infra/outbox/outbox-handler.registry.js';
import type {
  OutboxHandler,
  OutboxMessage,
} from '../../../infra/outbox/outbox.types.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import {
  BOOKING_SHOW_CANCELLED,
  REFUND_REQUEST_DECIDED,
  REFUND_SUCCEEDED,
} from '../constants/refund-events.js';

const rupees = (paise: number) => `Rs ${(paise / 100).toFixed(2)}`;

/** Tells the customer what happened to their refund request, their refund, or a cancelled show. */
@Injectable()
export class RefundMailHandler implements OutboxHandler, OnModuleInit {
  readonly types = [
    REFUND_REQUEST_DECIDED,
    REFUND_SUCCEEDED,
    BOOKING_SHOW_CANCELLED,
  ];

  constructor(
    private readonly registry: OutboxHandlerRegistry,
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async handle(message: OutboxMessage): Promise<void> {
    const { requestId, refundId, bookingId } = message.data;
    if (
      message.type === REFUND_REQUEST_DECIDED &&
      typeof requestId === 'string'
    ) {
      return this.decided(requestId);
    }
    if (message.type === REFUND_SUCCEEDED && typeof refundId === 'string') {
      return this.refunded(refundId);
    }
    if (
      message.type === BOOKING_SHOW_CANCELLED &&
      typeof bookingId === 'string'
    ) {
      return this.showCancelled(bookingId);
    }
  }

  private async decided(requestId: string): Promise<void> {
    const request = await this.prisma.refundRequest.findUnique({
      where: { id: requestId },
      include: {
        requester: { select: { email: true, fullName: true } },
        booking: { select: { reference: true } },
      },
    });
    if (!request || request.status === 'REQUESTED') return;
    const { reference } = request.booking;
    const note = request.decisionNote
      ? `\n\nNote from the theater: ${request.decisionNote}`
      : '';
    if (request.status === 'REJECTED') {
      await this.mail.send({
        to: request.requester.email,
        subject: `Your refund request for ${reference} was not approved`,
        text: `Hi ${request.requester.fullName},\n\nYour refund request for booking ${reference} was not approved. Your booking and ticket are unchanged.${note}`,
      });
      return;
    }
    await this.mail.send({
      to: request.requester.email,
      subject: `Refund approved for ${reference}`,
      text: `Hi ${request.requester.fullName},\n\nYour refund request for booking ${reference} was approved: ${rupees(request.approvedAmount ?? 0)} will go back to your original payment method. The booking is cancelled and its ticket no longer works.${note}`,
    });
  }

  private async refunded(refundId: string): Promise<void> {
    const refund = await this.prisma.refund.findUnique({
      where: { id: refundId },
      include: {
        payment: {
          include: {
            customer: { select: { email: true, fullName: true } },
            booking: { select: { reference: true } },
          },
        },
      },
    });
    if (!refund || refund.status !== 'SUCCEEDED') return;
    const reference = refund.payment.booking?.reference ?? 'your booking';
    await this.mail.send({
      to: refund.payment.customer.email,
      subject: `Refund sent for ${reference}`,
      text: `Hi ${refund.payment.customer.fullName},\n\nWe have sent ${rupees(refund.amount)} back to your original payment method for ${reference}. It can take a few days to show up.`,
    });
  }

  private async showCancelled(bookingId: string): Promise<void> {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        customer: { select: { email: true, fullName: true } },
        show: {
          select: { startsAt: true, movie: { select: { title: true } } },
        },
      },
    });
    if (!booking || booking.status !== 'CANCELLED') return;
    await this.mail.send({
      to: booking.customer.email,
      subject: `Show cancelled: ${booking.show.movie.title} (${booking.reference})`,
      text: `Hi ${booking.customer.fullName},\n\nThe ${booking.show.movie.title} show on ${booking.show.startsAt.toUTCString()} was cancelled by the theater. Booking ${booking.reference} is cancelled and the full amount you paid (${rupees(booking.paidAmount)}) is being refunded to your original payment method.`,
    });
  }
}
