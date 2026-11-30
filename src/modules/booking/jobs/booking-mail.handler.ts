import { Injectable, OnModuleInit } from '@nestjs/common';
import { MailService } from '../../../infra/mail/mail.service.js';
import { OutboxHandlerRegistry } from '../../../infra/outbox/outbox-handler.registry.js';
import type {
  OutboxHandler,
  OutboxMessage,
} from '../../../infra/outbox/outbox.types.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import {
  BOOKING_CONFIRMATION_FAILED,
  BOOKING_CONFIRMED,
} from '../constants/booking-events.js';

const rupees = (paise: number) => `Rs ${(paise / 100).toFixed(2)}`;

/** The two emails a booking can end in: the confirmation, and the "we could not seat you" refund notice. */
@Injectable()
export class BookingMailHandler implements OutboxHandler, OnModuleInit {
  readonly types = [BOOKING_CONFIRMED, BOOKING_CONFIRMATION_FAILED];

  constructor(
    private readonly registry: OutboxHandlerRegistry,
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async handle(message: OutboxMessage): Promise<void> {
    const { bookingId } = message.data;
    if (typeof bookingId !== 'string') return;
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        customer: { select: { email: true, fullName: true } },
        show: {
          select: {
            startsAt: true,
            movie: { select: { title: true } },
            screen: {
              select: { name: true, theater: { select: { name: true } } },
            },
          },
        },
        seats: {
          where: { status: { in: ['SOLD', 'HELD'] } },
          include: { seat: { select: { rowLabel: true, seatNumber: true } } },
        },
        ticket: { select: { id: true } },
      },
    });
    if (!booking) return;

    const when = booking.show.startsAt.toUTCString();
    const where = `${booking.show.screen.theater.name}, ${booking.show.screen.name}`;
    const title = booking.show.movie.title;

    if (message.type === BOOKING_CONFIRMED) {
      // Delivery is at least once: only a booking that really is confirmed gets the mail.
      if (booking.status !== 'CONFIRMED') return;
      const seats = booking.seats
        .map((s) => `${s.seat.rowLabel}${s.seat.seatNumber}`)
        .sort()
        .join(', ');
      await this.mail.send({
        to: booking.customer.email,
        subject: `Booking confirmed: ${title} (${booking.reference})`,
        text:
          `Hi ${booking.customer.fullName},\n\nYour booking ${booking.reference} is confirmed.\n\n` +
          `${title}\n${where}\n${when}\nSeats: ${seats}\nPaid: ${rupees(booking.totalAmount)}\n\n` +
          `Show the QR code from your ticket page at the entrance.`,
      });
      return;
    }

    await this.mail.send({
      to: booking.customer.email,
      subject: `We could not complete booking ${booking.reference}`,
      text:
        `Hi ${booking.customer.fullName},\n\nYour payment for ${title} (${where}, ${when}) arrived after ` +
        `your seats were released and they are no longer available. You have not been given a ticket, ` +
        `and the full amount (${rupees(booking.totalAmount)}) will be refunded to your original payment method.`,
    });
  }
}
