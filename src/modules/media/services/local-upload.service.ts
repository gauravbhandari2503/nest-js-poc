import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Readable } from 'node:stream';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Env } from '../../../config/env.validation.js';
import {
  LocalObjectStorage,
  LocalUploadError,
} from '../../../infra/storage/local-object-storage.js';
import type { LocalUploadQueryDto } from '../dto/media.dto.js';

/** Accepts an upload addressed to the local development store. Not available with `STORAGE_DRIVER=s3`. */
@Injectable()
export class LocalUploadService {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly storage: LocalObjectStorage,
  ) {}

  async accept(
    query: LocalUploadQueryDto,
    sent: {
      contentType: string | undefined;
      contentLength: number | undefined;
    },
    body: Readable,
  ): Promise<void> {
    if (this.config.get('STORAGE_DRIVER', { infer: true }) !== 'local') {
      throw new DomainError(ErrorCode.NotFound, 'Not found');
    }
    try {
      await this.storage.receive(
        {
          key: query.key,
          contentType: query.type,
          sizeBytes: query.size,
          expires: query.exp,
          signature: query.sig,
        },
        sent,
        body,
      );
    } catch (error) {
      if (error instanceof LocalUploadError) {
        throw error.reason === 'forbidden'
          ? new DomainError(ErrorCode.Forbidden, error.message)
          : new DomainError(
              ErrorCode.ValidationFailed,
              'Request validation failed',
              {
                errors: [{ field: 'body', message: error.message }],
              },
            );
      }
      throw error;
    }
  }
}
