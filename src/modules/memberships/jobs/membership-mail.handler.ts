import { Injectable, OnModuleInit } from '@nestjs/common';
import { MailService } from '../../../infra/mail/mail.service.js';
import { OutboxHandlerRegistry } from '../../../infra/outbox/outbox-handler.registry.js';
import type {
  OutboxHandler,
  OutboxMessage,
} from '../../../infra/outbox/outbox.types.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { MEMBERSHIP_ACTIVATED } from '../constants/membership-events.js';

/** Tells the customer their membership is active, with what it gives and until when. */
@Injectable()
export class MembershipMailHandler implements OutboxHandler, OnModuleInit {
  readonly types = [MEMBERSHIP_ACTIVATED];

  constructor(
    private readonly registry: OutboxHandlerRegistry,
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async handle(message: OutboxMessage): Promise<void> {
    const { membershipId } = message.data;
    if (typeof membershipId !== 'string') return;
    const m = await this.prisma.customerMembership.findUnique({
      where: { id: membershipId },
      include: {
        customer: { select: { email: true, fullName: true } },
        company: { select: { name: true } },
        offer: { select: { plan: { select: { name: true } } } },
      },
    });
    // At-least-once delivery: only an active membership gets the mail.
    if (!m || m.status !== 'ACTIVE' || !m.endsAt) return;
    await this.mail.send({
      to: m.customer.email,
      subject: `Your ${m.offer.plan.name} membership with ${m.company.name} is active`,
      text:
        `Hi ${m.customer.fullName},\n\nYour ${m.offer.plan.name} membership with ${m.company.name} is active until ${m.endsAt.toUTCString()}.\n\n` +
        `You get ${(m.discountBps / 100).toFixed(2).replace(/\.00$/, '')}% off ticket prices at their theaters. The discount is applied automatically when you book.`,
    });
  }
}
