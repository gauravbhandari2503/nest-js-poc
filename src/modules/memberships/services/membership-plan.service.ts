import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import type {
  CreateMembershipPlanDto,
  MembershipPlanDto,
  UpdateMembershipPlanDto,
} from '../dto/membership-plan.dto.js';
import { toPlanDto } from '../dto/membership.mapper.js';

const FIELDS = [
  'name',
  'durationDays',
  'discountBps',
  'benefits',
  'suggestedPrice',
  'isActive',
] as const;

const exists = () =>
  new DomainError(
    ErrorCode.MembershipPlanExists,
    'A membership plan with this name already exists',
  );

/** The super admin's membership templates. Companies opt in to them; see `MembershipOfferService`. */
@Injectable()
export class MembershipPlanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(
    actor: AuditActor,
    dto: CreateMembershipPlanDto,
    ip?: string,
  ): Promise<MembershipPlanDto> {
    return this.prisma.$transaction(async (tx) => {
      await this.assertNameFree(tx, dto.name);
      const plan = await tx.membershipPlan.create({
        data: {
          name: dto.name,
          durationDays: dto.durationDays,
          discountBps: dto.discountBps,
          benefits: dto.benefits,
          suggestedPrice: dto.suggestedPrice,
        },
      });
      await this.audit.record(tx, {
        actor,
        module: 'memberships',
        action: 'membership_plan.created',
        entityType: 'membership_plan',
        entityId: plan.id,
        after: {
          name: plan.name,
          durationDays: plan.durationDays,
          discountBps: plan.discountBps,
          suggestedPrice: plan.suggestedPrice,
        },
        ip,
      });
      return toPlanDto(plan);
    });
  }

  /**
   * Edits a template. Existing members are untouched (a membership copies the plan's terms
   * when bought), and companies keep their offers. Switching `isActive` off retires the
   * plan: no company can opt in to it any more.
   */
  async update(
    actor: AuditActor,
    id: string,
    dto: UpdateMembershipPlanDto,
    ip?: string,
  ): Promise<MembershipPlanDto> {
    if (FIELDS.every((field) => dto[field] === undefined)) {
      throw new DomainError(
        ErrorCode.ValidationFailed,
        'Request validation failed',
        {
          errors: [
            {
              field: 'body',
              message: `send at least one of ${FIELDS.join(', ')}`,
            },
          ],
        },
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.membershipPlan.findUnique({ where: { id } });
      if (!current) {
        throw new DomainError(ErrorCode.NotFound, 'Membership plan not found');
      }
      const before: Record<string, string | number | boolean> = {};
      const after: Record<string, string | number | boolean> = {};
      for (const field of FIELDS) {
        const next = dto[field];
        if (next !== undefined && next !== current[field]) {
          before[field] = current[field];
          after[field] = next;
        }
      }
      if (Object.keys(after).length === 0) return toPlanDto(current);

      if (dto.name !== undefined && dto.name !== current.name) {
        await this.assertNameFree(tx, dto.name, id);
      }
      const plan = await tx.membershipPlan.update({
        where: { id },
        data: after,
      });
      await this.audit.record(tx, {
        actor,
        module: 'memberships',
        action: 'membership_plan.updated',
        entityType: 'membership_plan',
        entityId: id,
        before,
        after,
        ip,
      });
      return toPlanDto(plan);
    });
  }

  /** Case-insensitive, so "gold" cannot sit beside "Gold". */
  private async assertNameFree(
    tx: Prisma.TransactionClient,
    name: string,
    exceptId?: string,
  ): Promise<void> {
    const clash = await tx.membershipPlan.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw exists();
  }
}
