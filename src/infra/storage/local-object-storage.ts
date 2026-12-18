import { createHmac, timingSafeEqual } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';
import {
  ObjectStorage,
  type StoredObject,
  type UploadUrl,
  type UploadUrlInput,
} from './object-storage.js';

/** Why an upload to the local store was refused. */
export class LocalUploadError extends Error {
  constructor(
    readonly reason: 'forbidden' | 'invalid',
    message: string,
  ) {
    super(message);
  }
}

export interface LocalUploadRequest {
  key: string;
  contentType: string;
  sizeBytes: number;
  /** Unix seconds. */
  expires: number;
  signature: string;
}

/**
 * In development the frontend and the backend run on the same host on different ports, and the
 * HTTPS certificate is issued for that host name (not for `localhost`). So the default address
 * of this backend is the frontend's protocol and host with the backend's port.
 */
export function backendUrlFor(frontendOrigin: string, port: number): string {
  const { protocol, hostname } = new URL(frontendOrigin);
  return `${protocol}//${hostname}:${port}`;
}

const KEY = /^[A-Za-z0-9][A-Za-z0-9/_.-]{0,300}$/;

/**
 * Development storage: files live on this machine's disk and this backend both receives the
 * uploads and serves the pictures, so nothing else has to run. It follows the same flow as S3:
 * a short-lived signed address bound to one key, one type and one exact size.
 */
@Injectable()
export class LocalObjectStorage extends ObjectStorage {
  readonly root: string;
  private readonly baseUrl: string;
  private readonly secret: string;

  constructor(config: ConfigService<Env, true>) {
    super();
    this.root = resolve(config.get('LOCAL_STORAGE_DIR', { infer: true }));
    this.baseUrl = (
      config.get('STORAGE_LOCAL_BASE_URL', { infer: true }) ??
      backendUrlFor(
        config.get('FRONTEND_ORIGIN', { infer: true }),
        config.get('PORT', { infer: true }),
      )
    ).replace(/\/$/, '');
    this.secret = createHmac(
      'sha256',
      config.get('JWT_ACCESS_SECRET', { infer: true }),
    )
      .update('local-storage-upload')
      .digest('hex');
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async createUploadUrl(input: UploadUrlInput): Promise<UploadUrl> {
    this.pathOf(input.key); // refuses a key that would leave the storage folder
    const expires = Math.floor(Date.now() / 1000) + input.expiresInSeconds;
    const params = new URLSearchParams({
      key: input.key,
      type: input.contentType,
      size: String(input.sizeBytes),
      exp: String(expires),
      sig: this.sign(input.key, input.contentType, input.sizeBytes, expires),
    });
    return {
      url: `${this.baseUrl}/v1/public/media/upload?${params}`,
      headers: {
        'Content-Type': input.contentType,
        'Content-Length': String(input.sizeBytes),
      },
    };
  }

  /**
   * Receives the body of an upload. The address must be genuine and unexpired, and the body
   * exactly the size and type it was made for; anything else is refused and nothing is kept.
   */
  async receive(
    request: LocalUploadRequest,
    sent: {
      contentType: string | undefined;
      contentLength: number | undefined;
    },
    body: Readable,
  ): Promise<void> {
    if (
      !this.verify(request) ||
      request.expires * 1000 < Date.now() ||
      !KEY.test(request.key)
    ) {
      throw new LocalUploadError(
        'forbidden',
        'The upload link is invalid or has expired',
      );
    }
    if (sent.contentType?.split(';')[0]?.trim() !== request.contentType) {
      throw new LocalUploadError(
        'invalid',
        `Send Content-Type: ${request.contentType}`,
      );
    }
    if (
      sent.contentLength !== undefined &&
      sent.contentLength !== request.sizeBytes
    ) {
      throw new LocalUploadError(
        'invalid',
        'The body is not the size this link was made for',
      );
    }

    const target = this.pathOf(request.key);
    const temp = `${target}.${process.pid}.part`;
    await mkdir(dirname(target), { recursive: true });
    let received = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _enc, done) {
        received += chunk.length;
        // Stop as soon as it is too big: never write more than was promised.
        done(received > request.sizeBytes ? new Error('too-big') : null, chunk);
      },
    });
    try {
      await pipeline(body, counter, createWriteStream(temp));
      if (received !== request.sizeBytes) throw new Error('wrong-size');
      await rename(temp, target);
      await writeFile(
        `${target}.meta.json`,
        JSON.stringify({
          contentType: request.contentType,
          sizeBytes: received,
        }),
      );
    } catch (error) {
      await rm(temp, { force: true });
      if (
        error instanceof Error &&
        ['too-big', 'wrong-size'].includes(error.message)
      ) {
        throw new LocalUploadError(
          'invalid',
          'The body is not the size this link was made for',
        );
      }
      throw error;
    }
  }

  async stat(key: string): Promise<StoredObject | null> {
    const path = this.pathOf(key);
    try {
      const [file, meta] = await Promise.all([
        stat(path),
        readFile(`${path}.meta.json`, 'utf8'),
      ]);
      const parsed = JSON.parse(meta) as { contentType?: string };
      return { sizeBytes: file.size, contentType: parsed.contentType ?? null };
    } catch {
      return null;
    }
  }

  async remove(key: string): Promise<void> {
    const path = this.pathOf(key);
    await rm(path, { force: true });
    await rm(`${path}.meta.json`, { force: true });
  }

  publicUrl(key: string): string {
    return `${this.baseUrl}/media/${key}`;
  }

  private sign(
    key: string,
    type: string,
    size: number,
    expires: number,
  ): string {
    return createHmac('sha256', this.secret)
      .update(`${key}\n${type}\n${size}\n${expires}`)
      .digest('hex');
  }

  private verify(r: LocalUploadRequest): boolean {
    const expected = Buffer.from(
      this.sign(r.key, r.contentType, r.sizeBytes, r.expires),
      'hex',
    );
    const given = Buffer.from(r.signature, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  /** The file for a key, always inside the storage folder. */
  private pathOf(key: string): string {
    if (
      !KEY.test(key) ||
      key.split('/').some((part) => part === '..' || part === '.')
    ) {
      throw new LocalUploadError('invalid', 'Not a valid storage key');
    }
    const path = resolve(this.root, key);
    if (!path.startsWith(this.root + sep)) {
      throw new LocalUploadError('invalid', 'Not a valid storage key');
    }
    return path;
  }
}
