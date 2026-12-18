import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class TicketDto {
  id: string;
  bookingId: string;
  status: 'ISSUED' | 'USED' | 'VOID';
  /** Put this text in the QR code. Do not edit it: it is signed. */
  qrPayload: string;
  usedAt: Date | null;
  booking: {
    reference: string;
    movieTitle: string;
    theaterName: string;
    screenName: string;
    startsAt: Date;
    seats: string[];
    /** Food ordered with the booking, for the theater to bring. */
    food: {
      name: string;
      quantity: number;
      slot: 'PRE_INTERVAL' | 'POST_INTERVAL';
    }[];
  };
}

export class InvoiceDto {
  number: string;
  issuedAt: Date;
  reference: string;
  company: { name: string };
  customer: { fullName: string; email: string };
  show: { movieTitle: string; theaterName: string; startsAt: Date };
  lines: {
    label: string;
    category: string;
    unitPrice: number;
    discountAmount: number;
    taxAmount: number;
  }[];
  foodLines: {
    name: string;
    quantity: number;
    slot: 'PRE_INTERVAL' | 'POST_INTERVAL';
    unitPrice: number;
    taxAmount: number;
  }[];
  seatsSubtotal: number;
  discountAmount: number;
  foodSubtotal: number;
  taxAmount: number;
  totalAmount: number;
}

export class VerifyTicketDto {
  /** The text read from the QR code. */
  @IsString()
  @MinLength(10)
  @MaxLength(300)
  qrPayload: string;

  /** Who scanned it. Defaults to the logged-in staff member's own employee id. */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_.-]{1,40}$/)
  employeeId?: string;
}

export class VerifiedTicketDto {
  valid: true;
  ticketId: string;
  usedAt: Date;
  usedByEmployeeId: string | null;
  booking: {
    reference: string;
    customerName: string;
    movieTitle: string;
    theaterName: string;
    screenName: string;
    startsAt: Date;
    seats: string[];
    food: {
      name: string;
      quantity: number;
      slot: 'PRE_INTERVAL' | 'POST_INTERVAL';
    }[];
  };
}
