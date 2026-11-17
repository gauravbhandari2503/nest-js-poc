import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import {
  UPCOMING_SHOWS_LOOKUP,
  type UpcomingShowsLookup,
} from '../../../common/utils/upcoming-shows/upcoming-shows-lookup.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import { TheaterScopeService } from '../../rbac/index.js';
import { flattenLayout, planLayoutChange } from '../domain/seat-layout.js';
import type { ReplaceSeatLayoutDto } from '../dto/seat-layout.dto.js';
import { findScreenInScope } from '../utils/venue-access.js';

export interface LayoutChangeSummary {
  seatCount: number;
  created: number;
  updated: number;
  removed: number;
  retired: number;
}

@Injectable()
export class SeatLayoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly scopes: TheaterScopeService,
    @Inject(UPCOMING_SHOWS_LOOKUP)
    private readonly shows: UpcomingShowsLookup,
  ) {}

  /**
   * Replaces a screen's whole seat layout. A seat keeps its id when its row and number
   * stay, so existing bookings and prices still point at it. A seat that left the layout
   * is deleted, or only switched off when a booking refers to it. Everything happens in
   * one transaction, with the screen row locked so two edits cannot interleave. Refused
   * when it would give an upcoming show a seat category that show has no price for.
   */
  async replace(
    actor: AuditActor,
    companyId: string,
    screenId: string,
    dto: ReplaceSeatLayoutDto,
    ip?: string,
  ): Promise<LayoutChangeSummary> {
    const scope = await this.scopes.forActor(actor, companyId);
    const { seats: desired, issues } = flattenLayout(dto.rows);

    return this.prisma.$transaction(
      async (tx) => {
        await findScreenInScope(tx, companyId, screenId, scope);
        await tx.$queryRaw`SELECT id FROM screens WHERE id = ${screenId}::uuid FOR UPDATE`;

        const categoryIds = [...new Set(desired.map((s) => s.categoryId))];
        const known = await tx.seatCategory.findMany({
          where: { companyId, id: { in: categoryIds } },
          select: { id: true },
        });
        const knownIds = new Set(known.map((c) => c.id));
        const problems = [...issues];
        dto.rows.forEach((row, r) => {
          if (row.categoryId && !knownIds.has(row.categoryId)) {
            problems.push({
              field: `rows.${r}.categoryId`,
              message: 'is not a seat category of this company',
            });
          }
          row.seats.forEach((seat, s) => {
            if (seat.categoryId && !knownIds.has(seat.categoryId)) {
              problems.push({
                field: `rows.${r}.seats.${s}.categoryId`,
                message: 'is not a seat category of this company',
              });
            }
          });
        });
        if (problems.length > 0) {
          throw new DomainError(
            ErrorCode.ValidationFailed,
            'Request validation failed',
            { errors: problems },
          );
        }

        // A show needs a price for every category its screen sells. A layout that brings in
        // a category an upcoming show has no price for would leave unsellable seats.
        const unpriced = await this.shows.showsMissingPrice(
          screenId,
          categoryIds,
          tx,
        );
        if (unpriced.length > 0) {
          throw new DomainError(
            ErrorCode.InvalidStateTransition,
            'This layout uses a seat category that upcoming shows on this screen have no price for. Cancel those shows first',
            { showIds: unpriced },
          );
        }

        const existing = await tx.seat.findMany({ where: { screenId } });
        const wanted = new Set(
          desired.map((s) => `${s.rowLabel}\u0000${s.seatNumber}`),
        );
        const leaving = existing
          .filter((s) => !wanted.has(`${s.rowLabel}\u0000${s.seatNumber}`))
          .map((s) => s.id);
        const referenced = leaving.length
          ? await tx.bookingSeat.findMany({
              where: { seatId: { in: leaving } },
              select: { seatId: true },
              distinct: ['seatId'],
            })
          : [];
        const plan = planLayoutChange(
          existing.map((s) => ({
            id: s.id,
            rowLabel: s.rowLabel,
            seatNumber: s.seatNumber,
            colIndex: s.colIndex,
            seatCategoryId: s.seatCategoryId,
            isActive: s.isActive,
          })),
          desired,
          new Set(referenced.map((r) => r.seatId)),
        );

        if (plan.create.length) {
          await tx.seat.createMany({
            data: plan.create.map((s) => ({
              companyId,
              screenId,
              seatCategoryId: s.categoryId,
              rowLabel: s.rowLabel,
              seatNumber: s.seatNumber,
              colIndex: s.colIndex,
            })),
          });
        }
        for (const seat of plan.update) {
          await tx.seat.update({
            where: { id: seat.id },
            data: {
              colIndex: seat.colIndex,
              seatCategoryId: seat.categoryId,
              isActive: true,
            },
          });
        }
        if (plan.remove.length) {
          await tx.seat.deleteMany({ where: { id: { in: plan.remove } } });
        }
        if (plan.retire.length) {
          await tx.seat.updateMany({
            where: { id: { in: plan.retire } },
            data: { isActive: false },
          });
        }

        const summary: LayoutChangeSummary = {
          seatCount: desired.length,
          created: plan.create.length,
          updated: plan.update.length,
          removed: plan.remove.length,
          retired: plan.retire.length,
        };
        if (
          summary.created +
            summary.updated +
            summary.removed +
            summary.retired >
          0
        ) {
          await this.audit.record(tx, {
            actor,
            companyId,
            module: 'venues',
            action: 'screen.layout_replaced',
            entityType: 'screen',
            entityId: screenId,
            after: { ...summary },
            ip,
          });
        }
        return summary;
      },
      { timeout: 20_000 },
    );
  }
}
