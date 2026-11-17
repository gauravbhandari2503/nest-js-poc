import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { TAX_ITEM_TYPES, type TaxItemTypeValue } from '../domain/tax-rate.js';

export class TaxRateDto {
  id: string;
  itemType: TaxItemTypeValue;
  /** Basis points: 18% is 1800. */
  rateBps: number;
  effectiveFrom: Date;
  /** True for the row currently in force for its item type. */
  isCurrent: boolean;
  createdAt: Date;
}

/** A tax rate is never edited: a change is a new row that takes effect later. */
export class CreateTaxRateDto {
  @IsIn(TAX_ITEM_TYPES)
  itemType: TaxItemTypeValue;

  @IsInt()
  @Min(0)
  @Max(10_000)
  rateBps: number;

  /** ISO 8601. Defaults to now; cannot be in the past. */
  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;
}

export class ListTaxRatesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  )
  @IsIn(TAX_ITEM_TYPES)
  itemType?: TaxItemTypeValue;
}
