import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  buildPage,
  keysetOrderBy,
  keysetWhere,
  type Page,
  pageQueryLimit,
} from '../../../common/utils/pagination/index.js';
import type { Env } from '../../../config/env.validation.js';
import type { UserKind } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { TheaterScopeService } from '../../rbac/index.js';
import { MAX_INTERVAL_MINUTES } from '../domain/show-timing.js';
import type {
  ListShowsQueryDto,
  ShowDto,
  ShowSettingsDto,
} from '../dto/show.dto.js';
import { SHOW_INCLUDE, toShowDto } from '../dto/show.mapper.js';
import { findShowInScope } from '../utils/show-access.js';

type Caller = { id: string; kind: UserKind };

/** A company's shows, limited to the caller's theater scope. Always filtered by `companyId`. */
@Injectable()
export class AdminShowQueries {
  private readonly cleaningBufferMinutes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly scopes: TheaterScopeService,
    config: ConfigService<Env, true>,
  ) {
    this.cleaningBufferMinutes = config.get('SHOW_CLEANING_BUFFER_MINUTES', {
      infer: true,
    });
  }

  /** The same constants `ShowService` uses to work out `endsAt`. */
  settings(): ShowSettingsDto {
    return {
      cleaningBufferMinutes: this.cleaningBufferMinutes,
      maxIntervalMinutes: MAX_INTERVAL_MINUTES,
    };
  }

  /** Latest start first. Filter by `from` to see what is coming up. */
  async list(
    caller: Caller,
    companyId: string,
    query: ListShowsQueryDto,
  ): Promise<Page<ShowDto>> {
    const scope = await this.scopes.forActor(caller, companyId);
    const rows = await this.prisma.show.findMany({
      where: {
        AND: [
          { companyId },
          scope.all
            ? {}
            : { screen: { theaterId: { in: [...scope.theaterIds] } } },
          query.theaterId ? { screen: { theaterId: query.theaterId } } : {},
          query.screenId ? { screenId: query.screenId } : {},
          query.movieId ? { movieId: query.movieId } : {},
          query.status ? { status: query.status } : {},
          query.from ? { startsAt: { gte: new Date(query.from) } } : {},
          query.to ? { startsAt: { lt: new Date(query.to) } } : {},
          keysetWhere(
            'startsAt',
            query.decodedCursor(),
            'desc',
            (value) => new Date(value),
          ),
        ],
      },
      orderBy: keysetOrderBy('startsAt', 'desc'),
      take: pageQueryLimit(query.limit),
      include: SHOW_INCLUDE,
    });
    const page = buildPage(rows, query.limit, (row) => ({
      sortKey: row.startsAt.toISOString(),
      id: row.id,
    }));
    return { items: page.items.map(toShowDto), page: page.page };
  }

  async get(caller: Caller, companyId: string, id: string): Promise<ShowDto> {
    const scope = await this.scopes.forActor(caller, companyId);
    return toShowDto(await findShowInScope(this.prisma, companyId, id, scope));
  }
}
