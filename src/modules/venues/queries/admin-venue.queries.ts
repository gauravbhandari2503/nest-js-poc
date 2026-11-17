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
import { canAccessTheater, TheaterScopeService } from '../../rbac/index.js';
import type { ListTheatersQueryDto, TheaterDto } from '../dto/theater.dto.js';
import { THEATER_INCLUDE, toTheaterDto } from '../dto/theater.mapper.js';

type Caller = { id: string; kind: UserKind };

/** A company's theaters, limited to the caller's theater scope. Always filtered by `companyId`. */
@Injectable()
export class AdminVenueQueries {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scopes: TheaterScopeService,
  ) {}

  async theaters(
    caller: Caller,
    companyId: string,
    query: ListTheatersQueryDto,
  ): Promise<Page<TheaterDto>> {
    const scope = await this.scopes.forActor(caller, companyId);
    const rows = await this.prisma.theater.findMany({
      where: {
        AND: [
          { companyId, deletedAt: null },
          scope.all ? {} : { id: { in: [...scope.theaterIds] } },
          query.cityId ? { cityId: query.cityId } : {},
          query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {},
          keysetWhere('name', query.decodedCursor(), 'asc'),
        ],
      },
      orderBy: keysetOrderBy('name', 'asc'),
      take: pageQueryLimit(query.limit),
      include: THEATER_INCLUDE,
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.name,
      id: row.id,
    }));
    return { items: page.items.map(toTheaterDto), page: page.page };
  }

  async theater(
    caller: Caller,
    companyId: string,
    id: string,
  ): Promise<TheaterDto> {
    const scope = await this.scopes.forActor(caller, companyId);
    const theater = await this.prisma.theater.findFirst({
      where: { id, companyId, deletedAt: null },
      include: THEATER_INCLUDE,
    });
    if (!theater || !canAccessTheater(scope, id)) {
      throw new DomainError(ErrorCode.NotFound, 'Theater not found');
    }
    return toTheaterDto(theater);
  }
}
