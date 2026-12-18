import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';

const BATCH = 200;

/**
 * Closes shows that have ended: the show becomes `COMPLETED` and its paid bookings become
 * `COMPLETED` too, which is when their money becomes earnable (see `LedgerRecognitionService`).
 * Idempotent: only a `SCHEDULED` show and a `CONFIRMED` booking move.
 */
@Injectable()
export class ShowCompletionService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Returns how many shows were completed. `companyId` limits the run to one company (the
   * tests share a database with other test files; the worker never passes it).
   */
  async completeEnded(now = new Date(), companyId?: string): Promise<number> {
    let total = 0;
    for (;;) {
      const ended = await this.prisma.show.findMany({
        where: {
          status: 'SCHEDULED',
          endsAt: { lte: now },
          ...(companyId ? { companyId } : {}),
        },
        select: { id: true },
        orderBy: { endsAt: 'asc' },
        take: BATCH,
      });
      if (ended.length === 0) return total;
      const ids = ended.map((show) => show.id);
      const done = await this.prisma.$transaction(async (tx) => {
        const shows = await tx.show.updateMany({
          where: { id: { in: ids }, status: 'SCHEDULED', endsAt: { lte: now } },
          data: { status: 'COMPLETED' },
        });
        await tx.booking.updateMany({
          where: { showId: { in: ids }, status: 'CONFIRMED' },
          data: { status: 'COMPLETED', completedAt: now },
        });
        return shows.count;
      });
      total += done;
      if (ended.length < BATCH || done === 0) return total;
    }
  }
}
