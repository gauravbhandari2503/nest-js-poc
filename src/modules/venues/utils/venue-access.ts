import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { canAccessTheater, type TheaterScope } from '../../rbac/index.js';

type Db = Pick<Prisma.TransactionClient, 'screen' | 'theater'>;

const notFound = (what: string) =>
  new DomainError(ErrorCode.NotFound, `${what} not found`);

/** The company's live theater inside the caller's scope; anything else is a 404. */
export async function findTheaterInScope(
  db: Db,
  companyId: string,
  theaterId: string,
  scope: TheaterScope,
) {
  const theater = await db.theater.findFirst({
    where: { id: theaterId, companyId, deletedAt: null },
  });
  if (!theater || !canAccessTheater(scope, theater.id)) {
    throw notFound('Theater');
  }
  return theater;
}

/** The company's live screen, in a live theater inside the caller's scope; anything else is a 404. */
export async function findScreenInScope(
  db: Db,
  companyId: string,
  screenId: string,
  scope: TheaterScope,
) {
  const screen = await db.screen.findFirst({
    where: {
      id: screenId,
      companyId,
      deletedAt: null,
      theater: { deletedAt: null },
    },
  });
  if (!screen || !canAccessTheater(scope, screen.theaterId)) {
    throw notFound('Screen');
  }
  return screen;
}
