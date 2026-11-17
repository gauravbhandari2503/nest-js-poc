import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import {
  CERTIFICATIONS,
  type Certification,
  GENRE_MAX_LENGTH,
  MAX_GENRES,
} from '../domain/movie-fields.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MESSAGE = 'must be a date like 2026-11-06';

export class MovieDto {
  id: string;
  title: string;
  description: string;
  durationMinutes: number;
  language: string;
  certification: Certification;
  genres: string[];
  /** `YYYY-MM-DD`. */
  releaseDate: string;
  createdAt: Date;
}

export class PlatformMovieDto extends MovieDto {
  /** Set when the movie was removed from the catalog; null while it is listed. */
  deletedAt: Date | null;
}

export class CreateMovieDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title: string;

  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  description: string;

  @IsInt()
  @Min(1)
  @Max(600)
  durationMinutes: number;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  language: string;

  @IsIn(CERTIFICATIONS)
  certification: Certification;

  @IsArray()
  @ArrayMaxSize(MAX_GENRES)
  @Transform(({ value }) =>
    Array.isArray(value) ? value.map((v) => trim({ value: v })) : value,
  )
  @IsString({ each: true })
  @MaxLength(GENRE_MAX_LENGTH, { each: true })
  genres: string[];

  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  releaseDate: string;
}

/** Every field is optional; at least one must be sent. */
export class UpdateMovieDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(600)
  durationMinutes?: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  language?: string;

  @IsOptional()
  @IsIn(CERTIFICATIONS)
  certification?: Certification;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_GENRES)
  @Transform(({ value }) =>
    Array.isArray(value) ? value.map((v) => trim({ value: v })) : value,
  )
  @IsString({ each: true })
  @MaxLength(GENRE_MAX_LENGTH, { each: true })
  genres?: string[];

  @IsOptional()
  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  releaseDate?: string;
}

export class ListMoviesQueryDto extends PaginationQueryDto {
  /** Matches part of the title. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(GENRE_MAX_LENGTH)
  genre?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(50)
  language?: string;
}

export class ListPlatformMoviesQueryDto extends ListMoviesQueryDto {
  /** `true` also lists movies removed from the catalog. */
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  includeDeleted?: boolean;
}
