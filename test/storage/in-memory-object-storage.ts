import {
  ObjectStorage,
  type StoredObject,
  type UploadUrl,
  type UploadUrlInput,
} from '../../src/infra/storage/object-storage.js';
import { StorageUnavailableError } from '../../src/infra/storage/s3-object-storage.js';

/**
 * Stands in for S3 in the tests, so none of them needs a storage server. `put` plays the
 * browser uploading a file to the upload URL.
 */
export class InMemoryObjectStorage extends ObjectStorage {
  readonly files = new Map<string, StoredObject>();
  readonly removed: string[] = [];
  /** Set to true to make every call fail the way an unreachable storage would. */
  unavailable = false;

  private check(): void {
    if (this.unavailable) throw new StorageUnavailableError('storage is down');
  }

  createUploadUrl(input: UploadUrlInput): Promise<UploadUrl> {
    this.check();
    return Promise.resolve({
      url: `https://storage.test/upload/${input.key}?expires=${input.expiresInSeconds}`,
      headers: {
        'Content-Type': input.contentType,
        'Content-Length': String(input.sizeBytes),
      },
    });
  }

  /** The browser's upload. */
  put(key: string, sizeBytes: number, contentType: string): void {
    this.files.set(key, { sizeBytes, contentType });
  }

  stat(key: string): Promise<StoredObject | null> {
    this.check();
    return Promise.resolve(this.files.get(key) ?? null);
  }

  remove(key: string): Promise<void> {
    this.check();
    this.files.delete(key);
    this.removed.push(key);
    return Promise.resolve();
  }

  publicUrl(key: string): string {
    return `https://cdn.test/${key}`;
  }
}
