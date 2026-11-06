import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Env } from '../../../config/env.validation.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { OutboxService } from '../../../infra/outbox/outbox.service.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import { hashToken, PasswordHasher } from '../../identity/index.js';
import { STAFF_INVITATION_REQUESTED } from '../constants/rbac-events.js';
import { resolveEmployeeId } from '../domain/employee-id.js';
import { INVITATION_TTL_MS } from '../domain/staff-invitation.js';
import type { AcceptInvitationDto } from '../dto/accept-invitation.dto.js';
import type { InviteStaffDto } from '../dto/invite-staff.dto.js';
import { assertAssignable, isUniqueViolation } from './staff-assignment.js';

const linkInvalid = () =>
  new DomainError(ErrorCode.LinkInvalid, 'This link is invalid or has expired');

@Injectable()
export class StaffInvitationService {
  private readonly secret: string;

  constructor(
    config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
    private readonly hasher: PasswordHasher,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {
    this.secret = config.get('JWT_REFRESH_SECRET', { infer: true });
  }

  /**
   * Records the invitation and queues its email in one transaction. The worker issues the
   * link token when it sends the email, so the token never sits in the outbox payload.
   */
  async invite(
    actor: AuditActor,
    companyId: string,
    dto: InviteStaffDto,
    ip?: string,
  ): Promise<{ id: string }> {
    const theaterIds = dto.theaterIds ?? [];
    return this.prisma.$transaction(async (tx) => {
      await assertAssignable(tx, companyId, dto.roleId, theaterIds);

      if (
        await tx.user.findUnique({
          where: { email: dto.email },
          select: { id: true },
        })
      ) {
        throw new DomainError(
          ErrorCode.EmailTaken,
          'An account with this email already exists',
        );
      }
      const pending = await tx.staffInvitation.findFirst({
        where: {
          companyId,
          email: dto.email,
          acceptedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      });
      if (pending) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'This email already has a pending invitation. Resend it instead.',
        );
      }
      if (dto.employeeId)
        await this.assertEmployeeIdFree(tx, companyId, dto.employeeId);

      const invitation = await tx.staffInvitation.create({
        data: {
          companyId,
          email: dto.email,
          roleId: dto.roleId,
          theaterIds,
          employeeId: dto.employeeId ?? null,
          expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
          invitedBy: actor.id,
        },
      });
      await this.audit.record(tx, {
        actor,
        companyId,
        module: 'rbac',
        action: 'staff.invited',
        entityType: 'staff_invitation',
        entityId: invitation.id,
        after: {
          email: invitation.email,
          roleId: invitation.roleId,
          theaterIds,
          employeeId: invitation.employeeId,
        },
        ip,
      });
      await this.queueEmail(tx, invitation.id);
      return { id: invitation.id };
    });
  }

  /** A new email and link for an invitation that has not been accepted; the old link stops working. */
  async resend(
    actor: AuditActor,
    companyId: string,
    invitationId: string,
    ip?: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const invitation = await tx.staffInvitation.findFirst({
        where: { id: invitationId, companyId },
      });
      if (!invitation) {
        throw new DomainError(ErrorCode.NotFound, 'Invitation not found');
      }
      if (invitation.acceptedAt) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'This invitation has already been accepted',
        );
      }
      await this.audit.record(tx, {
        actor,
        companyId,
        module: 'rbac',
        action: 'staff.invitation_resent',
        entityType: 'staff_invitation',
        entityId: invitation.id,
        after: { email: invitation.email },
        ip,
      });
      await this.queueEmail(tx, invitation.id);
    });
  }

  /**
   * The invitee chooses a name and password. In one transaction: the invitation is claimed
   * (single use), the account is created `ACTIVE`, and the staff record and theaters are
   * made. The person then signs in as usual.
   */
  async accept(
    rawToken: string,
    dto: AcceptInvitationDto,
    ip?: string,
  ): Promise<void> {
    const tokenHash = hashToken(this.secret, rawToken);
    const passwordHash = await this.hasher.hash(dto.password);

    try {
      await this.prisma.$transaction(async (tx) => {
        const invitation = await tx.staffInvitation.findUnique({
          where: { tokenHash },
        });
        if (!invitation) throw linkInvalid();
        // The conditional update is the lock: only one request can claim the invitation.
        const claimed = await tx.staffInvitation.updateMany({
          where: {
            id: invitation.id,
            acceptedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { acceptedAt: new Date() },
        });
        if (claimed.count === 0) throw linkInvalid();

        const user = await tx.user.create({
          data: {
            kind: 'STAFF',
            email: invitation.email,
            fullName: dto.fullName,
            phone: dto.phone,
            passwordHash,
            status: 'ACTIVE',
          },
        });
        const staff = await tx.companyStaff.create({
          data: {
            companyId: invitation.companyId,
            userId: user.id,
            roleId: invitation.roleId,
            employeeId: resolveEmployeeId(invitation.employeeId, user.id),
          },
        });
        // A theater deleted since the invitation is skipped rather than failing the hire.
        const theaters = await tx.theater.findMany({
          where: {
            id: { in: invitation.theaterIds },
            companyId: invitation.companyId,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (theaters.length) {
          await tx.staffTheater.createMany({
            data: theaters.map((t) => ({ staffId: staff.id, theaterId: t.id })),
          });
        }
        await this.audit.record(tx, {
          actor: { id: user.id, kind: 'STAFF' },
          companyId: invitation.companyId,
          module: 'rbac',
          action: 'staff.invitation_accepted',
          entityType: 'company_staff',
          entityId: staff.id,
          after: {
            invitationId: invitation.id,
            email: user.email,
            roleId: staff.roleId,
            employeeId: staff.employeeId,
            theaterIds: theaters.map((t) => t.id),
          },
          ip,
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) await this.explainConflict(tokenHash);
      throw error;
    }
  }

  private async queueEmail(
    tx: Prisma.TransactionClient,
    invitationId: string,
  ): Promise<void> {
    await this.outbox.add(tx, {
      type: STAFF_INVITATION_REQUESTED,
      aggregateId: invitationId,
      data: { invitationId },
    });
  }

  private async assertEmployeeIdFree(
    tx: Prisma.TransactionClient,
    companyId: string,
    employeeId: string,
  ): Promise<void> {
    const [staff, invited] = await Promise.all([
      tx.companyStaff.findUnique({
        where: { companyId_employeeId: { companyId, employeeId } },
        select: { id: true },
      }),
      tx.staffInvitation.findFirst({
        where: {
          companyId,
          employeeId,
          acceptedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      }),
    ]);
    if (staff || invited) {
      throw new DomainError(
        ErrorCode.EmployeeIdTaken,
        'This employee ID is already used in the company',
      );
    }
  }

  /** After a racing duplicate, say which value was taken. */
  private async explainConflict(tokenHash: string): Promise<void> {
    const invitation = await this.prisma.staffInvitation.findUnique({
      where: { tokenHash },
    });
    if (!invitation) return;
    if (
      await this.prisma.user.findUnique({
        where: { email: invitation.email },
        select: { id: true },
      })
    ) {
      throw new DomainError(
        ErrorCode.EmailTaken,
        'An account with this email already exists',
      );
    }
    if (
      invitation.employeeId &&
      (await this.prisma.companyStaff.findUnique({
        where: {
          companyId_employeeId: {
            companyId: invitation.companyId,
            employeeId: invitation.employeeId,
          },
        },
        select: { id: true },
      }))
    ) {
      throw new DomainError(
        ErrorCode.EmployeeIdTaken,
        'This employee ID is already used in the company',
      );
    }
  }
}
