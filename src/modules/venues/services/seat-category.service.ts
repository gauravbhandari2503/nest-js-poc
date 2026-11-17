import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import { TheaterScopeService } from '../../rbac/index.js';
import type {
  CreateSeatCategoryDto,
  SeatCategoryDto,
  UpdateSeatCategoryDto,
} from '../dto/seat-category.dto.js';
import { toSeatCategoryDto } from '../dto/venue.mapper.js';

const exists = () =>
  new DomainError(
    ErrorCode.SeatCategoryExists,
    'You already have a seat category with this name',
  );

/**
 * Seat categories (Gold, Silver, Recliner…) are company-wide: they price seats in every
 * theater. So only the owner and the super admin change them; staff limited to some
 * theaters can only read them.
 */
@Injectable()
export class SeatCategoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly scopes: TheaterScopeService,
  ) {}

  async create(
    actor: AuditActor,
    companyId: string,
    dto: CreateSeatCategoryDto,
    ip?: string,
  ): Promise<SeatCategoryDto> {
    await this.assertUnscoped(actor, companyId);
    return this.prisma
      .$transaction(async (tx) => {
        await this.assertNameFree(tx, companyId, dto.name);
        const category = await tx.seatCategory.create({
          data: { companyId, name: dto.name, sortOrder: dto.sortOrder ?? 0 },
        });
        await this.audit.record(tx, {
          actor,
          companyId,
          module: 'venues',
          action: 'seat_category.created',
          entityType: 'seat_category',
          entityId: category.id,
          after: { name: category.name, sortOrder: category.sortOrder },
          ip,
        });
        return toSeatCategoryDto(category);
      })
      .catch(rethrowDuplicate);
  }

  async update(
    actor: AuditActor,
    companyId: string,
    id: string,
    dto: UpdateSeatCategoryDto,
    ip?: string,
  ): Promise<SeatCategoryDto> {
    if (dto.name === undefined && dto.sortOrder === undefined) {
      throw new DomainError(
        ErrorCode.ValidationFailed,
        'Request validation failed',
        { errors: [{ field: 'body', message: 'send name and/or sortOrder' }] },
      );
    }
    await this.assertUnscoped(actor, companyId);
    return this.prisma
      .$transaction(async (tx) => {
        const current = await this.find(tx, companyId, id);
        const before: Record<string, string | number> = {};
        const after: Record<string, string | number> = {};
        for (const field of ['name', 'sortOrder'] as const) {
          const next = dto[field];
          if (next !== undefined && next !== current[field]) {
            before[field] = current[field];
            after[field] = next;
          }
        }
        if (Object.keys(after).length === 0) return toSeatCategoryDto(current);
        if (dto.name !== undefined && dto.name !== current.name) {
          await this.assertNameFree(tx, companyId, dto.name, id);
        }
        const category = await tx.seatCategory.update({
          where: { id },
          data: after,
        });
        await this.audit.record(tx, {
          actor,
          companyId,
          module: 'venues',
          action: 'seat_category.updated',
          entityType: 'seat_category',
          entityId: id,
          before,
          after,
          ip,
        });
        return toSeatCategoryDto(category);
      })
      .catch(rethrowDuplicate);
  }

  /** Deletes a category nothing uses; one used by seats, show prices or bookings is kept (`409`). */
  async remove(
    actor: AuditActor,
    companyId: string,
    id: string,
    ip?: string,
  ): Promise<void> {
    await this.assertUnscoped(actor, companyId);
    await this.prisma.$transaction(async (tx) => {
      const category = await this.find(tx, companyId, id);
      const [seats, prices, booked] = await Promise.all([
        tx.seat.count({ where: { seatCategoryId: id } }),
        tx.showPrice.count({ where: { seatCategoryId: id } }),
        tx.bookingSeat.count({ where: { seatCategoryId: id } }),
      ]);
      if (seats + prices + booked > 0) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'This category is in use by seats, show prices or bookings',
        );
      }
      await tx.seatCategory.delete({ where: { id } });
      await this.audit.record(tx, {
        actor,
        companyId,
        module: 'venues',
        action: 'seat_category.deleted',
        entityType: 'seat_category',
        entityId: id,
        before: { name: category.name },
        ip,
      });
    });
  }

  private async assertUnscoped(
    actor: AuditActor,
    companyId: string,
  ): Promise<void> {
    if (!(await this.scopes.forActor(actor, companyId)).all) {
      throw new DomainError(
        ErrorCode.Forbidden,
        'Only the owner can change seat categories',
      );
    }
  }

  private async find(
    tx: Prisma.TransactionClient,
    companyId: string,
    id: string,
  ) {
    const category = await tx.seatCategory.findFirst({
      where: { id, companyId },
    });
    if (!category) {
      throw new DomainError(ErrorCode.NotFound, 'Seat category not found');
    }
    return category;
  }

  private async assertNameFree(
    tx: Prisma.TransactionClient,
    companyId: string,
    name: string,
    exceptId?: string,
  ): Promise<void> {
    const clash = await tx.seatCategory.findFirst({
      where: {
        companyId,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw exists();
  }
}

function rethrowDuplicate(error: unknown): never {
  if ((error as { code?: string })?.code === 'P2002') throw exists();
  throw error;
}
