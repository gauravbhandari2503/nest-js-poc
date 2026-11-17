import { calculatePrice, type PriceInput } from '../pricing.calculator.js';

const base: PriceInput = {
  seats: [],
  food: [],
  discountBps: 0,
  ticketTaxBps: 1800,
  foodTaxBps: 500,
};

describe('calculatePrice', () => {
  it('prices seats, discount, food and tax in the documented order', () => {
    // 2 seats at 250.00 with 10% off: net 225.00 each, tax 18% = 40.50 each.
    // Food: 2 x 120.00, tax 5% = 12.00.
    const result = calculatePrice({
      ...base,
      discountBps: 1000,
      seats: [
        { seatId: 'a', listPrice: 25000 },
        { seatId: 'b', listPrice: 25000 },
      ],
      food: [{ foodItemId: 'f', unitPrice: 12000, quantity: 2 }],
    });
    expect(result.seatsSubtotal).toBe(50000);
    expect(result.discountAmount).toBe(5000);
    expect(result.foodSubtotal).toBe(24000);
    expect(result.taxAmount).toBe(4050 + 4050 + 1200);
    expect(result.totalAmount).toBe(50000 - 5000 + 24000 + 9300);
  });

  it('rounds each line half up, not the total', () => {
    // 18% of 7 paise is 1.26, which rounds to 1 on every line.
    const result = calculatePrice({
      ...base,
      seats: Array.from({ length: 3 }, (_, i) => ({
        seatId: String(i),
        listPrice: 7,
      })),
    });
    expect(result.seats.map((s) => s.tax)).toEqual([1, 1, 1]);
    expect(result.taxAmount).toBe(3);
  });

  it('is zero for an empty basket', () => {
    const result = calculatePrice(base);
    expect(result.totalAmount).toBe(0);
  });

  it('rejects bad inputs', () => {
    expect(() => calculatePrice({ ...base, discountBps: 10001 })).toThrow(
      RangeError,
    );
    expect(() =>
      calculatePrice({
        ...base,
        food: [{ foodItemId: 'f', unitPrice: 100, quantity: 0 }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      calculatePrice({ ...base, seats: [{ seatId: 'a', listPrice: -1 }] }),
    ).toThrow(RangeError);
  });

  describe('properties (seeded random baskets)', () => {
    // Small deterministic generator so a failure is reproducible.
    let state = 123456789;
    const next = (max: number): number => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state % (max + 1);
    };

    it('total equals the sum of the lines; discount never exceeds list; lines are non-negative', () => {
      for (let run = 0; run < 500; run++) {
        const input: PriceInput = {
          seats: Array.from({ length: next(10) }, (_, i) => ({
            seatId: `s${i}`,
            listPrice: next(200_000),
          })),
          food: Array.from({ length: next(6) }, (_, i) => ({
            foodItemId: `f${i}`,
            unitPrice: next(50_000),
            quantity: next(9) + 1,
          })),
          discountBps: next(10_000),
          ticketTaxBps: next(10_000),
          foodTaxBps: next(10_000),
        };
        const r = calculatePrice(input);

        const linesTotal =
          r.seats.reduce((t, s) => t + s.net + s.tax, 0) +
          r.food.reduce((t, f) => t + f.lineTotal + f.tax, 0);
        expect(r.totalAmount).toBe(linesTotal);

        for (const seat of r.seats) {
          expect(seat.discount).toBeGreaterThanOrEqual(0);
          expect(seat.discount).toBeLessThanOrEqual(seat.listPrice);
          expect(seat.net).toBe(seat.listPrice - seat.discount);
          expect(seat.tax).toBeGreaterThanOrEqual(0);
        }
        expect(r.discountAmount).toBeLessThanOrEqual(r.seatsSubtotal);
      }
    });
  });
});
