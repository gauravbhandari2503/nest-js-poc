import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { isInForce } from '../domain/membership-rules.js';

type Db = Pick<Prisma.TransactionClient, 'customerMembership'>;

/** What booking asks the memberships module: does this customer get a discount at this company? */
@Injectable()
export class MembershipLookupService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The customer's membership with the company that is in force right now, or null. The
   * discount comes from the membership itself (fixed when it was bought), not from the plan.
   */
  async activeDiscount(
    customerId: string,
    companyId: string,
    now: Date,
    db: Db = this.prisma,
  ): Promise<{ customerMembershipId: string; discountBps: number } | null> {
    const rows = await db.customerMembership.findMany({
      where: {
        customerId,
        companyId,
        status: 'ACTIVE',
        startsAt: { lte: now },
        endsAt: { gt: now },
      },
      select: {
        id: true,
        discountBps: true,
        status: true,
        startsAt: true,
        endsAt: true,
      },
    });
    // Normally one (a second purchase is refused while one is in force); the best wins if not.
    const best = rows
      .filter((m) => isInForce(m, now))
      .sort((a, b) => b.discountBps - a.discountBps)[0];
    return best
      ? { customerMembershipId: best.id, discountBps: best.discountBps }
      : null;
  }
}
