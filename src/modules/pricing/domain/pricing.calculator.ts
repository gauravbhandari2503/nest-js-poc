import {
  applyBps,
  type Bps,
  type Paise,
} from '../../../common/utils/money/index.js';

export interface SeatPriceInput {
  seatId: string;
  /** Show price of the seat's category, before any discount. */
  listPrice: Paise;
}

export interface FoodLineInput {
  foodItemId: string;
  unitPrice: Paise;
  quantity: number;
}

export interface PriceInput {
  seats: readonly SeatPriceInput[];
  food: readonly FoodLineInput[];
  /** Membership discount, applied to seats only. 0 when the customer has no active membership. */
  discountBps: Bps;
  ticketTaxBps: Bps;
  foodTaxBps: Bps;
}

export interface PricedSeat {
  seatId: string;
  listPrice: Paise;
  discount: Paise;
  /** `listPrice - discount`: the amount tax and commission are worked out on. */
  net: Paise;
  tax: Paise;
}

export interface PricedFoodLine {
  foodItemId: string;
  unitPrice: Paise;
  quantity: number;
  lineTotal: Paise;
  tax: Paise;
}

/** The snapshot a booking stores. Every total is a sum of already rounded lines. */
export interface PriceBreakdown {
  seats: PricedSeat[];
  food: PricedFoodLine[];
  seatsSubtotal: Paise;
  discountAmount: Paise;
  foodSubtotal: Paise;
  taxAmount: Paise;
  /** `seatsSubtotal - discountAmount + foodSubtotal + taxAmount`. */
  totalAmount: Paise;
}

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

/**
 * Prices a basket. Per seat: discount, then tax on the discounted price. Per food line:
 * tax on the line. Each rounding is half up and happens per line, so the invoice always
 * adds up. Pure: no I/O, no clock.
 */
export function calculatePrice(input: PriceInput): PriceBreakdown {
  assertBps(input.discountBps, 'discountBps');
  assertBps(input.ticketTaxBps, 'ticketTaxBps');
  assertBps(input.foodTaxBps, 'foodTaxBps');

  const seats = input.seats.map((seat): PricedSeat => {
    assertAmount(seat.listPrice, 'listPrice');
    const discount = applyBps(seat.listPrice, input.discountBps);
    const net = seat.listPrice - discount;
    return {
      seatId: seat.seatId,
      listPrice: seat.listPrice,
      discount,
      net,
      tax: applyBps(net, input.ticketTaxBps),
    };
  });

  const food = input.food.map((line): PricedFoodLine => {
    assertAmount(line.unitPrice, 'unitPrice');
    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) {
      throw new RangeError('quantity must be a positive integer');
    }
    const lineTotal = line.unitPrice * line.quantity;
    return {
      foodItemId: line.foodItemId,
      unitPrice: line.unitPrice,
      quantity: line.quantity,
      lineTotal,
      tax: applyBps(lineTotal, input.foodTaxBps),
    };
  });

  const seatsSubtotal = sum(seats.map((seat) => seat.listPrice));
  const discountAmount = sum(seats.map((seat) => seat.discount));
  const foodSubtotal = sum(food.map((line) => line.lineTotal));
  const taxAmount = sum([...seats, ...food].map((line) => line.tax));

  return {
    seats,
    food,
    seatsSubtotal,
    discountAmount,
    foodSubtotal,
    taxAmount,
    totalAmount: seatsSubtotal - discountAmount + foodSubtotal + taxAmount,
  };
}

function assertBps(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > 10_000) {
    throw new RangeError(`${name} must be an integer from 0 to 10000`);
  }
}

function assertAmount(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer`);
  }
}
