import { Injectable, Logger } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { ObjectStorage } from '../../../infra/storage/object-storage.js';
import { StorageUnavailableError } from '../../../infra/storage/s3-object-storage.js';
import { type AuditActor, AuditService } from '../../audit/index.js';
import {
  type ImageKind,
  type ImageType,
  isImageKind,
  isImageType,
  isKeyFor,
  MAX_IMAGE_BYTES,
  newImageKey,
  UPLOAD_URL_SECONDS,
} from '../domain/movie-media.js';
import { toPlatformMovieDto } from '../dto/catalog.mapper.js';
import type {
  ConfirmImageDto,
  ImageUploadDto,
  PlatformMovieDto,
  RequestImageUploadDto,
} from '../dto/movie.dto.js';

const FIELD = { poster: 'posterKey', banner: 'bannerKey' } as const;

const fieldError = (field: string, message: string) =>
  new DomainError(ErrorCode.ValidationFailed, 'Request validation failed', {
    errors: [{ field, message }],
  });

/**
 * A movie's poster and banner. The browser uploads straight to storage with a short-lived
 * URL (`requestUpload`), then tells us which file it sent (`setImage`). Only then is the
 * file checked (it exists, is an image, is not too big) and attached to the movie, so a
 * half-finished or oversized upload is never shown to customers.
 */
@Injectable()
export class MovieMediaService {
  private readonly logger = new Logger(MovieMediaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: ObjectStorage,
  ) {}

  /** Where to upload one picture, for one movie. Nothing changes until `setImage`. */
  async requestUpload(
    movieId: string,
    dto: RequestImageUploadDto,
  ): Promise<ImageUploadDto> {
    await this.liveMovie(movieId);
    const key = newImageKey(movieId, dto.kind, dto.contentType as ImageType);
    const { url, headers } = await this.storageCall(() =>
      this.storage.createUploadUrl({
        key,
        contentType: dto.contentType,
        sizeBytes: dto.sizeBytes,
        expiresInSeconds: UPLOAD_URL_SECONDS,
      }),
    );
    return {
      uploadUrl: url,
      method: 'PUT',
      headers,
      key,
      expiresInSeconds: UPLOAD_URL_SECONDS,
      maxBytes: MAX_IMAGE_BYTES,
    };
  }

  /** Attaches an uploaded file as the movie's poster or banner, replacing the old one. */
  async setImage(
    actor: AuditActor,
    movieId: string,
    kindParam: string,
    dto: ConfirmImageDto,
    ip?: string,
  ): Promise<PlatformMovieDto> {
    const kind = parseKind(kindParam);
    const current = await this.liveMovie(movieId);
    // The key must be one we handed out for this exact movie and picture.
    if (!isKeyFor(dto.key, movieId, kind)) {
      throw fieldError('key', `is not an upload key for this movie's ${kind}`);
    }
    const field = FIELD[kind];
    if (current[field] === dto.key) {
      return toPlatformMovieDto(current, (k) => this.storage.publicUrl(k)); // repeated confirm
    }

    const stored = await this.storageCall(() => this.storage.stat(dto.key));
    if (!stored) {
      throw fieldError(
        'key',
        'no file was found for this key: upload it first',
      );
    }
    if (
      !isImageType(stored.contentType ?? '') ||
      stored.sizeBytes < 1 ||
      stored.sizeBytes > MAX_IMAGE_BYTES
    ) {
      await this.removeQuietly(dto.key);
      throw fieldError(
        'key',
        'the uploaded file is not a JPEG, PNG or WebP image of at most 5 MB',
      );
    }

    const movie = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.movie.update({
        where: { id: movieId },
        data: { [field]: dto.key },
      });
      await this.audit.record(tx, {
        actor,
        module: 'catalog',
        action: 'movie.image_set',
        entityType: 'movie',
        entityId: movieId,
        before: { [kind]: current[field] },
        after: { [kind]: dto.key },
        ip,
      });
      return updated;
    });
    if (current[field]) await this.removeQuietly(current[field]);
    return toPlatformMovieDto(movie, (k) => this.storage.publicUrl(k));
  }

  /** Removes the poster or banner. Removing one that is not set does nothing. */
  async removeImage(
    actor: AuditActor,
    movieId: string,
    kindParam: string,
    ip?: string,
  ): Promise<void> {
    const kind = parseKind(kindParam);
    const current = await this.liveMovie(movieId);
    const field = FIELD[kind];
    const key = current[field];
    if (!key) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.movie.update({
        where: { id: movieId },
        data: { [field]: null },
      });
      await this.audit.record(tx, {
        actor,
        module: 'catalog',
        action: 'movie.image_removed',
        entityType: 'movie',
        entityId: movieId,
        before: { [kind]: key },
        after: { [kind]: null },
        ip,
      });
    });
    await this.removeQuietly(key);
  }

  private async liveMovie(id: string) {
    const movie = await this.prisma.movie.findUnique({ where: { id } });
    if (!movie) throw new DomainError(ErrorCode.NotFound, 'Movie not found');
    if (movie.deletedAt) {
      throw new DomainError(
        ErrorCode.InvalidStateTransition,
        'This movie was removed from the catalog',
      );
    }
    return movie;
  }

  /** A file we cannot delete is a leftover, not a failure the super admin needs to see. */
  private async removeQuietly(key: string): Promise<void> {
    try {
      await this.storage.remove(key);
    } catch (error) {
      this.logger.warn(
        `Could not delete ${key} from storage: ${String(error)}`,
      );
    }
  }

  private async storageCall<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof StorageUnavailableError) {
        this.logger.error(error.message);
        throw new DomainError(
          ErrorCode.StorageUnavailable,
          'File storage is not available right now. Please try again later.',
        );
      }
      throw error;
    }
  }
}

function parseKind(value: string): ImageKind {
  if (!isImageKind(value)) {
    throw new DomainError(ErrorCode.NotFound, 'Unknown image kind');
  }
  return value;
}
