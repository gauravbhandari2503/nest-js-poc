import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import type { CreateAdjustmentDto, LedgerEntryDto } from '../dto/ledger.dto.js';
import { ENTRY_INCLUDE, toLedgerEntryDto } from '../dto/ledger.mapper.js';

/**
 * A correction to the books. The ledger is never edited: a mistake is fixed by a new
 * `ADJUSTMENT` entry (positive or negative) that says why. Taken under the same company lock
 * as a payout, so the two cannot interleave.
 */
@Injectable()
export class LedgerAdjustmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async adjust(
    actor: AuditActor,
    dto: CreateAdjustmentDto,
    ip?: string,
  ): Promise<LedgerEntryDto> {
    if (dto.amount === 0) {
      throw new DomainError(
        ErrorCode.ValidationFailed,
        'Request validation failed',
        {
          errors: [{ field: 'amount', message: 'cannot be zero' }],
        },
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM companies WHERE id = ${dto.companyId}::uuid FOR UPDATE`;
      if (locked.length === 0) {
        throw new DomainError(ErrorCode.NotFound, 'Company not found');
      }
      const entry = await tx.ledgerEntry.create({
        data: {
          account: dto.account,
          entryType: 'ADJUSTMENT',
          companyId: dto.companyId,
          amount: dto.amount,
          memo: dto.memo,
          createdBy: actor.id,
        },
        include: ENTRY_INCLUDE,
      });
      await this.audit.record(tx, {
        actor,
        companyId: dto.companyId,
        module: 'ledger',
        action: 'ledger.adjusted',
        entityType: 'ledger_entry',
        entityId: entry.id,
        after: { account: dto.account, amount: dto.amount, memo: dto.memo },
        ip,
      });
      return toLedgerEntryDto(entry);
    });
  }
}
