import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';

type Db = Pick<Prisma.TransactionClient, 'movie'>;

/** What other modules (shows) may ask the catalog module. Read-only. */
@Injectable()
export class CatalogLookupService {
  constructor(private readonly prisma: PrismaService) {}

  /** A movie still listed in the catalog; a removed or unknown one is a 404. */
  async liveMovie(
    id: string,
    db: Db = this.prisma,
  ): Promise<{
    id: string;
    title: string;
    durationMinutes: number;
    releaseDate: Date;
  }> {
    const movie = await db.movie.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        title: true,
        durationMinutes: true,
        releaseDate: true,
      },
    });
    if (!movie) throw new DomainError(ErrorCode.NotFound, 'Movie not found');
    return movie;
  }
}
