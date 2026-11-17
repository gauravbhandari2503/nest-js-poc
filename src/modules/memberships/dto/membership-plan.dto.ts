import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const MAX_DURATION_DAYS = 3650;
const MAX_PRICE_PAISE = 10_000_000;

export class MembershipPlanDto {
  id: string;
  name: string;
  durationDays: number;
  /** Basis points: 10% is 1000. Applied to seat prices only. */
  discountBps: number;
  benefits: string;
  /** Paise. Only a hint: each company sets its own price. */
  suggestedPrice: number;
  /** False once retired: companies can no longer opt in; existing offers and members are untouched. */
  isActive: boolean;
  createdAt: Date;
}

export class CreateMembershipPlanDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name: string;

  @IsInt()
  @Min(1)
  @Max(MAX_DURATION_DAYS)
  durationDays: number;

  @IsInt()
  @Min(1)
  @Max(10_000)
  discountBps: number;

  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  benefits: string;

  @IsInt()
  @Min(0)
  @Max(MAX_PRICE_PAISE)
  suggestedPrice: number;
}

/** Every field is optional; at least one must be sent. Existing members are never affected. */
export class UpdateMembershipPlanDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_DURATION_DAYS)
  durationDays?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10_000)
  discountBps?: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  benefits?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_PRICE_PAISE)
  suggestedPrice?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ListMembershipPlansQueryDto extends PaginationQueryDto {
  /** `true` or `false`; left out lists both. */
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  isActive?: boolean;

  /** Matches part of the plan name. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  q?: string;
}
