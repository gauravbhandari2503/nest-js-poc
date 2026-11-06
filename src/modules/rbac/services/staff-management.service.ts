import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import { TokenService } from '../../identity/index.js';
import type { UpdateStaffDto } from '../dto/update-staff.dto.js';
import { PermissionsService } from './permissions.service.js';
import { assertAssignable, isUniqueViolation } from './staff-assignment.js';

@Injectable()
export class StaffManagementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly permissions: PermissionsService,
    private readonly tokens: TokenService,
  ) {}

  /** Changes a staff member's role, theaters or employee ID. The owner cannot be changed. */
  async update(
    actor: AuditActor,
    companyId: string,
    staffId: string,
    dto: UpdateStaffDto,
    ip?: string,
  ): Promise<void> {
    if (!dto.roleId && !dto.theaterIds && !dto.employeeId) {
      throw new DomainError(
        ErrorCode.ValidationFailed,
        'Request validation failed',
        {
          errors: [
            {
              field: 'body',
              message: 'send at least one of roleId, theaterIds, employeeId',
            },
          ],
        },
      );
    }
    const userId = await this.prisma
      .$transaction(async (tx) => {
        const staff = await this.findManageable(tx, companyId, staffId);
        await assertAssignable(tx, companyId, dto.roleId, dto.theaterIds);

        const before = {
          roleId: staff.roleId,
          employeeId: staff.employeeId,
          theaterIds: staff.theaters.map((t) => t.theaterId).sort(),
        };
        if (dto.roleId || dto.employeeId) {
          await tx.companyStaff.update({
            where: { id: staff.id },
            data: {
              ...(dto.roleId ? { roleId: dto.roleId } : {}),
              ...(dto.employeeId ? { employeeId: dto.employeeId } : {}),
            },
          });
        }
        if (dto.theaterIds) {
          await tx.staffTheater.deleteMany({ where: { staffId: staff.id } });
          await tx.staffTheater.createMany({
            data: dto.theaterIds.map((theaterId) => ({
              staffId: staff.id,
              theaterId,
            })),
          });
        }
        await this.audit.record(tx, {
          actor,
          companyId,
          module: 'rbac',
          action: 'staff.updated',
          entityType: 'company_staff',
          entityId: staff.id,
          before,
          after: {
            roleId: dto.roleId ?? before.roleId,
            employeeId: dto.employeeId ?? before.employeeId,
            theaterIds: dto.theaterIds
              ? [...dto.theaterIds].sort()
              : before.theaterIds,
          },
          ip,
        });
        return staff.userId;
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) {
          throw new DomainError(
            ErrorCode.EmployeeIdTaken,
            'This employee ID is already used in the company',
          );
        }
        throw error;
      });
    await this.permissions.evict(userId);
  }

  /** Switches the person off: no permissions at once, no new sessions, refresh tokens revoked. */
  async deactivate(
    actor: AuditActor,
    companyId: string,
    staffId: string,
    ip?: string,
  ): Promise<void> {
    const userId = await this.prisma.$transaction(async (tx) => {
      const staff = await this.findManageable(tx, companyId, staffId);
      if (staff.userId === actor.id) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'You cannot deactivate yourself',
        );
      }
      await tx.companyStaff.update({
        where: { id: staff.id },
        data: { deactivatedAt: new Date() },
      });
      await this.audit.record(tx, {
        actor,
        companyId,
        module: 'rbac',
        action: 'staff.deactivated',
        entityType: 'company_staff',
        entityId: staff.id,
        ip,
      });
      return staff.userId;
    });
    await this.permissions.evict(userId);
    await this.tokens.revokeAllForUser(userId);
  }

  async reactivate(
    actor: AuditActor,
    companyId: string,
    staffId: string,
    ip?: string,
  ): Promise<void> {
    const userId = await this.prisma.$transaction(async (tx) => {
      const staff = await tx.companyStaff.findFirst({
        where: { id: staffId, companyId },
        select: { id: true, userId: true, deactivatedAt: true },
      });
      if (!staff) throw new DomainError(ErrorCode.NotFound, 'Staff not found');
      if (!staff.deactivatedAt) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'This staff member is already active',
        );
      }
      await tx.companyStaff.update({
        where: { id: staff.id },
        data: { deactivatedAt: null },
      });
      await this.audit.record(tx, {
        actor,
        companyId,
        module: 'rbac',
        action: 'staff.reactivated',
        entityType: 'company_staff',
        entityId: staff.id,
        ip,
      });
      return staff.userId;
    });
    await this.permissions.evict(userId);
  }

  /** The company's staff record, 404 if it is another company's; the owner and deactivated staff are refused. */
  private async findManageable(
    tx: Prisma.TransactionClient,
    companyId: string,
    staffId: string,
  ) {
    const staff = await tx.companyStaff.findFirst({
      where: { id: staffId, companyId },
      include: { theaters: { select: { theaterId: true } } },
    });
    if (!staff) throw new DomainError(ErrorCode.NotFound, 'Staff not found');
    if (staff.isOwner) {
      throw new DomainError(
        ErrorCode.InvalidStateTransition,
        'The company owner cannot be changed or deactivated here',
      );
    }
    if (staff.deactivatedAt) {
      throw new DomainError(
        ErrorCode.InvalidStateTransition,
        'This staff member is deactivated. Reactivate them first.',
      );
    }
    return staff;
  }
}
