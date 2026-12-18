import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
import { OutboxService } from '../../../infra/outbox/outbox.service.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { MEMBERSHIP_ACTIVATED } from '../constants/membership-events.js';
import {
  membershipEnd,
  membershipInvoiceNumber,
  membershipLedgerLines,
} from '../domain/membership-rules.js';

/**
 * Reacts to a settled membership payment. Safe to run any number of times:
 *
 * - paid: the membership starts now and runs for the plan's length. A payment that arrives
 *   after the attempt was given up on (`FAILED`) still counts, because the customer paid;
 *   there is no seat to lose, unlike a booking;
 * - failed: a membership still waiting becomes `FAILED`. A paid one is never undone.
 */
@Injectable()
export class MembershipActivationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
  ) {}

  async onPaymentSucceeded(paymentId: string): Promise<void> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
    });
    if (
      !payment ||
      payment.kind !== 'MEMBERSHIP' ||
      !payment.customerMembershipId ||
      payment.status !== 'SUCCEEDED'
    ) {
      return;
    }
    const membershipId = payment.customerMembershipId;
    await this.prisma.$transaction((tx) =>
      this.activateIn(tx, membershipId, payment.id),
    );
  }

  async onPaymentFailed(paymentId: string): Promise<void> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
    });
    if (
      !payment?.customerMembershipId ||
      payment.kind !== 'MEMBERSHIP' ||
      payment.status !== 'FAILED'
    ) {
      return;
    }
    await this.prisma.customerMembership.updateMany({
      where: { id: payment.customerMembershipId, status: 'PENDING' },
      data: { status: 'FAILED' },
    });
  }

  /** A free plan has no payment: it starts as soon as it is "bought". */
  async activateFree(membershipId: string): Promise<void> {
    await this.prisma.$transaction((tx) =>
      this.activateIn(tx, membershipId, null),
    );
  }

  private async activateIn(
    tx: Prisma.TransactionClient,
    membershipId: string,
    paymentId: string | null,
  ): Promise<void> {
    await tx.$queryRaw`SELECT id FROM customer_memberships WHERE id = ${membershipId}::uuid FOR UPDATE`;
    const membership = await tx.customerMembership.findUniqueOrThrow({
      where: { id: membershipId },
    });
    if (membership.status === 'ACTIVE') return;

    const now = new Date();
    await tx.customerMembership.update({
      where: { id: membershipId },
      data: {
        status: 'ACTIVE',
        startsAt: now,
        endsAt: membershipEnd(now, membership.durationDays),
      },
    });
    // The money is earned as soon as it is paid (unlike a ticket, there is no show to wait for):
    // the company is owed its share and the platform books its commission. The database refuses
    // a second entry of the same type for this membership, so a replay cannot double-count.
    const lines = membershipLedgerLines(
      membership.pricePaid,
      membership.taxAmount,
      membership.membershipCommissionBps,
    );
    if (lines.length > 0) {
      await tx.ledgerEntry.createMany({
        data: lines.map((line) => ({
          account: line.account,
          entryType: line.entryType,
          companyId: membership.companyId,
          amount: line.amount,
          customerMembershipId: membershipId,
        })),
      });
    }
    await tx.customerMembership.update({
      where: { id: membershipId },
      data: { ledgerRecognisedAt: now },
    });
    const number = membershipInvoiceNumber(membershipId);
    await tx.invoice.upsert({
      where: { number },
      update: {},
      create: { number, customerMembershipId: membershipId },
    });
    await this.outbox.add(tx, {
      type: MEMBERSHIP_ACTIVATED,
      aggregateId: membershipId,
      data: { membershipId, paymentId },
    });
  }
}
