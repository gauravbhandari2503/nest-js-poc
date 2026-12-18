import type { Prisma } from '../../../generated/prisma/client.js';
import type { FoodItemDto } from './food.dto.js';

export const FOOD_INCLUDE = {
  theater: { select: { id: true, name: true } },
} satisfies Prisma.FoodItemInclude;

export type FoodRow = Prisma.FoodItemGetPayload<{
  include: typeof FOOD_INCLUDE;
}>;

export const toFoodItemDto = (row: FoodRow): FoodItemDto => ({
  id: row.id,
  name: row.name,
  price: row.price,
  theater: row.theater,
  isAvailable: row.isAvailable,
  createdAt: row.createdAt,
});
