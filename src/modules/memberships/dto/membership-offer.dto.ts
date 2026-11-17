import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import type { OfferState } from '../domain/offer-state.js';
import type { MembershipPlanDto } from './membership-plan.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const MAX_PRICE_PAISE = 10_000_000;

export class OptOutRequestSummaryDto {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reason: string | null;
  /** The super admin's note when the request was decided. */
  decisionNote: string | null;
  createdAt: Date;
  decidedAt: Date | null;
}

export class OfferDto {
  id: string;
  /** Paise: what customers pay this company for the plan. */
  price: number;
  state: OfferState;
  optedInAt: Date;
  terminatedAt: Date | null;
}

/** One plan as the owner sees it: the template, plus this company's stand on it. */
export class AdminMembershipPlanDto {
  plan: MembershipPlanDto;
  /** Null while the company has never opted in. */
  offer: OfferDto | null;
  /** The company's latest opt-out request for this plan, if any. */
  optOutRequest: OptOutRequestSummaryDto | null;
}

/** Opt in to a plan, or change the price of an offer you already have. */
export class SetOfferPriceDto {
  @IsInt()
  @Min(0)
  @Max(MAX_PRICE_PAISE)
  price: number;
}

export class SetOfferActiveDto {
  @IsBoolean()
  isActive: boolean;
}

export class RequestOptOutDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class ListAdminMembershipPlansQueryDto extends PaginationQueryDto {}
