export const TAX_ITEM_TYPES = ['TICKET', 'FOOD', 'MEMBERSHIP'] as const;
export type TaxItemTypeValue = (typeof TAX_ITEM_TYPES)[number];

export type TaxRates = Record<TaxItemTypeValue, number>;

export interface TaxRateRow {
  itemType: TaxItemTypeValue;
  rateBps: number;
  effectiveFrom: Date;
}

/**
 * The rate in force at `at`: the row with the greatest `effectiveFrom` that is not after
 * it. Undefined when nothing applies yet.
 */
export function rateInForce<Row extends TaxRateRow>(
  rows: readonly Row[],
  itemType: TaxItemTypeValue,
  at: Date,
): Row | undefined {
  let best: Row | undefined;
  for (const row of rows) {
    if (row.itemType !== itemType || row.effectiveFrom > at) continue;
    if (!best || row.effectiveFrom > best.effectiveFrom) best = row;
  }
  return best;
}
