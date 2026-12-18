import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { canAccessTheater, TheaterScopeService } from '../../rbac/index.js';
import type { VerifiedTicketDto, VerifyTicketDto } from '../dto/ticket.dto.js';
import { QrSigner } from './qr-signer.js';

const invalid = (message: string) =>
  new DomainError(ErrorCode.TicketInvalid, message);

/** The gate scan. A ticket works once: the first scan wins, any other gets `TICKET_ALREADY_USED`. */
@Injectable()
export class TicketVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly signer: QrSigner,
    private readonly scopes: TheaterScopeService,
  ) {}

  async verify(
    actor: { id: string; kind: 'STAFF' | 'SUPER_ADMIN' | 'CLIENT' },
    companyId: string,
    dto: VerifyTicketDto,
  ): Promise<VerifiedTicketDto> {
    const ticketId = this.signer.verify(dto.qrPayload.trim());
    if (!ticketId) throw invalid('This is not a valid ticket');

    const ticket = await this.prisma.ticket.findUnique({
      where: { id: ticketId },
      include: {
        booking: {
          include: {
            customer: { select: { fullName: true } },
            show: {
              select: {
                status: true,
                endsAt: true,
                startsAt: true,
                movie: { select: { title: true } },
                screen: {
                  select: {
                    name: true,
                    theater: { select: { id: true, name: true } },
                  },
                },
              },
            },
            seats: {
              where: { status: 'SOLD' },
              include: {
                seat: { select: { rowLabel: true, seatNumber: true } },
              },
            },
            foodLines: { orderBy: [{ slot: 'asc' }, { name: 'asc' }] },
          },
        },
      },
    });
    // Another company's ticket looks exactly like a forged one.
    if (!ticket || ticket.booking.companyId !== companyId) {
      throw invalid('This is not a valid ticket');
    }
    const { booking } = ticket;
    const theater = booking.show.screen.theater;
    const scope = await this.scopes.forActor(actor, companyId);
    if (!canAccessTheater(scope, theater.id)) {
      throw invalid('This ticket is for a theater you are not assigned to');
    }
    if (ticket.status === 'VOID' || booking.status !== 'CONFIRMED') {
      throw invalid('This ticket is no longer valid');
    }
    if (booking.show.status === 'CANCELLED') {
      throw invalid('This show was cancelled');
    }
    if (booking.show.endsAt <= new Date()) {
      throw invalid('This show is over');
    }

    const employeeId =
      dto.employeeId ?? (await this.ownEmployeeId(actor.id, companyId));
    const usedAt = new Date();
    // The status check is part of the write: of two simultaneous scans exactly one matches.
    const { count } = await this.prisma.ticket.updateMany({
      where: { id: ticket.id, status: 'ISSUED' },
      data: { status: 'USED', usedAt, usedByEmployeeId: employeeId },
    });
    if (count === 0) {
      const now = await this.prisma.ticket.findUniqueOrThrow({
        where: { id: ticket.id },
      });
      if (now.status === 'USED') {
        throw new DomainError(
          ErrorCode.TicketAlreadyUsed,
          'This ticket has already been used',
          { usedAt: now.usedAt, usedByEmployeeId: now.usedByEmployeeId },
        );
      }
      throw invalid('This ticket is no longer valid');
    }

    return {
      valid: true,
      ticketId: ticket.id,
      usedAt,
      usedByEmployeeId: employeeId,
      booking: {
        reference: booking.reference,
        customerName: booking.customer.fullName,
        movieTitle: booking.show.movie.title,
        theaterName: theater.name,
        screenName: booking.show.screen.name,
        startsAt: booking.show.startsAt,
        seats: booking.seats
          .map((s) => `${s.seat.rowLabel}${s.seat.seatNumber}`)
          .sort(),
        food: booking.foodLines.map((line) => ({
          name: line.name,
          quantity: line.quantity,
          slot: line.slot,
        })),
      },
    };
  }

  private async ownEmployeeId(
    userId: string,
    companyId: string,
  ): Promise<string | null> {
    const staff = await this.prisma.companyStaff.findFirst({
      where: { userId, companyId },
      select: { employeeId: true },
    });
    return staff?.employeeId ?? null;
  }
}
