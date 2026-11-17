import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Indian PIN code: six digits, not starting with 0. */
const PINCODE = /^[1-9][0-9]{5}$/;
const PINCODE_MESSAGE = 'pincode must be a 6-digit PIN code';

export class TheaterCityDto {
  id: string;
  name: string;
  state: string;
}

export class TheaterDto {
  id: string;
  name: string;
  address: string;
  pincode: string;
  city: TheaterCityDto;
  createdAt: Date;
}

export class CreateTheaterDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  address: string;

  @Transform(trim)
  @Matches(PINCODE, { message: PINCODE_MESSAGE })
  pincode: string;

  /** An active city from `GET /v1/admin/cities`. */
  @IsUUID()
  cityId: string;
}

/** Every field is optional; at least one must be sent. */
export class UpdateTheaterDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  address?: string;

  @IsOptional()
  @Transform(trim)
  @Matches(PINCODE, { message: PINCODE_MESSAGE })
  pincode?: string;

  @IsOptional()
  @IsUUID()
  cityId?: string;
}

export class ListTheatersQueryDto extends PaginationQueryDto {
  /** Matches part of the theater name. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @IsUUID()
  cityId?: string;
}
