import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

export class PaymentDto {
  id: string;
  kind: 'BOOKING' | 'MEMBERSHIP';
  /** The booking this pays for; null for a membership. */
  bookingId: string | null;
  /** The membership this pays for; null for a booking. */
  customerMembershipId: string | null;
  /** Paise. */
  amount: number;
  currency: string;
  status: 'INITIATED' | 'SUCCEEDED' | 'FAILED';
  createdAt: Date;
}

/** What the client needs to take the customer to the gateway. */
export class PaymentOrderDto {
  id: string;
  provider: string;
  /** The gateway's order id. */
  orderId: string;
  amount: number;
  currency: string;
}

export class ListPaymentsQueryDto extends PaginationQueryDto {}

export class MockOutcomeDto {
  @IsIn(['success', 'failure'])
  outcome: 'success' | 'failure';
}

/** What checkout hands back to the browser when the customer has paid. */
export class VerifyCheckoutDto {
  /** The gateway's order id (Razorpay: `razorpay_order_id`). */
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  orderId: string;

  /** The gateway's payment id (Razorpay: `razorpay_payment_id`). */
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  paymentId: string;

  /** Razorpay: `razorpay_signature`. */
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  signature: string;
}

export class PaymentConfigDto {
  provider: string;
  /** Public key for the gateway's checkout widget; null for the mock. */
  keyId: string | null;
}
