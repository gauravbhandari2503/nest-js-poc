import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { TheaterScope } from '../../rbac/index.js';
import { findScreenInScope } from '../utils/venue-access.js';

type Db = Pick<Prisma.TransactionClient, 'screen' | 'theater' | 'seat'>;

/** What other modules (shows, booking) may ask the venues module. Read-only. */
@Injectable()
export class VenueLookupService {
  constructor(private readonly prisma: PrismaService) {}

  /** The company's live screen inside the caller's theater scope; anything else is a 404. */
  screenInScope(
    db: Db,
    companyId: string,
    screenId: string,
    scope: TheaterScope,
  ): Promise<{ id: string; theaterId: string; name: string }> {
    return findScreenInScope(db, companyId, screenId, scope);
  }

  /** The seat categories used by the screen's active seats: every one needs a show price. */
  async activeSeatCategoryIds(
    screenId: string,
    db: Db = this.prisma,
  ): Promise<string[]> {
    const rows = await db.seat.findMany({
      where: { screenId, isActive: true },
      distinct: ['seatCategoryId'],
      select: { seatCategoryId: true },
    });
    return rows.map((row) => row.seatCategoryId);
  }
}
