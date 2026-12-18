import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { InvoiceDto, TicketDto } from '../dto/ticket.dto.js';

const label = (s: { rowLabel: string; seatNumber: number }) =>
  `${s.rowLabel}${s.seatNumber}`;

/** A customer's own ticket and invoice. Someone else's booking, or one not paid yet, is a 404. */
@Injectable()
export class ClientTicketQueries {
  constructor(private readonly prisma: PrismaService) {}

  async ticket(customerId: string, bookingId: string): Promise<TicketDto> {
    const booking = await this.prisma.booking.findFirst({
      where: { id: bookingId, customerId, ticket: { isNot: null } },
      include: {
        ticket: true,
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
          where: { status: 'SOLD' },
          include: { seat: { select: { rowLabel: true, seatNumber: true } } },
        },
        foodLines: { orderBy: [{ slot: 'asc' }, { name: 'asc' }] },
      },
    });
    if (!booking?.ticket) {
      throw new DomainError(ErrorCode.NotFound, 'Ticket not found');
    }
    return {
      id: booking.ticket.id,
      bookingId: booking.id,
      status: booking.ticket.status,
      qrPayload: booking.ticket.qrPayload,
      usedAt: booking.ticket.usedAt,
      booking: {
        reference: booking.reference,
        movieTitle: booking.show.movie.title,
        theaterName: booking.show.screen.theater.name,
        screenName: booking.show.screen.name,
        startsAt: booking.show.startsAt,
        seats: booking.seats.map((s) => label(s.seat)).sort(),
        food: booking.foodLines.map((line) => ({
          name: line.name,
          quantity: line.quantity,
          slot: line.slot,
        })),
      },
    };
  }

  async invoice(customerId: string, bookingId: string): Promise<InvoiceDto> {
    const invoice = await this.prisma.invoice.findFirst({
      where: { booking: { id: bookingId, customerId } },
      include: {
        booking: {
          include: {
            customer: { select: { fullName: true, email: true } },
            show: {
              select: {
                startsAt: true,
                movie: { select: { title: true } },
                screen: {
                  select: {
                    theater: {
                      select: {
                        name: true,
                        company: { select: { name: true } },
                      },
                    },
                  },
                },
              },
            },
            seats: {
              where: { status: 'SOLD' },
              include: {
                seat: { select: { rowLabel: true, seatNumber: true } },
                seatCategory: { select: { name: true } },
              },
            },
            foodLines: { orderBy: [{ slot: 'asc' }, { name: 'asc' }] },
          },
        },
      },
    });
    if (!invoice?.booking) {
      throw new DomainError(ErrorCode.NotFound, 'Invoice not found');
    }
    const b = invoice.booking;
    return {
      number: invoice.number,
      issuedAt: invoice.issuedAt,
      reference: b.reference,
      company: { name: b.show.screen.theater.company.name },
      customer: b.customer,
      show: {
        movieTitle: b.show.movie.title,
        theaterName: b.show.screen.theater.name,
        startsAt: b.show.startsAt,
      },
      lines: b.seats
        .map((s) => ({
          label: label(s.seat),
          category: s.seatCategory.name,
          unitPrice: s.unitPrice,
          discountAmount: s.discountAmount,
          taxAmount: s.taxAmount,
        }))
        .sort((a, c) => a.label.localeCompare(c.label)),
      foodLines: b.foodLines.map((line) => ({
        name: line.name,
        quantity: line.quantity,
        slot: line.slot,
        unitPrice: line.unitPrice,
        taxAmount: line.taxAmount,
      })),
      seatsSubtotal: b.seatsSubtotal,
      discountAmount: b.discountAmount,
      foodSubtotal: b.foodSubtotal,
      taxAmount: b.taxAmount,
      totalAmount: b.totalAmount,
    };
  }
}
