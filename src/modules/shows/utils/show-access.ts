import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { canAccessTheater, type TheaterScope } from '../../rbac/index.js';
import { SHOW_INCLUDE, type ShowWithDetails } from '../dto/show.mapper.js';

type Db = Pick<Prisma.TransactionClient, 'show'>;

/** The company's show, in a theater inside the caller's scope; anything else is a 404. */
export async function findShowInScope(
  db: Db,
  companyId: string,
  id: string,
  scope: TheaterScope,
): Promise<ShowWithDetails> {
  const show = await db.show.findFirst({
    where: { id, companyId },
    include: SHOW_INCLUDE,
  });
  if (!show || !canAccessTheater(scope, show.screen.theater.id)) {
    throw new DomainError(ErrorCode.NotFound, 'Show not found');
  }
  return show;
}

/**
 * The database rejects a show whose time range overlaps another live show on the screen
 * (`shows_no_overlap`, an exclusion constraint, SQLSTATE 23P01). Two owners racing for
 * the same slot both pass any pre-check, so this is the only reliable signal.
 */
export function isOverlapViolation(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const e = current as {
      code?: unknown;
      message?: unknown;
      cause?: unknown;
      meta?: unknown;
    };
    if (e.code === '23P01') return true;
    if (
      typeof e.message === 'string' &&
      (e.message.includes('shows_no_overlap') || e.message.includes('23P01'))
    ) {
      return true;
    }
    if (e.meta && JSON.stringify(e.meta).includes('shows_no_overlap')) {
      return true;
    }
    current = e.cause;
  }
  return false;
}

export const overlapError = () =>
  new DomainError(
    ErrorCode.ShowOverlap,
    'Another show on this screen overlaps this time (cleaning time between shows is included)',
  );
