import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import type { DecideOptOutDto } from '../dto/membership-opt-out.dto.js';

type Decision = 'APPROVED' | 'REJECTED';

/** The super admin's side of opt-out requests. Approving is the only way an opted-in plan ends. */
@Injectable()
export class MembershipOptOutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Ends the company's offer: no more sales, and the company cannot switch it back on
   * (it may opt in again later). Members who already bought keep their benefits until
   * their membership expires.
   */
  approve(
    actor: AuditActor,
    id: string,
    dto: DecideOptOutDto,
    ip?: string,
  ): Promise<void> {
    return this.decide(actor, id, 'APPROVED', dto, ip);
  }

  /** Keeps the company in the plan. It may ask again. */
  reject(
    actor: AuditActor,
    id: string,
    dto: DecideOptOutDto,
    ip?: string,
  ): Promise<void> {
    return this.decide(actor, id, 'REJECTED', dto, ip);
  }

  private async decide(
    actor: AuditActor,
    id: string,
    decision: Decision,
    dto: DecideOptOutDto,
    ip?: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const request = await tx.membershipOptOutRequest.findUnique({
        where: { id },
      });
      if (!request) {
        throw new DomainError(ErrorCode.NotFound, 'Opt-out request not found');
      }
      // The conditional update is the lock: only one decision can claim a pending request.
      const claimed = await tx.membershipOptOutRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: decision,
          decidedBy: actor.id,
          decidedAt: new Date(),
          decisionNote: dto.note || null,
        },
      });
      if (claimed.count === 0) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'This request has already been decided',
        );
      }
      if (decision === 'APPROVED') {
        await tx.companyMembershipOffer.update({
          where: { id: request.offerId },
          data: { terminatedAt: new Date(), isActive: false },
        });
      }
      await this.audit.record(tx, {
        actor,
        companyId: request.companyId,
        module: 'memberships',
        action:
          decision === 'APPROVED'
            ? 'membership_opt_out.approved'
            : 'membership_opt_out.rejected',
        entityType: 'membership_opt_out_request',
        entityId: id,
        before: { status: 'PENDING' },
        after: { status: decision, note: dto.note || null },
        ip,
      });
    });
  }
}
