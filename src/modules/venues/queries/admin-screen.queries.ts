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
import type { UserKind } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { TheaterScopeService } from '../../rbac/index.js';
import type {
  ListSeatCategoriesQueryDto,
  SeatCategoryDto,
} from '../dto/seat-category.dto.js';
import type { ScreenLayoutDto } from '../dto/seat-layout.dto.js';
import type { ListScreensQueryDto, ScreenDto } from '../dto/screen.dto.js';
import {
  SCREEN_INCLUDE,
  toScreenDto,
  toSeatCategoryDto,
} from '../dto/venue.mapper.js';
import {
  findScreenInScope,
  findTheaterInScope,
} from '../utils/venue-access.js';

type Caller = { id: string; kind: UserKind };

/** Screens, seat layouts and seat categories of a company, limited to the caller's theater scope. */
@Injectable()
export class AdminScreenQueries {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scopes: TheaterScopeService,
  ) {}

  async screens(
    caller: Caller,
    companyId: string,
    theaterId: string,
    query: ListScreensQueryDto,
  ): Promise<Page<ScreenDto>> {
    const scope = await this.scopes.forActor(caller, companyId);
    await findTheaterInScope(this.prisma, companyId, theaterId, scope);
    const rows = await this.prisma.screen.findMany({
      where: {
        AND: [
          { companyId, theaterId, deletedAt: null },
          keysetWhere('name', query.decodedCursor(), 'asc'),
        ],
      },
      orderBy: keysetOrderBy('name', 'asc'),
      take: pageQueryLimit(query.limit),
      include: SCREEN_INCLUDE,
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.name,
      id: row.id,
    }));
    return { items: page.items.map(toScreenDto), page: page.page };
  }

  async screen(
    caller: Caller,
    companyId: string,
    id: string,
  ): Promise<ScreenDto> {
    const scope = await this.scopes.forActor(caller, companyId);
    await findScreenInScope(this.prisma, companyId, id, scope);
    const screen = await this.prisma.screen.findUniqueOrThrow({
      where: { id },
      include: SCREEN_INCLUDE,
    });
    return toScreenDto(screen);
  }

  /** The current layout: active seats grouped by row, in grid order. */
  async layout(
    caller: Caller,
    companyId: string,
    id: string,
  ): Promise<ScreenLayoutDto> {
    const scope = await this.scopes.forActor(caller, companyId);
    await findScreenInScope(this.prisma, companyId, id, scope);
    const seats = await this.prisma.seat.findMany({
      where: { screenId: id, isActive: true },
      orderBy: [{ rowLabel: 'asc' }, { colIndex: 'asc' }],
    });
    const rows = new Map<string, ScreenLayoutDto['rows'][number]>();
    for (const seat of seats) {
      const row = rows.get(seat.rowLabel) ?? {
        label: seat.rowLabel,
        seats: [],
      };
      row.seats.push({
        id: seat.id,
        number: seat.seatNumber,
        col: seat.colIndex,
        categoryId: seat.seatCategoryId,
      });
      rows.set(seat.rowLabel, row);
    }
    return { screenId: id, seatCount: seats.length, rows: [...rows.values()] };
  }

  async seatCategories(
    companyId: string,
    query: ListSeatCategoriesQueryDto,
  ): Promise<Page<SeatCategoryDto>> {
    const rows = await this.prisma.seatCategory.findMany({
      where: {
        AND: [
          { companyId },
          keysetWhere('sortOrder', query.decodedCursor(), 'asc'),
        ],
      },
      orderBy: keysetOrderBy('sortOrder', 'asc'),
      take: pageQueryLimit(query.limit),
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.sortOrder,
      id: row.id,
    }));
    return { items: page.items.map(toSeatCategoryDto), page: page.page };
  }

  async seatCategory(companyId: string, id: string): Promise<SeatCategoryDto> {
    const category = await this.prisma.seatCategory.findFirst({
      where: { id, companyId },
    });
    if (!category) {
      throw new DomainError(ErrorCode.NotFound, 'Seat category not found');
    }
    return toSeatCategoryDto(category);
  }
}
