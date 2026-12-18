import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { FOOD_SLOTS } from '../domain/food-rules.js';
import type { PublicFoodMenuDto } from '../dto/food.dto.js';

/** The menu a customer sees at a show: what is on sale at that theater right now. */
@Injectable()
export class PublicFoodQueries {
  constructor(private readonly prisma: PrismaService) {}

  async menu(showId: string): Promise<PublicFoodMenuDto> {
    const show = await this.prisma.show.findFirst({
      where: {
        id: showId,
        screen: {
          deletedAt: null,
          theater: { deletedAt: null, company: { status: 'ACTIVE' } },
        },
      },
      select: { companyId: true, screen: { select: { theaterId: true } } },
    });
    if (!show) throw new DomainError(ErrorCode.NotFound, 'Show not found');

    const items = await this.prisma.foodItem.findMany({
      where: {
        companyId: show.companyId,
        deletedAt: null,
        isAvailable: true,
        OR: [{ theaterId: null }, { theaterId: show.screen.theaterId }],
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, price: true },
    });
    return { showId, items, slots: [...FOOD_SLOTS] };
  }
}
