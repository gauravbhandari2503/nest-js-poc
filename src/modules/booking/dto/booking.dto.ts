import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsUUID,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { MAX_SEATS_PER_BOOKING } from '../domain/hold.js';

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
