import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export type RefundRequestStatusValue =
  'REQUESTED' | 'APPROVED' | 'REJECTED' | 'REFUNDED';

export class CreateRefundRequestDto {
  /** Why the customer wants out. Staff read it when deciding. */
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason: string;
}

export class ApproveRefundDto {
  /** Paise to send back: 1 up to what was paid less what was already refunded. */
  @IsInt()
  @Min(1)
  @Max(100_000_000)
  amount: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class RejectRefundDto {
  /** Shown to the customer, so it must say why. */
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  note: string;
}

export class ListClientRefundRequestsQueryDto extends PaginationQueryDto {}

export class ListAdminRefundRequestsQueryDto extends PaginationQueryDto {
  /** Default `REQUESTED`: the queue waiting for a decision. */
  @IsOptional()
  @IsIn(['REQUESTED', 'APPROVED', 'REJECTED', 'REFUNDED'])
  status?: RefundRequestStatusValue;
}

export class RefundRequestDto {
  id: string;
  status: RefundRequestStatusValue;
  reason: string;
  /** Set once approved (paise). */
  approvedAmount: number | null;
  /** The staff member's note, shown to the customer. */
  decisionNote: string | null;
  decidedAt: Date | null;
  createdAt: Date;
  booking: {
    id: string;
    reference: string;
    movieTitle: string;
    theaterName: string;
    startsAt: Date;
    totalAmount: number;
    paidAmount: number;
    refundedAmount: number;
  };
  /** The company's own refund policy, which staff decide by. */
  refundPolicy: string;
}

/** The same request in the review queue. */
export class AdminRefundRequestDto extends RefundRequestDto {
  customer: { fullName: string };
  /** The most staff can approve now (paise). */
  maxRefundable: number;
}
