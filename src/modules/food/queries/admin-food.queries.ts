import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import {
  buildPage,
  keysetOrderBy,
  keysetWhere,
  type Page,
  pageQueryLimit,
} from '../../../common/utils/pagination/index.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { canAccessTheater, TheaterScopeService } from '../../rbac/index.js';
import type { FoodItemDto, ListFoodItemsQueryDto } from '../dto/food.dto.js';
import { FOOD_INCLUDE, toFoodItemDto } from '../dto/food.mapper.js';

type Caller = { id: string; kind: 'STAFF' | 'SUPER_ADMIN' | 'CLIENT' };

/** The company's menu for staff. Staff limited to some theaters see company-wide items and their own theaters' items. */
@Injectable()
export class AdminFoodQueries {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scopes: TheaterScopeService,
  ) {}

  async list(
    caller: Caller,
    companyId: string,
    query: ListFoodItemsQueryDto,
  ): Promise<Page<FoodItemDto>> {
    const scope = await this.scopes.forActor(caller, companyId);
    const filters: Prisma.FoodItemWhereInput[] = [
      { companyId, deletedAt: null },
      scope.all
        ? {}
        : {
            OR: [
              { theaterId: null },
              { theaterId: { in: [...scope.theaterIds] } },
            ],
          },
      query.theaterId
        ? { OR: [{ theaterId: null }, { theaterId: query.theaterId }] }
        : {},
      query.isAvailable === undefined ? {} : { isAvailable: query.isAvailable },
      query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {},
      keysetWhere('name', query.decodedCursor(), 'asc'),
    ];
    const rows = await this.prisma.foodItem.findMany({
      where: { AND: filters },
      orderBy: keysetOrderBy('name', 'asc'),
      take: pageQueryLimit(query.limit),
      include: FOOD_INCLUDE,
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.name,
      id: row.id,
    }));
    return { items: page.items.map(toFoodItemDto), page: page.page };
  }

  async get(
    caller: Caller,
    companyId: string,
    id: string,
  ): Promise<FoodItemDto> {
    const scope = await this.scopes.forActor(caller, companyId);
    const row = await this.prisma.foodItem.findFirst({
      where: { id, companyId, deletedAt: null },
      include: FOOD_INCLUDE,
    });
    if (!row || (row.theaterId && !canAccessTheater(scope, row.theaterId))) {
      throw new DomainError(ErrorCode.NotFound, 'Menu item not found');
    }
    return toFoodItemDto(row);
  }
}
