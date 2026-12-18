import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { FOOD_NAME_MAX, MAX_FOOD_PRICE_PAISE } from '../domain/food-rules.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const toBool = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class FoodItemDto {
  id: string;
  name: string;
  /** Paise, before tax. */
  price: number;
  /** Null: sold at every theater of the company. */
  theater: { id: string; name: string } | null;
  /** False hides it from customers without deleting it. */
  isAvailable: boolean;
  createdAt: Date;
}

export class CreateFoodItemDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(FOOD_NAME_MAX)
  name: string;

  @IsInt()
  @Min(0)
  @Max(MAX_FOOD_PRICE_PAISE)
  price: number;

  /** Leave out to sell it at every theater of the company. */
  @IsOptional()
  @IsUUID()
  theaterId?: string;

  @IsOptional()
  @IsBoolean()
  isAvailable?: boolean;
}

/** Every field is optional; at least one must be sent. */
export class UpdateFoodItemDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(FOOD_NAME_MAX)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_FOOD_PRICE_PAISE)
  price?: number;

  /** A theater id, or `null` to sell it at every theater. */
  @IsOptional()
  @IsUUID()
  theaterId?: string | null;

  @IsOptional()
  @IsBoolean()
  isAvailable?: boolean;
}

export class ListFoodItemsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(FOOD_NAME_MAX)
  q?: string;

  /** Items sold at this theater, company-wide ones included. */
  @IsOptional()
  @IsUUID()
  theaterId?: string;

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  isAvailable?: boolean;
}

/** What a customer can add to a booking at a show. */
export class PublicFoodMenuDto {
  showId: string;
  items: { id: string; name: string; price: number }[];
  /** The delivery slots a booking can pick for each item. */
  slots: ('PRE_INTERVAL' | 'POST_INTERVAL')[];
}
