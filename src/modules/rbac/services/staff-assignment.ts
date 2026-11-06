import { SystemRole } from '../../../common/auth/permissions.js';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Prisma } from '../../../generated/prisma/client.js';

const invalid = (field: string, message: string) =>
  new DomainError(ErrorCode.ValidationFailed, 'Request validation failed', {
    errors: [{ field, message }],
  });

/**
 * Checks that a role and theaters may be given to a company's staff: the role is a system
 * role or the company's own (never the owner role: a company has one owner, made at
 * onboarding), and every theater belongs to the company.
 */
export async function assertAssignable(
  tx: Prisma.TransactionClient,
  companyId: string,
  roleId: string | undefined,
  theaterIds: readonly string[] | undefined,
): Promise<void> {
  if (roleId) {
    const role = await tx.role.findFirst({
      where: { id: roleId, OR: [{ companyId: null }, { companyId }] },
      select: { name: true, companyId: true },
    });
    if (!role) throw invalid('roleId', 'is not a role this company can assign');
    if (role.companyId === null && role.name === SystemRole.CompanyOwner) {
      throw invalid('roleId', 'the owner role cannot be assigned');
    }
  }
  if (theaterIds?.length) {
    const found = await tx.theater.count({
      where: { id: { in: [...theaterIds] }, companyId, deletedAt: null },
    });
    if (found !== theaterIds.length) {
      throw invalid('theaterIds', 'must all be theaters of this company');
    }
  }
}

/** True when the error is a unique-constraint failure (a racing duplicate). */
export const isUniqueViolation = (error: unknown): boolean =>
  (error as { code?: string })?.code === 'P2002';
