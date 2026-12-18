import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import type { BookingStatusValue } from './booking.dto.js';

const STATUSES = ['PENDING', 'CONFIRMED', 'EXPIRED', 'CANCELLED', 'COMPLETED'];

export class ListStaffBookingsQueryDto extends PaginationQueryDto {
  /** Default: paid and cancelled bookings. Unpaid and expired ones are only listed when asked for. */
  @IsOptional()
  @IsIn(STATUSES)
  status?: BookingStatusValue;

  @IsOptional()
  @IsUUID()
  showId?: string;
}

export class ListPlatformBookingsQueryDto extends ListStaffBookingsQueryDto {
  @IsOptional()
  @IsUUID()
  companyId?: string;
}

/** A booking as the company's staff see it. No commission: that is between the platform and the company. */
export class StaffBookingDto {
  id: string;
  reference: string;
  status: BookingStatusValue;
  customer: { fullName: string };
  show: {
    id: string;
    startsAt: Date;
    movieTitle: string;
    theaterName: string;
    screenName: string;
  };
  seats: string[];
  /** What the theater should bring, and when. Fulfilled by hand; nothing is tracked. */
  food: {
    name: string;
    quantity: number;
    slot: 'PRE_INTERVAL' | 'POST_INTERVAL';
  }[];
  seatsSubtotal: number;
  discountAmount: number;
  foodSubtotal: number;
  taxAmount: number;
  totalAmount: number;
  paidAmount: number;
  refundedAmount: number;
  createdAt: Date;
  confirmedAt: Date | null;
}

/** The same booking for the super admin, with what the platform earns on it. */
export class PlatformBookingDto extends StaffBookingDto {
  company: { id: string; name: string };
  declare customer: { fullName: string; email: string };
  commissionBps: number;
  /**
   * Ticket and food commission on the pre-tax, post-discount amounts, at this booking's own
   * rate. It is 0 for a booking that was never paid, and only becomes income once the show
   * has ended (`commissionRecognised`).
   */
  commissionAmount: number;
  commissionRecognised: boolean;
}
