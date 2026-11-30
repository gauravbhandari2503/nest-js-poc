import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Env } from '../../../config/env.validation.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { OutboxService } from '../../../infra/outbox/outbox.service.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import { CatalogLookupService } from '../../catalog/index.js';
import { TheaterScopeService } from '../../rbac/index.js';
import { VenueLookupService } from '../../venues/index.js';
import { SHOW_CANCELLED } from '../constants/show-events.js';
import { releaseProblems } from '../domain/release-date.js';
import { priceProblems } from '../domain/show-prices.js';
import {
  computeEndsAt,
  type FieldProblem,
  timingProblems,
} from '../domain/show-timing.js';
import type {
  CancelShowDto,
  CreateShowDto,
  SetShowPricesDto,
  ShowDto,
  UpdateShowDto,
} from '../dto/show.dto.js';
import { SHOW_INCLUDE, toShowDto } from '../dto/show.mapper.js';
import {
  findShowInScope,
  isOverlapViolation,
  overlapError,
} from '../utils/show-access.js';

const invalid = (problems: FieldProblem[]) =>
  new DomainError(ErrorCode.ValidationFailed, 'Request validation failed', {
    errors: problems,
  });

const locked = (message: string) =>
  new DomainError(ErrorCode.InvalidStateTransition, message);

@Injectable()
export class ShowService {
  private readonly cleaningBufferMinutes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly scopes: TheaterScopeService,
    private readonly venues: VenueLookupService,
    private readonly catalog: CatalogLookupService,
    private readonly outbox: OutboxService,
    config: ConfigService<Env, true>,
  ) {
    this.cleaningBufferMinutes = config.get('SHOW_CLEANING_BUFFER_MINUTES', {
      infer: true,
    });
  }

  /** Schedules a show with a price for every seat category of its screen. */
  async create(
    actor: AuditActor,
    companyId: string,
    dto: CreateShowDto,
    ip?: string,
  ): Promise<ShowDto> {
    const scope = await this.scopes.forActor(actor, companyId);
    const startsAt = new Date(dto.startsAt);
    return this.prisma
      .$transaction(async (tx) => {
        const screen = await this.venues.screenInScope(
          tx,
          companyId,
          dto.screenId,
          scope,
        );
        const movie = await this.catalog.liveMovie(dto.movieId, tx);
        const categoryIds = await this.venues.activeSeatCategoryIds(
          screen.id,
          tx,
        );

        const problems = [
          ...this.startProblems(startsAt),
          ...releaseProblems(startsAt, movie.releaseDate),
          ...timingProblems(dto, movie.durationMinutes),
          ...(categoryIds.length === 0
            ? [
                {
                  field: 'screenId',
                  message: 'has no seats yet; set up its layout first',
                },
              ]
            : priceProblems(categoryIds, dto.prices)),
        ];
        if (problems.length > 0) throw invalid(problems);

        const show = await tx.show.create({
          data: {
            companyId,
            screenId: screen.id,
            movieId: movie.id,
            startsAt,
            endsAt: computeEndsAt(
              startsAt,
              movie.durationMinutes,
              dto,
              this.cleaningBufferMinutes,
            ),
            intervalOffsetMinutes: dto.intervalOffsetMinutes,
            intervalDurationMinutes: dto.intervalDurationMinutes,
            prices: {
              create: dto.prices.map((p) => ({
                seatCategoryId: p.seatCategoryId,
                price: p.price,
              })),
            },
          },
          include: SHOW_INCLUDE,
        });
        await this.audit.record(tx, {
          actor,
          companyId,
          module: 'shows',
          action: 'show.created',
          entityType: 'show',
          entityId: show.id,
          after: {
            screenId: show.screenId,
            movieId: show.movieId,
            startsAt: show.startsAt.toISOString(),
            endsAt: show.endsAt.toISOString(),
            prices: dto.prices.map((p) => ({ ...p })),
          },
          ip,
        });
        return toShowDto(show);
      })
      .catch(rethrowOverlap);
  }

  /** Moves a show or changes its interval. Refused once anyone has a booking: cancel it instead. */
  async update(
    actor: AuditActor,
    companyId: string,
    id: string,
    dto: UpdateShowDto,
    ip?: string,
  ): Promise<ShowDto> {
    if (
      dto.startsAt === undefined &&
      dto.intervalOffsetMinutes === undefined &&
      dto.intervalDurationMinutes === undefined
    ) {
      throw invalid([{ field: 'body', message: 'send at least one field' }]);
    }
    const scope = await this.scopes.forActor(actor, companyId);
    return this.prisma
      .$transaction(async (tx) => {
        const current = await findShowInScope(tx, companyId, id, scope);
        this.assertEditable(current);

        const startsAt = dto.startsAt
          ? new Date(dto.startsAt)
          : current.startsAt;
        const timing = {
          intervalOffsetMinutes:
            dto.intervalOffsetMinutes ?? current.intervalOffsetMinutes,
          intervalDurationMinutes:
            dto.intervalDurationMinutes ?? current.intervalDurationMinutes,
        };
        const unchanged =
          startsAt.getTime() === current.startsAt.getTime() &&
          timing.intervalOffsetMinutes === current.intervalOffsetMinutes &&
          timing.intervalDurationMinutes === current.intervalDurationMinutes;
        if (unchanged) return toShowDto(current);

        const problems = [
          ...(dto.startsAt
            ? [
                ...this.startProblems(startsAt),
                ...releaseProblems(startsAt, current.movie.releaseDate),
              ]
            : []),
          ...timingProblems(timing, current.movie.durationMinutes),
        ];
        if (problems.length > 0) throw invalid(problems);

        if (await this.hasLiveBookings(tx, id)) {
          throw locked(
            'This show already has bookings; cancel it and schedule a new one instead',
          );
        }

        const endsAt = computeEndsAt(
          startsAt,
          current.movie.durationMinutes,
          timing,
          this.cleaningBufferMinutes,
        );
        const show = await tx.show.update({
          where: { id },
          data: { startsAt, endsAt, ...timing },
          include: SHOW_INCLUDE,
        });
        await this.audit.record(tx, {
          actor,
          companyId,
          module: 'shows',
          action: 'show.updated',
          entityType: 'show',
          entityId: id,
          before: {
            startsAt: current.startsAt.toISOString(),
            endsAt: current.endsAt.toISOString(),
            intervalOffsetMinutes: current.intervalOffsetMinutes,
            intervalDurationMinutes: current.intervalDurationMinutes,
          },
          after: {
            startsAt: show.startsAt.toISOString(),
            endsAt: show.endsAt.toISOString(),
            ...timing,
          },
          ip,
        });
        return toShowDto(show);
      })
      .catch(rethrowOverlap);
  }

  /**
   * Replaces the price list. Allowed while bookings exist: a booking copies its prices
   * when it is made, so the change only affects later buyers.
   */
  async setPrices(
    actor: AuditActor,
    companyId: string,
    id: string,
    dto: SetShowPricesDto,
    ip?: string,
  ): Promise<ShowDto> {
    const scope = await this.scopes.forActor(actor, companyId);
    return this.prisma.$transaction(async (tx) => {
      const current = await findShowInScope(tx, companyId, id, scope);
      this.assertEditable(current);
      const categoryIds = await this.venues.activeSeatCategoryIds(
        current.screenId,
        tx,
      );
      const problems = priceProblems(categoryIds, dto.prices);
      if (problems.length > 0) throw invalid(problems);

      const before = current.prices.map((p) => ({
        seatCategoryId: p.seatCategoryId,
        price: p.price,
      }));
      const same =
        before.length === dto.prices.length &&
        dto.prices.every(
          (p) =>
            before.find((b) => b.seatCategoryId === p.seatCategoryId)?.price ===
            p.price,
        );
      if (same) return toShowDto(current);

      await tx.showPrice.deleteMany({ where: { showId: id } });
      await tx.showPrice.createMany({
        data: dto.prices.map((p) => ({
          showId: id,
          seatCategoryId: p.seatCategoryId,
          price: p.price,
        })),
      });
      const show = await tx.show.findUniqueOrThrow({
        where: { id },
        include: SHOW_INCLUDE,
      });
      await this.audit.record(tx, {
        actor,
        companyId,
        module: 'shows',
        action: 'show.prices_replaced',
        entityType: 'show',
        entityId: id,
        before: { prices: before },
        after: { prices: dto.prices.map((p) => ({ ...p })) },
        ip,
      });
      return toShowDto(show);
    });
  }

  /**
   * Cancels a show that has not finished: records the state, frees the screen's slot and
   * emits `show.cancelled`, from which the refunds module refunds every paid booking.
   */
  async cancel(
    actor: AuditActor,
    companyId: string,
    id: string,
    dto: CancelShowDto,
    ip?: string,
  ): Promise<ShowDto> {
    const scope = await this.scopes.forActor(actor, companyId);
    return this.prisma.$transaction(async (tx) => {
      const current = await findShowInScope(tx, companyId, id, scope);
      if (current.status !== 'SCHEDULED' || current.endsAt <= new Date()) {
        throw locked(
          'Only a scheduled show that has not ended can be cancelled',
        );
      }
      const show = await tx.show.update({
        where: { id },
        data: { status: 'CANCELLED' },
        include: SHOW_INCLUDE,
      });
      await this.audit.record(tx, {
        actor,
        companyId,
        module: 'shows',
        action: 'show.cancelled',
        entityType: 'show',
        entityId: id,
        before: { status: current.status },
        after: { status: show.status, reason: dto.reason ?? null },
        ip,
      });
      // Refunding every booking is the refunds module's job, done from this event.
      await this.outbox.add(tx, {
        type: SHOW_CANCELLED,
        aggregateId: id,
        data: { showId: id, reason: dto.reason ?? null },
      });
      return toShowDto(show);
    });
  }

  private startProblems(startsAt: Date): FieldProblem[] {
    return startsAt.getTime() > Date.now()
      ? []
      : [{ field: 'startsAt', message: 'must be in the future' }];
  }

  private assertEditable(show: { status: string; startsAt: Date }): void {
    if (show.status !== 'SCHEDULED' || show.startsAt <= new Date()) {
      throw locked('Only a scheduled show that has not started can be changed');
    }
  }

  /** Bookings that still hold seats or money: pending checkouts and confirmed ones. */
  private async hasLiveBookings(
    tx: Prisma.TransactionClient,
    showId: string,
  ): Promise<boolean> {
    const count = await tx.booking.count({
      where: { showId, status: { in: ['PENDING', 'CONFIRMED'] } },
    });
    return count > 0;
  }
}

function rethrowOverlap(error: unknown): never {
  if (isOverlapViolation(error)) throw overlapError();
  throw error;
}
