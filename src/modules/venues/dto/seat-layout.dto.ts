import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class LayoutSeatDto {
  /** The number printed on the seat, unique in its row. */
  @IsInt()
  @Min(1)
  @Max(999)
  number: number;

  /** Grid column (1 and up); leave gaps for aisles. Unique in its row. */
  @IsInt()
  @Min(1)
  @Max(200)
  col: number;

  /** Overrides the row's category for this seat. */
  @IsOptional()
  @IsUUID()
  categoryId?: string;
}

export class LayoutRowDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(/^[A-Z]{1,3}$/, {
    message: 'label must be 1 to 3 letters, like A or AA',
  })
  label: string;

  /** Category for the seats of this row that do not name their own. */
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => LayoutSeatDto)
  seats: LayoutSeatDto[];
}

/** The whole layout of a screen: it replaces the current one. */
export class ReplaceSeatLayoutDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => LayoutRowDto)
  rows: LayoutRowDto[];
}

export class LayoutSeatResponseDto {
  id: string;
  number: number;
  col: number;
  categoryId: string;
}

export class LayoutRowResponseDto {
  label: string;
  seats: LayoutSeatResponseDto[];
}

export class ScreenLayoutDto {
  screenId: string;
  seatCount: number;
  rows: LayoutRowResponseDto[];
}
