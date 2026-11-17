import type { TaxRate } from '../../../generated/prisma/client.js';
import type { TaxRateDto } from './tax-rate.dto.js';

export const toTaxRateDto = (row: TaxRate, isCurrent: boolean): TaxRateDto => ({
  id: row.id,
  itemType: row.itemType,
  rateBps: row.rateBps,
  effectiveFrom: row.effectiveFrom,
  isCurrent,
  createdAt: row.createdAt,
});
