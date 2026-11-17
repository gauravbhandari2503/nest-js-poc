import { Injectable } from '@nestjs/common';
import type { UserKind } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { TheaterScope } from '../domain/theater-scope.js';

/**
 * Answers "which theaters may this person act on?" for company routes. Permissions say
 * what someone may do; this says where. The super admin and the owner reach every
 * theater; any other staff member only the theaters assigned to them (none if none).
 * Every list and every by-id lookup of theater data applies it.
 */
@Injectable()
export class TheaterScopeService {
  constructor(private readonly prisma: PrismaService) {}

  async forActor(
    actor: { id: string; kind: UserKind },
    companyId: string,
  ): Promise<TheaterScope> {
    if (actor.kind === 'SUPER_ADMIN') return { all: true };
    const staff = await this.prisma.companyStaff.findFirst({
      where: { userId: actor.id, companyId },
      select: { isOwner: true, theaters: { select: { theaterId: true } } },
    });
    if (!staff) return { all: false, theaterIds: [] };
    if (staff.isOwner) return { all: true };
    return {
      all: false,
      theaterIds: staff.theaters.map((t) => t.theaterId),
    };
  }
}
