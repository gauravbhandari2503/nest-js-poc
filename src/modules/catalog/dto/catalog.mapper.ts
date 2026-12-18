import type { City, Movie } from '../../../generated/prisma/client.js';
import { toDateOnly, type Certification } from '../domain/movie-fields.js';
import { movieMedia } from '../domain/movie-media.js';
import type { CityDto } from './city.dto.js';
import type { MovieDto, PlatformMovieDto } from './movie.dto.js';

export const toCityDto = (city: City): CityDto => ({
  id: city.id,
  name: city.name,
  state: city.state,
  isActive: city.isActive,
});

/** Turns a stored picture key into the address customers load it from. */
export type PublicUrl = (key: string) => string;

export const toMovieDto = (movie: Movie, publicUrl: PublicUrl): MovieDto => ({
  id: movie.id,
  title: movie.title,
  description: movie.description,
  durationMinutes: movie.durationMinutes,
  language: movie.language,
  certification: movie.certification as Certification,
  genres: movie.genres,
  releaseDate: toDateOnly(movie.releaseDate),
  ...movieMedia(movie, publicUrl),
  createdAt: movie.createdAt,
});

export const toPlatformMovieDto = (
  movie: Movie,
  publicUrl: PublicUrl,
): PlatformMovieDto => ({
  ...toMovieDto(movie, publicUrl),
  deletedAt: movie.deletedAt,
});
