/**
 * Which theaters of the company a caller may act on: all of them (the super admin and the
 * owner) or only the ones assigned to them in `staff_theaters`.
 */
export type TheaterScope =
  { all: true } | { all: false; theaterIds: readonly string[] };

export const canAccessTheater = (
  scope: TheaterScope,
  theaterId: string,
): boolean => scope.all || scope.theaterIds.includes(theaterId);
