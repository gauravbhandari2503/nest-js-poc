import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class ScreenDto {
  id: string;
  theaterId: string;
  name: string;
  /** Seats in the current layout. */
  seatCount: number;
  createdAt: Date;
}

export class CreateScreenDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;
}

export class UpdateScreenDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;
}

export class ListScreensQueryDto extends PaginationQueryDto {}
