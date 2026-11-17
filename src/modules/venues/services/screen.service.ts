import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import {
  UPCOMING_SHOWS_LOOKUP,
  type UpcomingShowsLookup,
} from '../../../common/utils/upcoming-shows/upcoming-shows-lookup.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import { TheaterScopeService } from '../../rbac/index.js';
import type {
  CreateScreenDto,
  ScreenDto,
  UpdateScreenDto,
} from '../dto/screen.dto.js';
import { SCREEN_INCLUDE, toScreenDto } from '../dto/venue.mapper.js';
import {
  findScreenInScope,
  findTheaterInScope,
} from '../utils/venue-access.js';

const exists = () =>
  new DomainError(
    ErrorCode.ScreenExists,
    'This theater already has a screen with this name',
  );

@Injectable()
export class ScreenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly scopes: TheaterScopeService,
    @Inject(UPCOMING_SHOWS_LOOKUP)
    private readonly shows: UpcomingShowsLookup,
  ) {}

  async create(
    actor: AuditActor,
    companyId: string,
    theaterId: string,
    dto: CreateScreenDto,
    ip?: string,
  ): Promise<ScreenDto> {
    const scope = await this.scopes.forActor(actor, companyId);
    return this.prisma
      .$transaction(async (tx) => {
        await findTheaterInScope(tx, companyId, theaterId, scope);
        await this.assertNameFree(tx, theaterId, dto.name);
        const screen = await tx.screen.create({
          data: { companyId, theaterId, name: dto.name },
          include: SCREEN_INCLUDE,
        });
        await this.audit.record(tx, {
          actor,
          companyId,
          module: 'venues',
          action: 'screen.created',
          entityType: 'screen',
          entityId: screen.id,
          after: { theaterId, name: screen.name },
          ip,
        });
        return toScreenDto(screen);
      })
      .catch(rethrowDuplicate);
  }

  async rename(
    actor: AuditActor,
    companyId: string,
    id: string,
    dto: UpdateScreenDto,
    ip?: string,
  ): Promise<ScreenDto> {
    const scope = await this.scopes.forActor(actor, companyId);
    return this.prisma
      .$transaction(async (tx) => {
        const current = await findScreenInScope(tx, companyId, id, scope);
        const withCount = { include: SCREEN_INCLUDE };
        if (current.name === dto.name) {
          return toScreenDto(
            await tx.screen.findUniqueOrThrow({ where: { id }, ...withCount }),
          );
        }
        await this.assertNameFree(tx, current.theaterId, dto.name, id);
        const screen = await tx.screen.update({
          where: { id },
          data: { name: dto.name },
          ...withCount,
        });
        await this.audit.record(tx, {
          actor,
          companyId,
          module: 'venues',
          action: 'screen.updated',
          entityType: 'screen',
          entityId: id,
          before: { name: current.name },
          after: { name: dto.name },
          ip,
        });
        return toScreenDto(screen);
      })
      .catch(rethrowDuplicate);
  }

  /**
   * Takes the screen out of use (soft delete: past shows and bookings keep pointing at
   * it). Refused while the screen has shows that have not finished.
   */
  async remove(
    actor: AuditActor,
    companyId: string,
    id: string,
    ip?: string,
  ): Promise<void> {
    const scope = await this.scopes.forActor(actor, companyId);
    await this.prisma.$transaction(async (tx) => {
      const screen = await findScreenInScope(tx, companyId, id, scope);
      if (await this.shows.hasUpcoming({ screenId: id }, tx)) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'This screen has upcoming shows. Cancel them or wait until they finish first',
        );
      }
      await tx.screen.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      await this.audit.record(tx, {
        actor,
        companyId,
        module: 'venues',
        action: 'screen.deleted',
        entityType: 'screen',
        entityId: id,
        before: { theaterId: screen.theaterId, name: screen.name },
        ip,
      });
    });
  }

  private async assertNameFree(
    tx: Prisma.TransactionClient,
    theaterId: string,
    name: string,
    exceptId?: string,
  ): Promise<void> {
    const clash = await tx.screen.findFirst({
      where: {
        theaterId,
        deletedAt: null,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw exists();
  }
}

/** Two requests racing past the check above hit the database's unique index. */
function rethrowDuplicate(error: unknown): never {
  if ((error as { code?: string })?.code === 'P2002') throw exists();
  throw error;
}
