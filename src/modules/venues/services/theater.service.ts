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
import { canAccessTheater, TheaterScopeService } from '../../rbac/index.js';
import type {
  CreateTheaterDto,
  TheaterDto,
  UpdateTheaterDto,
} from '../dto/theater.dto.js';
import { THEATER_INCLUDE, toTheaterDto } from '../dto/theater.mapper.js';

const FIELDS = ['name', 'address', 'pincode', 'cityId'] as const;

const invalid = (field: string, message: string) =>
  new DomainError(ErrorCode.ValidationFailed, 'Request validation failed', {
    errors: [{ field, message }],
  });

const ownerOnly = (what: string) =>
  new DomainError(ErrorCode.Forbidden, `Only the owner can ${what} theaters`);

@Injectable()
export class TheaterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly scopes: TheaterScopeService,
    @Inject(UPCOMING_SHOWS_LOOKUP)
    private readonly shows: UpcomingShowsLookup,
  ) {}

  /** Adds a theater. Only an unscoped caller (owner, super admin): a scoped one could not see it afterwards. */
  async create(
    actor: AuditActor,
    companyId: string,
    dto: CreateTheaterDto,
    ip?: string,
  ): Promise<TheaterDto> {
    if (!(await this.scopes.forActor(actor, companyId)).all) {
      throw ownerOnly('add');
    }
    return this.prisma.$transaction(async (tx) => {
      await this.assertActiveCity(tx, dto.cityId);
      await this.assertNameFree(tx, companyId, dto.cityId, dto.name);
      const theater = await tx.theater.create({
        data: {
          companyId,
          cityId: dto.cityId,
          name: dto.name,
          address: dto.address,
          pincode: dto.pincode,
        },
        include: THEATER_INCLUDE,
      });
      await this.audit.record(tx, {
        actor,
        companyId,
        module: 'venues',
        action: 'theater.created',
        entityType: 'theater',
        entityId: theater.id,
        after: snapshot(theater),
        ip,
      });
      return toTheaterDto(theater);
    });
  }

  async update(
    actor: AuditActor,
    companyId: string,
    id: string,
    dto: UpdateTheaterDto,
    ip?: string,
  ): Promise<TheaterDto> {
    if (FIELDS.every((field) => dto[field] === undefined)) {
      throw invalid('body', `send at least one of ${FIELDS.join(', ')}`);
    }
    const scope = await this.scopes.forActor(actor, companyId);
    return this.prisma.$transaction(async (tx) => {
      const current = await this.find(tx, companyId, id, scope);

      const before = snapshot(current);
      const next = { ...before };
      for (const field of FIELDS) {
        if (dto[field] !== undefined) next[field] = dto[field];
      }
      const changed = FIELDS.filter((f) => before[f] !== next[f]);
      if (changed.length === 0) return toTheaterDto(current);

      if (next.cityId !== before.cityId) {
        await this.assertActiveCity(tx, next.cityId);
      }
      if (next.name !== before.name || next.cityId !== before.cityId) {
        await this.assertNameFree(tx, companyId, next.cityId, next.name, id);
      }
      const theater = await tx.theater.update({
        where: { id },
        data: Object.fromEntries(changed.map((f) => [f, next[f]])),
        include: THEATER_INCLUDE,
      });
      await this.audit.record(tx, {
        actor,
        companyId,
        module: 'venues',
        action: 'theater.updated',
        entityType: 'theater',
        entityId: id,
        before: pick(before, changed),
        after: pick(next, changed),
        ip,
      });
      return toTheaterDto(theater);
    });
  }

  /**
   * Removes the theater and its screens from use (soft delete: past shows and bookings
   * keep pointing at them). Owner only. Refused while any of its screens has shows
   * that have not finished.
   */
  async remove(
    actor: AuditActor,
    companyId: string,
    id: string,
    ip?: string,
  ): Promise<void> {
    const scope = await this.scopes.forActor(actor, companyId);
    await this.prisma.$transaction(async (tx) => {
      const theater = await this.find(tx, companyId, id, scope);
      if (!scope.all) throw ownerOnly('remove');
      if (await this.shows.hasUpcoming({ theaterId: id }, tx)) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'This theater has upcoming shows. Cancel them or wait until they finish first',
        );
      }

      const now = new Date();
      await tx.theater.update({ where: { id }, data: { deletedAt: now } });
      const screens = await tx.screen.updateMany({
        where: { theaterId: id, companyId, deletedAt: null },
        data: { deletedAt: now },
      });
      await this.audit.record(tx, {
        actor,
        companyId,
        module: 'venues',
        action: 'theater.deleted',
        entityType: 'theater',
        entityId: id,
        before: { name: theater.name },
        after: { screensRemoved: screens.count },
        ip,
      });
    });
  }

  /** The company's live theater inside the caller's scope; anything else is a 404. */
  private async find(
    tx: Prisma.TransactionClient,
    companyId: string,
    id: string,
    scope: Awaited<ReturnType<TheaterScopeService['forActor']>>,
  ) {
    const theater = await tx.theater.findFirst({
      where: { id, companyId, deletedAt: null },
      include: THEATER_INCLUDE,
    });
    if (!theater || !canAccessTheater(scope, id)) {
      throw new DomainError(ErrorCode.NotFound, 'Theater not found');
    }
    return theater;
  }

  private async assertActiveCity(
    tx: Prisma.TransactionClient,
    cityId: string,
  ): Promise<void> {
    const city = await tx.city.findFirst({
      where: { id: cityId, isActive: true },
      select: { id: true },
    });
    if (!city) throw invalid('cityId', 'is not an active city');
  }

  /** A company does not run two theaters of the same name in one city (ignoring case). */
  private async assertNameFree(
    tx: Prisma.TransactionClient,
    companyId: string,
    cityId: string,
    name: string,
    exceptId?: string,
  ): Promise<void> {
    const clash = await tx.theater.findFirst({
      where: {
        companyId,
        cityId,
        deletedAt: null,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) {
      throw new DomainError(
        ErrorCode.TheaterExists,
        'You already have a theater with this name in that city',
      );
    }
  }
}

type Fields = Record<(typeof FIELDS)[number], string>;

const snapshot = (t: {
  name: string;
  address: string;
  pincode: string;
  cityId: string;
}): Fields => ({
  name: t.name,
  address: t.address,
  pincode: t.pincode,
  cityId: t.cityId,
});

const pick = (fields: Fields, keys: readonly (keyof Fields)[]) =>
  Object.fromEntries(keys.map((k) => [k, fields[k]])) as Prisma.InputJsonObject;
