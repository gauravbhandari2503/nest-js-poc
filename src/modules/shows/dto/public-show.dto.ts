import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class PublicMovieDto {
  id: string;
  title: string;
  description: string;
  durationMinutes: number;
  language: string;
  certification: string;
  genres: string[];
  /** `YYYY-MM-DD`. */
  releaseDate: string;
  /** Tall poster for cards and lists; null if none was uploaded. */
  posterUrl: string | null;
  /** Wide picture for the top of the movie page; null if none. */
  bannerUrl: string | null;
  /** The trailer's YouTube page; null if none. */
  trailerUrl: string | null;
  /** Put this in an iframe `src` to play the trailer inside the app. */
  trailerEmbedUrl: string | null;
}

export class PublicSeatPriceDto {
  seatCategoryId: string;
  seatCategoryName: string;
  /** Paise, before tax and any membership discount. */
  price: number;
}

/** One screening in a list: enough to show a showtime button. */
export class PublicShowSummaryDto {
  id: string;
  startsAt: Date;
  endsAt: Date;
  screen: { id: string; name: string };
  movie: {
    id: string;
    title: string;
    language: string;
    certification: string;
    durationMinutes: number;
    posterUrl: string | null;
  };
  prices: PublicSeatPriceDto[];
  /** The cheapest seat, in paise: "from ₹150". */
  fromPrice: number | null;
}

export class PublicTheaterShowsDto {
  theater: { id: string; name: string; address: string };
  /** Earliest first. */
  shows: PublicShowSummaryDto[];
}

export class PublicShowListDto {
  /** The calendar day (India time) these shows start on, `YYYY-MM-DD`. */
  date: string;
  /** By theater name; theaters with no show that day are left out. */
  theaters: PublicTheaterShowsDto[];
}

export class PublicShowDto {
  id: string;
  status: 'SCHEDULED' | 'CANCELLED' | 'COMPLETED';
  /** True while the show is scheduled and has not started: the only time a seat can be booked. */
  bookable: boolean;
  startsAt: Date;
  endsAt: Date;
  intervalOffsetMinutes: number;
  intervalDurationMinutes: number;
  movie: PublicMovieDto;
  theater: {
    id: string;
    name: string;
    address: string;
    pincode: string;
    city: { id: string; name: string; state: string };
  };
  screen: { id: string; name: string };
  prices: PublicSeatPriceDto[];
  fromPrice: number | null;
  company: { id: string; name: string };
  /** Shown to the customer before they book. */
  policy: { cancellationPolicy: string; refundPolicy: string };
}

export class ListPublicMoviesQueryDto extends PaginationQueryDto {
  @IsUUID()
  cityId: string;

  /** Matches part of the title. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class ListPublicShowsQueryDto {
  @IsUUID()
  cityId: string;

  @IsOptional()
  @IsUUID()
  movieId?: string;

  /** A calendar day in India time, `YYYY-MM-DD`. Defaults to today. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'must be a date like 2026-12-25' })
  date?: string;
}
