import { rateInForce, type TaxRateRow } from '../tax-rate.js';

const row = (
  itemType: TaxRateRow['itemType'],
  rateBps: number,
  from: string,
): TaxRateRow => ({ itemType, rateBps, effectiveFrom: new Date(from) });

describe('rateInForce', () => {
  const rows = [
    row('TICKET', 1800, '2026-01-01T00:00:00Z'),
    row('TICKET', 1200, '2026-07-01T00:00:00Z'),
    row('FOOD', 500, '2026-01-01T00:00:00Z'),
  ];

  it('picks the latest row that has started', () => {
    const at = new Date('2026-08-01T00:00:00Z');
    expect(rateInForce(rows, 'TICKET', at)?.rateBps).toBe(1200);
  });

  it('keeps the older rate before a newer one starts', () => {
    const at = new Date('2026-06-30T23:59:59Z');
    expect(rateInForce(rows, 'TICKET', at)?.rateBps).toBe(1800);
  });

  it('applies a rate from the exact moment it takes effect', () => {
    const at = new Date('2026-07-01T00:00:00Z');
    expect(rateInForce(rows, 'TICKET', at)?.rateBps).toBe(1200);
  });

  it('is undefined before the first row and for a type with no rows', () => {
    expect(
      rateInForce(rows, 'TICKET', new Date('2025-12-31T00:00:00Z')),
    ).toBeUndefined();
    expect(rateInForce(rows, 'MEMBERSHIP', new Date())).toBeUndefined();
  });
});
