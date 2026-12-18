import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import {
  canAccessTheater,
  type TheaterScope,
  TheaterScopeService,
} from '../../rbac/index.js';
import type {
  CreateFoodItemDto,
  FoodItemDto,
  UpdateFoodItemDto,
} from '../dto/food.dto.js';
import {
  FOOD_INCLUDE,
  type FoodRow,
  toFoodItemDto,
} from '../dto/food.mapper.js';
import { isDuplicateName } from '../utils/violations.js';

const exists = () =>
  new DomainError(
    ErrorCode.FoodItemExists,
    'There is already a menu item with this name here',
  );
const fieldError = (field: string, message: string) =>
  new DomainError(ErrorCode.ValidationFailed, 'Request validation failed', {
    errors: [{ field, message }],
  });

/**
 * The menu. An item is sold at every theater of the company (no `theater`) or at one theater.
 * The owner manages all of it; a custom role with `food.manage` and only some theaters
 * manages just the items of those theaters. Prices are read at booking time and copied
 * onto the booking, so changing one never touches an order that already exists.
 */
@Injectable()
export class FoodItemService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly scopes: TheaterScopeService,
  ) {}

  async create(
    actor: AuditActor,
    companyId: string,
    dto: CreateFoodItemDto,
    ip?: string,
  ): Promise<FoodItemDto> {
    const scope = await this.scopes.forActor(actor, companyId);
    this.assertMayManage(scope, dto.theaterId ?? null);
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (dto.theaterId)
          await this.assertTheater(tx, companyId, dto.theaterId);
        await this.assertNameFree(
          tx,
          companyId,
          dto.name,
          dto.theaterId ?? null,
        );
        const row = await tx.foodItem.create({
          data: {
            companyId,
            theaterId: dto.theaterId ?? null,
            name: dto.name,
            price: dto.price,
            isAvailable: dto.isAvailable ?? true,
          },
          include: FOOD_INCLUDE,
        });
        await this.record(tx, actor, companyId, row.id, 'created', ip, {
          after: snapshot(row),
        });
        return toFoodItemDto(row);
      });
    } catch (error) {
      throw isDuplicateName(error) ? exists() : error;
    }
  }

  async update(
    actor: AuditActor,
    companyId: string,
    id: string,
    dto: UpdateFoodItemDto,
    ip?: string,
  ): Promise<FoodItemDto> {
    if (
      dto.name === undefined &&
      dto.price === undefined &&
      dto.theaterId === undefined &&
      dto.isAvailable === undefined
    ) {
      throw fieldError(
        'body',
        'send at least one of name, price, theaterId, isAvailable',
      );
    }
    const scope = await this.scopes.forActor(actor, companyId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const current = await this.find(tx, companyId, id, scope);
        const theaterId =
          dto.theaterId === undefined ? current.theaterId : dto.theaterId;
        if (dto.theaterId !== undefined) {
          this.assertMayManage(scope, dto.theaterId);
          if (dto.theaterId)
            await this.assertTheater(tx, companyId, dto.theaterId);
        }
        const name = dto.name ?? current.name;
        if (
          (dto.name !== undefined &&
            dto.name.toLowerCase() !== current.name.toLowerCase()) ||
          theaterId !== current.theaterId
        ) {
          await this.assertNameFree(tx, companyId, name, theaterId, id);
        }

        const data: Prisma.FoodItemUncheckedUpdateInput = {};
        if (dto.name !== undefined) data.name = dto.name;
        if (dto.price !== undefined) data.price = dto.price;
        if (dto.theaterId !== undefined) data.theaterId = dto.theaterId;
        if (dto.isAvailable !== undefined) data.isAvailable = dto.isAvailable;

        const before = snapshot(current);
        const row = await tx.foodItem.update({
          where: { id },
          data,
          include: FOOD_INCLUDE,
        });
        const after = snapshot(row);
        if (JSON.stringify(before) === JSON.stringify(after)) {
          return toFoodItemDto(row);
        }
        await this.record(tx, actor, companyId, id, 'updated', ip, {
          before,
          after,
        });
        return toFoodItemDto(row);
      });
    } catch (error) {
      throw isDuplicateName(error) ? exists() : error;
    }
  }

  /** Removes the item from the menu. Past bookings keep their own copy of its name and price. */
  async remove(
    actor: AuditActor,
    companyId: string,
    id: string,
    ip?: string,
  ): Promise<void> {
    const scope = await this.scopes.forActor(actor, companyId);
    await this.prisma.$transaction(async (tx) => {
      const current = await this.find(tx, companyId, id, scope);
      this.assertMayManage(scope, current.theaterId);
      await tx.foodItem.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      await this.record(tx, actor, companyId, id, 'deleted', ip, {
        before: snapshot(current),
      });
    });
  }

  /** The company's live item that this caller may see; else a 404. */
  private async find(
    tx: Prisma.TransactionClient,
    companyId: string,
    id: string,
    scope: TheaterScope,
  ): Promise<FoodRow> {
    const row = await tx.foodItem.findFirst({
      where: { id, companyId, deletedAt: null },
      include: FOOD_INCLUDE,
    });
    if (!row || (row.theaterId && !canAccessTheater(scope, row.theaterId))) {
      throw new DomainError(ErrorCode.NotFound, 'Menu item not found');
    }
    return row;
  }

  /** Company-wide items belong to the owner; theater items to whoever has that theater. */
  private assertMayManage(scope: TheaterScope, theaterId: string | null): void {
    const allowed =
      theaterId === null ? scope.all : canAccessTheater(scope, theaterId);
    if (!allowed) {
      throw new DomainError(
        ErrorCode.Forbidden,
        theaterId === null
          ? 'Only the owner can manage items sold at every theater'
          : 'You are not assigned to this theater',
      );
    }
  }

  private async assertTheater(
    tx: Prisma.TransactionClient,
    companyId: string,
    theaterId: string,
  ): Promise<void> {
    const theater = await tx.theater.findFirst({
      where: { id: theaterId, companyId, deletedAt: null },
      select: { id: true },
    });
    if (!theater) {
      throw fieldError('theaterId', 'is not a theater of this company');
    }
  }

  private async assertNameFree(
    tx: Prisma.TransactionClient,
    companyId: string,
    name: string,
    theaterId: string | null,
    exceptId?: string,
  ): Promise<void> {
    const clash = await tx.foodItem.findFirst({
      where: {
        companyId,
        theaterId,
        deletedAt: null,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw exists();
  }

  private record(
    tx: Prisma.TransactionClient,
    actor: AuditActor,
    companyId: string,
    id: string,
    action: 'created' | 'updated' | 'deleted',
    ip: string | undefined,
    change: { before?: object; after?: object },
  ) {
    return this.audit.record(tx, {
      actor,
      companyId,
      module: 'food',
      action: `food_item.${action}`,
      entityType: 'food_item',
      entityId: id,
      ...(change.before
        ? { before: change.before as Prisma.InputJsonObject }
        : {}),
      ...(change.after
        ? { after: change.after as Prisma.InputJsonObject }
        : {}),
      ip,
    });
  }
}

const snapshot = (row: FoodRow) => ({
  name: row.name,
  price: row.price,
  theaterId: row.theaterId,
  isAvailable: row.isAvailable,
});
