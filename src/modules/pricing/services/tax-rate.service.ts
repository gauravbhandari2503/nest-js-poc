import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import type { CreateTaxRateDto, TaxRateDto } from '../dto/tax-rate.dto.js';
import { toTaxRateDto } from '../dto/tax-rate.mapper.js';
import { rateInForce } from '../domain/tax-rate.js';

const exists = () =>
  new DomainError(
    ErrorCode.TaxRateExists,
    'A rate for this item type already starts at that moment',
  );

@Injectable()
export class TaxRateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Adds a rate that takes effect at `effectiveFrom` (now by default). Never edits a row. */
  async add(
    actor: AuditActor,
    dto: CreateTaxRateDto,
    ip?: string,
  ): Promise<TaxRateDto> {
    const now = new Date();
    const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : now;
    // A rate dated in the past would change what "current" means for bookings already made.
    if (effectiveFrom < new Date(now.getTime() - 1000)) {
      throw new DomainError(
        ErrorCode.ValidationFailed,
        'Request validation failed',
        {
          errors: [
            {
              field: 'effectiveFrom',
              message: 'must not be in the past',
            },
          ],
        },
      );
    }

    return this.prisma
      .$transaction(async (tx) => {
        const clash = await tx.taxRate.findUnique({
          where: {
            itemType_effectiveFrom: { itemType: dto.itemType, effectiveFrom },
          },
          select: { id: true },
        });
        if (clash) throw exists();

        const row = await tx.taxRate.create({
          data: {
            itemType: dto.itemType,
            rateBps: dto.rateBps,
            effectiveFrom,
            createdBy: actor.id,
          },
        });
        await this.audit.record(tx, {
          actor,
          module: 'pricing',
          action: 'tax_rate.added',
          entityType: 'tax_rate',
          entityId: row.id,
          after: {
            itemType: row.itemType,
            rateBps: row.rateBps,
            effectiveFrom: row.effectiveFrom.toISOString(),
          },
          ip,
        });

        const rows = await tx.taxRate.findMany({
          where: { itemType: dto.itemType },
        });
        const current = rateInForce(rows, dto.itemType, new Date());
        return toTaxRateDto(row, current?.id === row.id);
      })
      .catch((error: unknown) => {
        if ((error as { code?: string })?.code === 'P2002') throw exists();
        throw error;
      });
  }
}
