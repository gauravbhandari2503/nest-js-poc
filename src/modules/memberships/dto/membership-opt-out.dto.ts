import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const OPT_OUT_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

/** What the super admin sees: the request with its company and plan. */
export class PlatformOptOutRequestDto {
  id: string;
  status: (typeof OPT_OUT_STATUSES)[number];
  company: { id: string; name: string };
  plan: { id: string; name: string };
  /** What the company charges for the plan. */
  offerPrice: number;
  /** Members with an unexpired membership; they keep their benefits until expiry whatever is decided. */
  activeMembers: number;
  reason: string | null;
  decisionNote: string | null;
  createdAt: Date;
  decidedAt: Date | null;
}

export class DecideOptOutDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class ListOptOutRequestsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  )
  @IsIn(OPT_OUT_STATUSES)
  status?: (typeof OPT_OUT_STATUSES)[number];

  @IsOptional()
  @IsUUID()
  companyId?: string;
}
