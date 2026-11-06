import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

export class ListStaffQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['ACTIVE', 'DEACTIVATED'])
  status?: 'ACTIVE' | 'DEACTIVATED';

  /** Matches part of the name, email or employee ID. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class ListStaffInvitationsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['PENDING', 'ACCEPTED', 'EXPIRED'])
  status?: 'PENDING' | 'ACCEPTED' | 'EXPIRED';
}
