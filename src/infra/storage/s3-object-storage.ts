import {
  DeleteObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';
import {
  ObjectStorage,
  type StoredObject,
  type UploadUrl,
  type UploadUrlInput,
} from './object-storage.js';

/** Raised when storage is not configured or cannot be reached; callers map it to 503. */
export class StorageUnavailableError extends Error {}

/** S3 or any S3-compatible service (MinIO in development). */
@Injectable()
export class S3ObjectStorage extends ObjectStorage {
  private readonly bucket: string;
  private readonly publicBase: string | undefined;
  private readonly client: S3Client | undefined;

  constructor(config: ConfigService<Env, true>) {
    super();
    const endpoint = config.get('S3_ENDPOINT', { infer: true });
    const accessKeyId = config.get('S3_ACCESS_KEY', { infer: true });
    const secretAccessKey = config.get('S3_SECRET_KEY', { infer: true });
    this.bucket = config.get('S3_BUCKET', { infer: true });
    this.publicBase = (
      config.get('S3_PUBLIC_BASE_URL', { infer: true }) ??
      (endpoint ? `${endpoint.replace(/\/$/, '')}/${this.bucket}` : undefined)
    )?.replace(/\/$/, '');

    // Not configured is a valid state (a deployment that does not use uploads yet):
    // the app boots and only the upload routes answer "unavailable".
    if (accessKeyId && secretAccessKey) {
      this.client = new S3Client({
        region: config.get('S3_REGION', { infer: true }),
        endpoint,
        forcePathStyle: config.get('S3_FORCE_PATH_STYLE', { infer: true }),
        // Newer SDKs add a CRC32 of the request body by default. For a signed address the body is
        // not known yet, so it would bake in the checksum of an EMPTY body and the real upload
        // would be refused. Only compute checksums when a service requires them.
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
        credentials: { accessKeyId, secretAccessKey },
      });
    }
  }

  private s3(): S3Client {
    if (!this.client) {
      throw new StorageUnavailableError('Object storage is not configured');
    }
    return this.client;
  }

  async createUploadUrl(input: UploadUrlInput): Promise<UploadUrl> {
    const url = await getSignedUrl(
      this.s3(),
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: input.key,
        ContentType: input.contentType,
        // Signed, so the URL accepts only a body of exactly this size.
        ContentLength: input.sizeBytes,
      }),
      {
        expiresIn: input.expiresInSeconds,
        // Without this the type would not be part of the signature and any type would pass.
        signableHeaders: new Set(['content-type', 'content-length']),
      },
    );
    return {
      url,
      headers: {
        'Content-Type': input.contentType,
        'Content-Length': String(input.sizeBytes),
      },
    };
  }

  async stat(key: string): Promise<StoredObject | null> {
    try {
      const head = await this.s3().send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return {
        sizeBytes: head.ContentLength ?? 0,
        contentType: head.ContentType ?? null,
      };
    } catch (error) {
      if (error instanceof StorageUnavailableError) throw error;
      const e = error as {
        name?: string;
        $metadata?: { httpStatusCode?: number };
      };
      if (e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404) {
        return null;
      }
      throw new StorageUnavailableError(
        `Could not read from storage: ${String(error)}`,
      );
    }
  }

  async remove(key: string): Promise<void> {
    try {
      await this.s3().send(
        new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
      );
    } catch (error) {
      if (error instanceof StorageUnavailableError) throw error;
      throw new StorageUnavailableError(
        `Could not delete from storage: ${String(error)}`,
      );
    }
  }

  publicUrl(key: string): string {
    // A key only exists once an upload was confirmed, which needs storage to be configured;
    // an unset base would give a relative address, never a wrong host.
    return `${this.publicBase ?? ''}/${key}`;
  }
}
