import { priceProblems } from '../show-prices.js';

describe('priceProblems', () => {
  const screen = ['gold', 'silver'];

  it('accepts exactly one price per category', () => {
    expect(
      priceProblems(screen, [
        { seatCategoryId: 'silver', price: 15000 },
        { seatCategoryId: 'gold', price: 25000 },
      ]),
    ).toEqual([]);
  });

  it('reports a missing category', () => {
    const problems = priceProblems(screen, [
      { seatCategoryId: 'gold', price: 25000 },
    ]);
    expect(problems).toHaveLength(1);
    expect(problems[0]?.message).toContain('silver');
  });

  it('reports unknown and repeated categories with their index', () => {
    const problems = priceProblems(screen, [
      { seatCategoryId: 'gold', price: 1 },
      { seatCategoryId: 'gold', price: 2 },
      { seatCategoryId: 'balcony', price: 3 },
      { seatCategoryId: 'silver', price: 4 },
    ]);
    expect(problems.map((p) => p.field)).toEqual([
      'prices.1.seatCategoryId',
      'prices.2.seatCategoryId',
    ]);
  });
});
