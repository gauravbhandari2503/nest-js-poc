import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.validation.js';
import { MailService } from '../../../infra/mail/mail.service.js';
import { OutboxHandlerRegistry } from '../../../infra/outbox/outbox-handler.registry.js';
import type {
  OutboxHandler,
  OutboxMessage,
} from '../../../infra/outbox/outbox.types.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { hashToken, newOpaqueToken } from '../../identity/index.js';
import { STAFF_INVITATION_REQUESTED } from '../constants/rbac-events.js';
import { INVITATION_TTL_MS } from '../domain/staff-invitation.js';

/** Sends a staff invitation email with a fresh link; a repeat send replaces the earlier link. */
@Injectable()
export class StaffInvitationMailHandler implements OutboxHandler, OnModuleInit {
  readonly types = [STAFF_INVITATION_REQUESTED];
  private readonly secret: string;
  private readonly frontendOrigin: string;

  constructor(
    config: ConfigService<Env, true>,
    private readonly registry: OutboxHandlerRegistry,
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {
    this.secret = config.get('JWT_REFRESH_SECRET', { infer: true });
    this.frontendOrigin = config.get('FRONTEND_ORIGIN', { infer: true });
  }

  onModuleInit() {
    this.registry.register(this);
  }

  async handle(message: OutboxMessage): Promise<void> {
    const { invitationId } = message.data;
    if (typeof invitationId !== 'string') return;

    // At-least-once delivery: an accepted invitation needs no email.
    const invitation = await this.prisma.staffInvitation.findUnique({
      where: { id: invitationId },
      include: {
        company: { select: { name: true } },
        inviter: { select: { fullName: true } },
      },
    });
    if (!invitation || invitation.acceptedAt) return;

    const token = newOpaqueToken();
    await this.prisma.staffInvitation.update({
      where: { id: invitation.id },
      data: {
        tokenHash: hashToken(this.secret, token),
        expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
      },
    });
    const link = `${this.frontendOrigin}/accept-invitation?token=${token}`;
    await this.mail.send({
      to: invitation.email,
      subject: `Join ${invitation.company.name}`,
      text: `Hi,\n\n${invitation.inviter.fullName} invited you to join ${invitation.company.name}. Use this link to set up your account (valid for 72 hours):\n${link}\n\nIf you were not expecting this, ignore this email.`,
    });
  }
}
