import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import {
  UPCOMING_SHOWS_LOOKUP,
  type UpcomingShowsLookup,
} from '../../../common/utils/upcoming-shows/upcoming-shows-lookup.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import {
  fromDateOnly,
  normalizeGenres,
  toDateOnly,
} from '../domain/movie-fields.js';
import { toPlatformMovieDto } from '../dto/catalog.mapper.js';
import type {
  CreateMovieDto,
  PlatformMovieDto,
  UpdateMovieDto,
} from '../dto/movie.dto.js';

const FIELDS = [
  'title',
  'description',
  'durationMinutes',
  'language',
  'certification',
  'genres',
  'releaseDate',
] as const;

@Injectable()
export class MovieService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(UPCOMING_SHOWS_LOOKUP)
    private readonly shows: UpcomingShowsLookup,
  ) {}

  async create(
    actor: AuditActor,
    dto: CreateMovieDto,
    ip?: string,
  ): Promise<PlatformMovieDto> {
    return this.prisma.$transaction(async (tx) => {
      const movie = await tx.movie.create({
        data: {
          title: dto.title,
          description: dto.description,
          durationMinutes: dto.durationMinutes,
          language: dto.language,
          certification: dto.certification,
          genres: normalizeGenres(dto.genres),
          releaseDate: fromDateOnly(dto.releaseDate),
        },
      });
      await this.audit.record(tx, {
        actor,
        module: 'catalog',
        action: 'movie.created',
        entityType: 'movie',
        entityId: movie.id,
        after: snapshot(movie),
        ip,
      });
      return toPlatformMovieDto(movie);
    });
  }

  async update(
    actor: AuditActor,
    id: string,
    dto: UpdateMovieDto,
    ip?: string,
  ): Promise<PlatformMovieDto> {
    if (FIELDS.every((field) => dto[field] === undefined)) {
      throw new DomainError(
        ErrorCode.ValidationFailed,
        'Request validation failed',
        {
          errors: [
            {
              field: 'body',
              message: `send at least one of ${FIELDS.join(', ')}`,
            },
          ],
        },
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.movie.findUnique({ where: { id } });
      if (!current)
        throw new DomainError(ErrorCode.NotFound, 'Movie not found');
      if (current.deletedAt) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'This movie was removed from the catalog',
        );
      }

      const data: Prisma.MovieUpdateInput = {};
      if (dto.title !== undefined) data.title = dto.title;
      if (dto.description !== undefined) data.description = dto.description;
      if (dto.durationMinutes !== undefined) {
        data.durationMinutes = dto.durationMinutes;
      }
      if (dto.language !== undefined) data.language = dto.language;
      if (dto.certification !== undefined)
        data.certification = dto.certification;
      if (dto.genres !== undefined) data.genres = normalizeGenres(dto.genres);
      if (dto.releaseDate !== undefined) {
        data.releaseDate = fromDateOnly(dto.releaseDate);
      }

      const before = snapshot(current);
      const next = snapshot({
        ...current,
        ...(data as object),
      } as typeof current);
      const changed = FIELDS.filter(
        (f) => JSON.stringify(before[f]) !== JSON.stringify(next[f]),
      );
      if (changed.length === 0) return toPlatformMovieDto(current);

      const movie = await tx.movie.update({ where: { id }, data });
      await this.audit.record(tx, {
        actor,
        module: 'catalog',
        action: 'movie.updated',
        entityType: 'movie',
        entityId: id,
        before: pick(before, changed),
        after: pick(next, changed),
        ip,
      });
      return toPlatformMovieDto(movie);
    });
  }

  /**
   * Removes the movie from the catalog (soft delete: shows and bookings keep pointing at
   * it). Refused while the movie has shows that have not finished.
   */
  async remove(actor: AuditActor, id: string, ip?: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const movie = await tx.movie.findUnique({ where: { id } });
      if (!movie) throw new DomainError(ErrorCode.NotFound, 'Movie not found');
      if (movie.deletedAt) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'This movie was already removed from the catalog',
        );
      }
      if (await this.shows.hasUpcoming({ movieId: id }, tx)) {
        throw new DomainError(
          ErrorCode.InvalidStateTransition,
          'This movie has upcoming shows. Companies must cancel them first',
        );
      }
      await tx.movie.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit.record(tx, {
        actor,
        module: 'catalog',
        action: 'movie.deleted',
        entityType: 'movie',
        entityId: id,
        before: { title: movie.title },
        ip,
      });
    });
  }
}

type Fields = Record<(typeof FIELDS)[number], string | number | string[]>;

function snapshot(movie: {
  title: string;
  description: string;
  durationMinutes: number;
  language: string;
  certification: string;
  genres: string[];
  releaseDate: Date;
}): Fields {
  return {
    title: movie.title,
    description: movie.description,
    durationMinutes: movie.durationMinutes,
    language: movie.language,
    certification: movie.certification,
    genres: movie.genres,
    releaseDate: toDateOnly(movie.releaseDate),
  };
}

const pick = (fields: Fields, keys: readonly (keyof Fields)[]) =>
  Object.fromEntries(keys.map((k) => [k, fields[k]])) as Prisma.InputJsonObject;
