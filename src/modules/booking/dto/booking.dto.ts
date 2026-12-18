import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import {
  FOOD_SLOTS,
  type FoodSlotValue,
  MAX_FOOD_LINES,
  MAX_FOOD_QUANTITY,
} from '../../food/index.js';
import { MAX_SEATS_PER_BOOKING } from '../domain/hold.js';

/** One menu item to bring, how many, and when. */
export class BookingFoodInputDto {
  @IsUUID()
  foodItemId: string;

  @IsInt()
  @Min(1)
  @Max(MAX_FOOD_QUANTITY)
  quantity: number;

  @IsIn(FOOD_SLOTS)
  slot: FoodSlotValue;
}

export class CreateBookingDto {
  @IsUUID()
  showId: string;

  /** The seats to hold, from the seat map. 1 to 10, each once. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SEATS_PER_BOOKING)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  seatIds: string[];

  /**
   * Food to add, from `GET /v1/public/shows/{id}/food`. Optional. Each item at most once per
   * slot; up to 20 lines. Fulfilled by the theater by hand.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FOOD_LINES)
  @ArrayUnique((line: BookingFoodInputDto) => `${line.foodItemId}:${line.slot}`)
  @ValidateNested({ each: true })
  @Type(() => BookingFoodInputDto)
  food?: BookingFoodInputDto[];
}

export class ListBookingsQueryDto extends PaginationQueryDto {}

export type BookingStatusValue =
  'PENDING' | 'CONFIRMED' | 'EXPIRED' | 'CANCELLED' | 'COMPLETED';

export class BookingSeatDto {
  seatId: string;
  /** Row label plus number: `A5`. */
  label: string;
  seatCategoryId: string;
  seatCategoryName: string;
  /** Paise, before discount and tax. */
  unitPrice: number;
  discountAmount: number;
  taxAmount: number;
}

/** The latest payment of a booking: what the client needs to send the customer to the gateway. */
export class BookingPaymentDto {
  id: string;
  provider: string;
  /** The gateway's order id. */
  orderId: string;
  amount: number;
  currency: string;
  status: 'INITIATED' | 'SUCCEEDED' | 'FAILED';
}

export class BookingFoodLineDto {
  foodItemId: string;
  /** The name as it was when the booking was made. */
  name: string;
  quantity: number;
  /** Paise each, before tax. */
  unitPrice: number;
  slot: FoodSlotValue;
  /** Tax on the whole line (paise). */
  taxAmount: number;
}

export class BookingDto {
  id: string;
  /** What the customer quotes: `BMT-K7Q2XM4D`. */
  reference: string;
  /** A pending booking past `heldUntil` reads as `EXPIRED` even before the sweeper runs. */
  status: BookingStatusValue;
  /** When the seats are released if the booking is not paid. */
  heldUntil: Date;
  show: {
    id: string;
    startsAt: Date;
    movieTitle: string;
    theaterName: string;
    screenName: string;
  };
  seats: BookingSeatDto[];
  /** The membership whose discount was applied to the seats; null when none. */
  membership: { id: string; planName: string; discountBps: number } | null;
  /** Food added to the booking; empty when none. */
  food: BookingFoodLineDto[];
  /** Null until a payment exists (and for a free booking). */
  payment: BookingPaymentDto | null;
  /** All amounts are paise. `total = seatsSubtotal - discount + food + tax`. */
  seatsSubtotal: number;
  discountAmount: number;
  foodSubtotal: number;
  taxAmount: number;
  totalAmount: number;
  createdAt: Date;
}

export class SeatMapSeatDto {
  id: string;
  label: string;
  number: number;
  col: number;
  seatCategoryId: string;
  /** Paise; null if the show has no price for the seat's category. */
  price: number | null;
  status: 'AVAILABLE' | 'HELD' | 'SOLD';
}

export class SeatMapDto {
  showId: string;
  /** False once the show started or was cancelled: the map is then read-only. */
  bookable: boolean;
  categories: {
    id: string;
    name: string;
    price: number | null;
    sortOrder: number;
  }[];
  rows: { label: string; seats: SeatMapSeatDto[] }[];
}
