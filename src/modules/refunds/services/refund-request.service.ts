import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Env } from '../../../config/env.validation.js';
import { OutboxService } from '../../../infra/outbox/outbox.service.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import { canAccessTheater, TheaterScopeService } from '../../rbac/index.js';
import {
  REFUND_CREATED,
  REFUND_REQUEST_DECIDED,
} from '../constants/refund-events.js';
import {
  approvalAmountProblem,
  canTransition,
  refundable,
  refundBlocker,
} from '../domain/refund-rules.js';
import type {
  AdminRefundRequestDto,
  ApproveRefundDto,
  CreateRefundRequestDto,
  RefundRequestDto,
  RejectRefundDto,
} from '../dto/refund.dto.js';
import {
  REFUND_REQUEST_INCLUDE,
  toAdminRefundRequestDto,
  toRefundRequestDto,
} from '../dto/refund.mapper.js';
import { isOpenRequestViolation } from '../utils/violations.js';

const notAllowed = (message: string) =>
  new DomainError(ErrorCode.RefundNotAllowed, message);

/**
 * The customer asks, company staff decide. Approving is also the cancellation: the booking
 * is cancelled, its ticket voided and its seats freed at once, and a `PENDING` refund row is
 * written for `RefundExecutionService` to pay back through the gateway.
 */
@Injectable()
export class RefundRequestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly scopes: TheaterScopeService,
    private readonly outbox: OutboxService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async create(
    customerId: string,
    bookingId: string,
    dto: CreateRefundRequestDto,
  ): Promise<RefundRequestDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
        const booking = await tx.booking.findFirst({
          where: { id: bookingId, customerId },
          include: {
            ticket: { select: { status: true } },
            show: { select: { startsAt: true } },
          },
        });
        if (!booking)
          throw new DomainError(ErrorCode.NotFound, 'Booking not found');

        const blocker =
          refundBlocker({
            bookingStatus: booking.status,
            ticketStatus: booking.ticket?.status ?? null,
            paidAmount: booking.paidAmount,
            showStartsAt: booking.show.startsAt,
            cutoffHours: this.config.get('REFUND_CUTOFF_HOURS', {
              infer: true,
            }),
            now: new Date(),
          }) ??
          (refundable(booking.paidAmount, booking.refundedAmount) === 0
            ? 'This booking has already been fully refunded'
            : null);
        if (blocker) throw notAllowed(blocker);

        const open = await tx.refundRequest.findFirst({
          where: { bookingId, status: { in: ['REQUESTED', 'APPROVED'] } },
          select: { id: true },
        });
        if (open) {
          throw notAllowed(
            'There is already an open refund request for this booking',
          );
        }

        const row = await tx.refundRequest.create({
          data: { bookingId, requestedBy: customerId, reason: dto.reason },
          include: REFUND_REQUEST_INCLUDE,
        });
        return toRefundRequestDto(row);
      });
    } catch (error) {
      if (isOpenRequestViolation(error)) {
        throw notAllowed(
          'There is already an open refund request for this booking',
        );
      }
      throw error;
    }
  }

  async approve(
    actor: AuditActor,
    companyId: string,
    requestId: string,
    dto: ApproveRefundDto,
    ip?: string,
  ): Promise<AdminRefundRequestDto> {
    const scope = await this.scopes.forActor(actor, companyId);
    return this.prisma.$transaction(async (tx) => {
      const found = await this.findInScope(tx, companyId, requestId, scope);
      await tx.$queryRaw`SELECT id FROM refund_requests WHERE id = ${requestId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${found.bookingId}::uuid FOR UPDATE`;
      const request = await tx.refundRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: REFUND_REQUEST_INCLUDE,
      });
      if (!canTransition(request.status, 'APPROVED')) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'This request has already been decided',
        );
      }
      const booking = await tx.booking.findUniqueOrThrow({
        where: { id: request.bookingId },
        include: {
          show: { select: { endsAt: true } },
          ticket: { select: { status: true } },
          payments: { where: { status: 'SUCCEEDED' }, select: { id: true } },
        },
      });
      if (booking.status !== 'CONFIRMED') {
        throw notAllowed('This booking is no longer confirmed');
      }
      if (booking.show.endsAt <= new Date()) {
        throw notAllowed('The show has ended, so it can no longer be refunded');
      }
      if (booking.ticket?.status === 'USED') {
        throw notAllowed('This ticket has already been used at the gate');
      }
      const problem = approvalAmountProblem(
        dto.amount,
        booking.paidAmount,
        booking.refundedAmount,
      );
      if (problem === 'exceeds-paid') {
        throw new DomainError(
          ErrorCode.RefundAmountExceedsPaid,
          'The amount is more than what is left to refund on this booking',
          {
            maxRefundable: refundable(
              booking.paidAmount,
              booking.refundedAmount,
            ),
          },
        );
      }
      const payment = booking.payments[0];
      if (!payment)
        throw notAllowed('There is no successful payment to refund');

      const now = new Date();
      // The status is part of the write: a rejection that landed first wins and this stops.
      const decided = await tx.refundRequest.updateMany({
        where: { id: requestId, status: 'REQUESTED' },
        data: {
          status: 'APPROVED',
          approvedAmount: dto.amount,
          decidedBy: actor.id,
          decisionNote: dto.note ?? null,
          decidedAt: now,
        },
      });
      if (decided.count === 0) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'This request has already been decided',
        );
      }

      // Approving is cancelling: the ticket stops working and the seats go back on sale.
      await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: 'CANCELLED',
          cancelledAt: now,
          cancelReason: 'Refund approved',
        },
      });
      const voided = await tx.ticket.updateMany({
        where: { bookingId: booking.id, status: 'ISSUED' },
        data: { status: 'VOID' },
      });
      if (voided.count === 0) {
        // Nothing to void: either there is no ticket, or it was scanned at the gate a moment
        // ago. In that case the rollback keeps the booking whole.
        const ticket = await tx.ticket.findUnique({
          where: { bookingId: booking.id },
          select: { status: true },
        });
        if (ticket?.status === 'USED') {
          throw notAllowed('This ticket has already been used at the gate');
        }
      }
      await tx.bookingSeat.updateMany({
        where: { bookingId: booking.id, status: 'SOLD' },
        data: { status: 'RELEASED' },
      });

      const refund = await tx.refund.create({
        data: {
          paymentId: payment.id,
          refundRequestId: requestId,
          amount: dto.amount,
        },
      });
      await this.outbox.add(tx, {
        type: REFUND_CREATED,
        aggregateId: refund.id,
        data: { refundId: refund.id },
      });
      await this.outbox.add(tx, {
        type: REFUND_REQUEST_DECIDED,
        aggregateId: requestId,
        data: { requestId },
      });
      await this.audit.record(tx, {
        actor,
        companyId,
        module: 'refunds',
        action: 'refund_request.approved',
        entityType: 'refund_request',
        entityId: requestId,
        before: { status: request.status },
        after: { status: 'APPROVED', amount: dto.amount },
        ip,
      });

      const row = await tx.refundRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: REFUND_REQUEST_INCLUDE,
      });
      return toAdminRefundRequestDto(row);
    });
  }

  async reject(
    actor: AuditActor,
    companyId: string,
    requestId: string,
    dto: RejectRefundDto,
    ip?: string,
  ): Promise<AdminRefundRequestDto> {
    const scope = await this.scopes.forActor(actor, companyId);
    return this.prisma.$transaction(async (tx) => {
      const found = await this.findInScope(tx, companyId, requestId, scope);
      // The status is part of the write: two staff deciding at once cannot both win.
      const { count } = await tx.refundRequest.updateMany({
        where: { id: requestId, status: 'REQUESTED' },
        data: {
          status: 'REJECTED',
          decidedBy: actor.id,
          decisionNote: dto.note,
          decidedAt: new Date(),
        },
      });
      if (count === 0) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'This request has already been decided',
        );
      }
      await this.outbox.add(tx, {
        type: REFUND_REQUEST_DECIDED,
        aggregateId: requestId,
        data: { requestId },
      });
      await this.audit.record(tx, {
        actor,
        companyId,
        module: 'refunds',
        action: 'refund_request.rejected',
        entityType: 'refund_request',
        entityId: requestId,
        before: { status: found.status },
        after: { status: 'REJECTED' },
        ip,
      });
      return toAdminRefundRequestDto(
        await tx.refundRequest.findUniqueOrThrow({
          where: { id: requestId },
          include: REFUND_REQUEST_INCLUDE,
        }),
      );
    });
  }

  /** The company's request, for a booking in a theater the caller may act on; else 404. */
  private async findInScope(
    tx: Pick<PrismaService, 'refundRequest'>,
    companyId: string,
    id: string,
    scope: Awaited<ReturnType<TheaterScopeService['forActor']>>,
  ) {
    const request = await tx.refundRequest.findFirst({
      where: { id, booking: { companyId } },
      include: {
        booking: {
          select: {
            show: { select: { screen: { select: { theaterId: true } } } },
          },
        },
      },
    });
    if (
      !request ||
      !canAccessTheater(scope, request.booking.show.screen.theaterId)
    ) {
      throw new DomainError(ErrorCode.NotFound, 'Refund request not found');
    }
    return request;
  }
}
