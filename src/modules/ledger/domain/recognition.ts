import { applyBps } from '../../../common/utils/money/index.js';

/** The four parts of a booking's total, all in paise. They add up to `totalAmount`. */
export interface BookingParts {
  /** Seats after any membership discount, before tax. The base of the ticket commission. */
  ticketBase: number;
  ticketTax: number;
  /** Food before tax. The base of the food commission. */
  foodBase: number;
  foodTax: number;
}

/**
 * Splits `retained` (what the company keeps after refunds) across the four parts in
 * proportion to their own sizes, so the pieces always add up to exactly `retained`. Each
 * part gets the floor of its share and the leftover paise go to the largest remainders
 * (earlier part first on a tie). For an untouched booking `retained` is the total and every
 * part is returned as it came in.
 */
export function splitRetained(
  parts: BookingParts,
  retained: number,
): BookingParts {
  const keys = ['ticketBase', 'ticketTax', 'foodBase', 'foodTax'] as const;
  const total = keys.reduce((sum, k) => sum + parts[k], 0);
  if (retained < 0 || retained > total) {
    throw new RangeError('retained must be between 0 and the booking total');
  }
  if (retained === total) return { ...parts };
  if (total === 0)
    return { ticketBase: 0, ticketTax: 0, foodBase: 0, foodTax: 0 };

  // BigInt: retained x part can pass 2^53 for large bookings.
  const shares = keys.map((key, index) => {
    const numerator = BigInt(retained) * BigInt(parts[key]);
    return {
      index,
      floor: Number(numerator / BigInt(total)),
      remainder: numerator % BigInt(total),
    };
  });
  let left = retained - shares.reduce((sum, s) => sum + s.floor, 0);
  const byRemainder = [...shares].sort((a, b) =>
    a.remainder === b.remainder
      ? a.index - b.index
      : a.remainder > b.remainder
        ? -1
        : 1,
  );
  for (const share of byRemainder) {
    if (left === 0) break;
    share.floor += 1;
    left -= 1;
  }
  const out = [0, 0, 0, 0];
  for (const share of shares) out[share.index] = share.floor;
  return {
    ticketBase: out[0]!,
    ticketTax: out[1]!,
    foodBase: out[2]!,
    foodTax: out[3]!,
  };
}

export interface LedgerLine {
  account: 'COMPANY_PAYABLE' | 'PLATFORM_INCOME';
  entryType:
    'TICKET_PAYOUT' | 'TICKET_COMMISSION' | 'FOOD_PAYOUT' | 'FOOD_COMMISSION';
  /** Positive: it increases the account. */
  amount: number;
}

/**
 * The ledger lines for a booking once its show has ended. Commission is on the pre-tax
 * part only (never on tax, never on money refunded); the rest of each part, tax included,
 * is owed to the company. A line of zero is left out. The lines add up to `retained`.
 */
export function recognitionLines(
  parts: BookingParts,
  retained: number,
  commissionBps: number,
): LedgerLine[] {
  const kept = splitRetained(parts, retained);
  const ticketCommission = applyBps(kept.ticketBase, commissionBps);
  const foodCommission = applyBps(kept.foodBase, commissionBps);
  const lines: LedgerLine[] = [
    {
      account: 'COMPANY_PAYABLE',
      entryType: 'TICKET_PAYOUT',
      amount: kept.ticketBase - ticketCommission + kept.ticketTax,
    },
    {
      account: 'PLATFORM_INCOME',
      entryType: 'TICKET_COMMISSION',
      amount: ticketCommission,
    },
    {
      account: 'COMPANY_PAYABLE',
      entryType: 'FOOD_PAYOUT',
      amount: kept.foodBase - foodCommission + kept.foodTax,
    },
    {
      account: 'PLATFORM_INCOME',
      entryType: 'FOOD_COMMISSION',
      amount: foodCommission,
    },
  ];
  return lines.filter((line) => line.amount !== 0);
}
