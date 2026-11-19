import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { MAX_INTERVAL_MINUTES } from '../domain/show-timing.js';

export const SHOW_STATUSES = ['SCHEDULED', 'CANCELLED', 'COMPLETED'] as const;
export type ShowStatusValue = (typeof SHOW_STATUSES)[number];

/** Paise is an integer; a seat can be free (0) but never negative. */
const MAX_PRICE_PAISE = 10_000_000;

/** The scheduling constants the server applies, so a form can show the end time before saving. */
export class ShowSettingsDto {
  /** Minutes added after every show for cleaning; already included in `endsAt`. */
  cleaningBufferMinutes: number;
  /** The longest interval a show may have. */
  maxIntervalMinutes: number;
}

export class ShowPriceDto {
  seatCategoryId: string;
  seatCategoryName: string;
  /** Paise. */
  price: number;
}

export class ShowDto {
  id: string;
  theater: { id: string; name: string };
  screen: { id: string; name: string };
  movie: { id: string; title: string; durationMinutes: number };
  startsAt: Date;
  /** Includes the interval and the cleaning buffer: when the screen is free again. */
  endsAt: Date;
  intervalOffsetMinutes: number;
  intervalDurationMinutes: number;
  status: ShowStatusValue;
  prices: ShowPriceDto[];
  createdAt: Date;
}

export class ShowPriceInputDto {
  @IsUUID()
  seatCategoryId: string;

  @IsInt()
  @Min(0)
  @Max(MAX_PRICE_PAISE)
  price: number;
}

export class CreateShowDto {
  @IsUUID()
  screenId: string;

  @IsUUID()
  movieId: string;

  /** ISO 8601; must be in the future. */
  @IsDateString()
  startsAt: string;

  /** Minutes after the start when the interval begins. */
  @IsInt()
  @Min(0)
  intervalOffsetMinutes: number;

  @IsInt()
  @Min(0)
  @Max(MAX_INTERVAL_MINUTES)
  intervalDurationMinutes: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ShowPriceInputDto)
  prices: ShowPriceInputDto[];
}

/** Timing only: the movie and screen are fixed; to change them, cancel and schedule again. */
export class UpdateShowDto {
  @IsOptional()
  @IsDateString()
  startsAt?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  intervalOffsetMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_INTERVAL_MINUTES)
  intervalDurationMinutes?: number;
}

export class SetShowPricesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ShowPriceInputDto)
  prices: ShowPriceInputDto[];
}

export class CancelShowDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ListShowsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  theaterId?: string;

  @IsOptional()
  @IsUUID()
  screenId?: string;

  @IsOptional()
  @IsUUID()
  movieId?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  )
  @IsIn(SHOW_STATUSES)
  status?: ShowStatusValue;

  /** Shows starting at or after this instant (ISO 8601). */
  @IsOptional()
  @IsDateString()
  from?: string;

  /** Shows starting before this instant (ISO 8601). */
  @IsOptional()
  @IsDateString()
  to?: string;
}
