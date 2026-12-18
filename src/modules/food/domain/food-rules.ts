export const FOOD_NAME_MAX = 80;
/** Rs 1,00,000 in paise: far above any menu price, low enough to catch a typo. */
export const MAX_FOOD_PRICE_PAISE = 10_000_000;

/** When food is brought: before the interval or after it. Fulfilled by the theater by hand. */
export const FOOD_SLOTS = ['PRE_INTERVAL', 'POST_INTERVAL'] as const;
export type FoodSlotValue = (typeof FOOD_SLOTS)[number];

/** One booking carries at most this many food lines, and at most this many of one item. */
export const MAX_FOOD_LINES = 20;
export const MAX_FOOD_QUANTITY = 20;

/** Whether a menu item is sold at a theater: company-wide items everywhere, others only at their own. */
export const soldAtTheater = (
  itemTheaterId: string | null,
  theaterId: string,
): boolean => itemTheaterId === null || itemTheaterId === theaterId;
