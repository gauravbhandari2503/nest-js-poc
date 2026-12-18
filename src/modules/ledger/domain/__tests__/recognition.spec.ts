import {
  type BookingParts,
  recognitionLines,
  splitRetained,
} from '../recognition.js';

const sum = (p: BookingParts) =>
  p.ticketBase + p.ticketTax + p.foodBase + p.foodTax;
const total = (p: BookingParts) => sum(p);
const amountOf = (lines: ReturnType<typeof recognitionLines>, type: string) =>
  lines.find((l) => l.entryType === type)?.amount ?? 0;

describe('ledger recognition', () => {
  // The worked example in the design: 2 seats at Rs 250 with 10% off, Rs 240 of food,
  // 10% commission, 18% ticket tax and 5% food tax.
  const example: BookingParts = {
    ticketBase: 45000,
    ticketTax: 8100,
    foodBase: 24000,
    foodTax: 1200,
  };

  describe('an untouched booking', () => {
    it('gives the platform its commission on the pre-tax parts and the company the rest', () => {
      const lines = recognitionLines(example, total(example), 1000);
      expect(amountOf(lines, 'TICKET_COMMISSION')).toBe(4500);
      expect(amountOf(lines, 'FOOD_COMMISSION')).toBe(2400);
      expect(amountOf(lines, 'TICKET_PAYOUT')).toBe(45000 - 4500 + 8100);
      expect(amountOf(lines, 'FOOD_PAYOUT')).toBe(24000 - 2400 + 1200);
    });

    it('accounts for every paise: payouts plus commission equal what the customer paid', () => {
      const lines = recognitionLines(example, total(example), 1000);
      expect(lines.reduce((n, l) => n + l.amount, 0)).toBe(total(example));
    });

    it('never takes commission on tax', () => {
      const taxOnly: BookingParts = {
        ticketBase: 0,
        ticketTax: 5000,
        foodBase: 0,
        foodTax: 700,
      };
      const lines = recognitionLines(taxOnly, total(taxOnly), 5000);
      expect(lines.filter((l) => l.account === 'PLATFORM_INCOME')).toEqual([]);
      expect(lines.reduce((n, l) => n + l.amount, 0)).toBe(5700);
    });

    it('leaves out lines that are zero (no food, no commission)', () => {
      const seatsOnly: BookingParts = {
        ticketBase: 20000,
        ticketTax: 3600,
        foodBase: 0,
        foodTax: 0,
      };
      const lines = recognitionLines(seatsOnly, total(seatsOnly), 1000);
      expect(lines.map((l) => l.entryType)).toEqual([
        'TICKET_PAYOUT',
        'TICKET_COMMISSION',
      ]);
      expect(
        recognitionLines(seatsOnly, total(seatsOnly), 0).map(
          (l) => l.entryType,
        ),
      ).toEqual(['TICKET_PAYOUT']);
    });

    it('rounds commission half up, per part', () => {
      const odd: BookingParts = {
        ticketBase: 105,
        ticketTax: 0,
        foodBase: 105,
        foodTax: 0,
      };
      // 10% of 105 is 10.5: each rounds up to 11, so 22 in all.
      const lines = recognitionLines(odd, 210, 1000);
      expect(amountOf(lines, 'TICKET_COMMISSION')).toBe(11);
      expect(amountOf(lines, 'FOOD_COMMISSION')).toBe(11);
    });
  });

  describe('after a partial refund', () => {
    it('keeps the split exact whatever the refund', () => {
      for (let retained = 0; retained <= total(example); retained += 337) {
        const kept = splitRetained(example, retained);
        expect(sum(kept)).toBe(retained);
        for (const part of Object.values(kept))
          expect(part).toBeGreaterThanOrEqual(0);
      }
      expect(sum(splitRetained(example, total(example) - 1))).toBe(
        total(example) - 1,
      );
    });

    it('shares the money in proportion to the parts, with leftovers to the largest remainders', () => {
      const parts: BookingParts = {
        ticketBase: 100,
        ticketTax: 100,
        foodBase: 100,
        foodTax: 100,
      };
      // 3 paise over 4 equal parts: each floor is 0, the 3 leftovers go to the first three.
      expect(splitRetained(parts, 3)).toEqual({
        ticketBase: 1,
        ticketTax: 1,
        foodBase: 1,
        foodTax: 0,
      });
      expect(splitRetained(parts, 200)).toEqual({
        ticketBase: 50,
        ticketTax: 50,
        foodBase: 50,
        foodTax: 50,
      });
    });

    it('commission is only on what the company kept', () => {
      // Half refunded: half of every part is kept, so half the commission.
      const kept = recognitionLines(example, total(example) / 2, 1000);
      expect(amountOf(kept, 'TICKET_COMMISSION')).toBe(2250);
      expect(amountOf(kept, 'FOOD_COMMISSION')).toBe(1200);
      expect(kept.reduce((n, l) => n + l.amount, 0)).toBe(total(example) / 2);
    });

    it('gives nothing when everything was refunded', () => {
      expect(recognitionLines(example, 0, 1000)).toEqual([]);
    });
  });

  describe('safety', () => {
    it('refuses a retained amount outside the booking', () => {
      expect(() => splitRetained(example, -1)).toThrow(RangeError);
      expect(() => splitRetained(example, total(example) + 1)).toThrow(
        RangeError,
      );
    });

    it('does not lose precision on very large bookings', () => {
      const big: BookingParts = {
        ticketBase: 4_000_000_000,
        ticketTax: 720_000_000,
        foodBase: 1_000_000_000,
        foodTax: 50_000_000,
      };
      const retained = total(big) - 12_345_679;
      expect(sum(splitRetained(big, retained))).toBe(retained);
    });
  });

  describe('property: the lines always add up to what was retained', () => {
    // A small seeded generator keeps this repeatable.
    let seed = 20261130;
    const rand = (max: number) => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return Math.floor((seed / 4294967296) * (max + 1));
    };

    it('holds for random bookings, refunds and rates', () => {
      for (let i = 0; i < 2000; i++) {
        const parts: BookingParts = {
          ticketBase: rand(500_000),
          ticketTax: rand(90_000),
          foodBase: rand(200_000),
          foodTax: rand(10_000),
        };
        const retained = rand(total(parts));
        const lines = recognitionLines(parts, retained, rand(10_000));
        expect(lines.reduce((n, l) => n + l.amount, 0)).toBe(retained);
        for (const line of lines) expect(line.amount).toBeGreaterThan(0);
      }
    });
  });
});
