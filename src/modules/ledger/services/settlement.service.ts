import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import type { RecordSettlementDto, SettlementDto } from '../dto/ledger.dto.js';
import { SETTLEMENT_INCLUDE, toSettlementDto } from '../dto/ledger.mapper.js';

const fieldError = (field: string, message: string) =>
  new DomainError(ErrorCode.ValidationFailed, 'Request validation failed', {
    errors: [{ field, message }],
  });

const dateOf = (value: string): Date | null => {
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value)
    ? d
    : null;
};

const exists = () =>
  new DomainError(
    ErrorCode.SettlementExists,
    'A payout with this bank reference was already recorded',
  );

/**
 * Records a manual bank payout to a company. The payout and its negative ledger entry are
 * written together, under a lock on the company's row, after checking the amount against the
 * balance read inside the lock. Two payouts racing for the same money therefore cannot both
 * pass: the second sees the balance the first left.
 */
@Injectable()
export class SettlementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async record(
    actor: AuditActor,
    dto: RecordSettlementDto,
    ip?: string,
  ): Promise<SettlementDto> {
    const periodStart = dateOf(dto.periodStart);
    const periodEnd = dateOf(dto.periodEnd);
    if (!periodStart) throw fieldError('periodStart', 'must be a real date');
    if (!periodEnd) throw fieldError('periodEnd', 'must be a real date');
    if (periodEnd < periodStart) {
      throw fieldError('periodEnd', 'must not be before periodStart');
    }
    const paidAt = dto.paidAt ? new Date(dto.paidAt) : new Date();
    if (paidAt.getTime() > Date.now() + 60_000) {
      throw fieldError('paidAt', 'cannot be in the future');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM companies WHERE id = ${dto.companyId}::uuid FOR UPDATE`;
        if (locked.length === 0) {
          throw new DomainError(ErrorCode.NotFound, 'Company not found');
        }
        const taken = await tx.settlement.findUnique({
          where: { bankReference: dto.bankReference },
          select: { id: true },
        });
        if (taken) throw exists();

        const sum = await tx.ledgerEntry.aggregate({
          where: { companyId: dto.companyId, account: 'COMPANY_PAYABLE' },
          _sum: { amount: true },
        });
        const balance = sum._sum.amount ?? 0;
        if (dto.amount > balance) {
          throw new DomainError(
            ErrorCode.SettlementExceedsBalance,
            'The payout is more than the company is owed',
            { balance },
          );
        }

        const settlement = await tx.settlement.create({
          data: {
            companyId: dto.companyId,
            amount: dto.amount,
            periodStart,
            periodEnd,
            bankReference: dto.bankReference,
            paidAt,
            recordedBy: actor.id,
            note: dto.note ?? null,
          },
          include: SETTLEMENT_INCLUDE,
        });
        await tx.ledgerEntry.create({
          data: {
            account: 'COMPANY_PAYABLE',
            entryType: 'SETTLEMENT',
            companyId: dto.companyId,
            amount: -dto.amount,
            settlementId: settlement.id,
            createdBy: actor.id,
            memo: `Payout ${dto.bankReference}`,
          },
        });
        await this.audit.record(tx, {
          actor,
          companyId: dto.companyId,
          module: 'ledger',
          action: 'settlement.recorded',
          entityType: 'settlement',
          entityId: settlement.id,
          after: {
            amount: dto.amount,
            bankReference: dto.bankReference,
            periodStart: dto.periodStart,
            periodEnd: dto.periodEnd,
            balanceBefore: balance,
          },
          ip,
        });
        return toSettlementDto(settlement);
      });
    } catch (error) {
      // The unique index is the last word if two payouts with one reference race.
      if (String(error).includes('settlements_bank_reference_key')) {
        throw exists();
      }
      throw error;
    }
  }
}
