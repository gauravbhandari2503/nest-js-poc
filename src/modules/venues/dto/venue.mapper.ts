import type { Screen, SeatCategory } from '../../../generated/prisma/client.js';
import type { ScreenDto } from './screen.dto.js';
import type { SeatCategoryDto } from './seat-category.dto.js';

export const SCREEN_INCLUDE = {
  _count: { select: { seats: { where: { isActive: true } } } },
} as const;

export const toScreenDto = (
  screen: Screen & { _count: { seats: number } },
): ScreenDto => ({
  id: screen.id,
  theaterId: screen.theaterId,
  name: screen.name,
  seatCount: screen._count.seats,
  createdAt: screen.createdAt,
});

export const toSeatCategoryDto = (c: SeatCategory): SeatCategoryDto => ({
  id: c.id,
  name: c.name,
  sortOrder: c.sortOrder,
});
