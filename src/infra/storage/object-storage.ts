export interface UploadUrlInput {
  key: string;
  contentType: string;
  /** The exact size the client will send; the URL only accepts that many bytes. */
  sizeBytes: number;
  expiresInSeconds: number;
}

export interface UploadUrl {
  url: string;
  /** Headers the client must send with the PUT, exactly as given. */
  headers: Record<string, string>;
}

export interface StoredObject {
  sizeBytes: number;
  contentType: string | null;
}

/**
 * Where uploaded files live (S3, or MinIO in development). Business code knows only this
 * interface. Files go straight from the browser to storage through a short-lived upload
 * URL, so large files never pass through the API.
 */
export abstract class ObjectStorage {
  /** A URL the browser can PUT one file to, valid for `expiresInSeconds`. */
  abstract createUploadUrl(input: UploadUrlInput): Promise<UploadUrl>;
  /** What is stored under the key, or null if nothing is. */
  abstract stat(key: string): Promise<StoredObject | null>;
  /** Deletes the file; deleting something that is not there is fine. */
  abstract remove(key: string): Promise<void>;
  /** The address customers load the file from (the bucket is publicly readable). */
  abstract publicUrl(key: string): string;
}
