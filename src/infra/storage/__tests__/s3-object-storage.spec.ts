import { ConfigService } from '@nestjs/config';
import {
  S3ObjectStorage,
  StorageUnavailableError,
} from '../s3-object-storage.js';

const storage = (over: Record<string, unknown> = {}) =>
  new S3ObjectStorage(
    new ConfigService({
      S3_ENDPOINT: 'http://localhost:9000',
      S3_REGION: 'us-east-1',
      S3_BUCKET: 'bmt-media',
      S3_ACCESS_KEY: 'test-access',
      S3_SECRET_KEY: 'test-secret',
      S3_FORCE_PATH_STYLE: true,
      ...over,
    }) as never,
  );

describe('S3ObjectStorage', () => {
  describe('createUploadUrl', () => {
    it('signs a PUT for exactly this file: the key, the type and the size', async () => {
      const { url, headers } = await storage().createUploadUrl({
        key: 'movies/abc/poster-0123456789ab.png',
        contentType: 'image/png',
        sizeBytes: 1234,
        expiresInSeconds: 600,
      });
      const parsed = new URL(url);

      expect(parsed.origin).toBe('http://localhost:9000');
      expect(parsed.pathname).toBe(
        '/bmt-media/movies/abc/poster-0123456789ab.png',
      );
      expect(parsed.searchParams.get('X-Amz-Expires')).toBe('600');
      expect(parsed.searchParams.get('X-Amz-Signature')).toMatch(
        /^[0-9a-f]{64}$/,
      );
      // The size and type are part of what was signed, so a different file is refused.
      const signed = parsed.searchParams.get('X-Amz-SignedHeaders') ?? '';
      expect(signed).toContain('content-length');
      expect(signed).toContain('content-type');
      expect(headers).toEqual({
        'Content-Type': 'image/png',
        'Content-Length': '1234',
      });
    });

    it('carries no checksum of the body: the body is not known when the address is made', async () => {
      const { url } = await storage().createUploadUrl({
        key: 'k.png',
        contentType: 'image/png',
        sizeBytes: 1234,
        expiresInSeconds: 60,
      });
      const q = new URL(url).searchParams;
      expect(
        [...q.keys()].filter((k) => k.toLowerCase().includes('checksum')),
      ).toEqual([]);
      expect(q.get('X-Amz-Content-Sha256')).toBe('UNSIGNED-PAYLOAD');
    });

    it('never puts the secret key in the URL', async () => {
      const { url } = await storage().createUploadUrl({
        key: 'k.png',
        contentType: 'image/png',
        sizeBytes: 1,
        expiresInSeconds: 60,
      });
      expect(url).not.toContain('test-secret');
    });

    it('gives a different signature for a different size', async () => {
      const make = (sizeBytes: number) =>
        storage()
          .createUploadUrl({
            key: 'k.png',
            contentType: 'image/png',
            sizeBytes,
            expiresInSeconds: 60,
          })
          .then(({ url }) => new URL(url).searchParams.get('X-Amz-Signature'));
      expect(await make(1000)).not.toBe(await make(1001));
    });
  });

  describe('publicUrl', () => {
    it('is the endpoint and bucket by default', () => {
      expect(storage().publicUrl('movies/a.png')).toBe(
        'http://localhost:9000/bmt-media/movies/a.png',
      );
    });

    it('uses the configured public address, without a doubled slash', () => {
      expect(
        storage({
          S3_PUBLIC_BASE_URL: 'https://cdn.example.com/media/',
        }).publicUrl('movies/a.png'),
      ).toBe('https://cdn.example.com/media/movies/a.png');
    });
  });

  describe('when it is not configured', () => {
    const unconfigured = () =>
      storage({
        S3_ENDPOINT: undefined,
        S3_ACCESS_KEY: undefined,
        S3_SECRET_KEY: undefined,
      });

    it('still builds, and every call says storage is unavailable', async () => {
      const s = unconfigured();
      await expect(s.stat('k')).rejects.toBeInstanceOf(StorageUnavailableError);
      await expect(s.remove('k')).rejects.toBeInstanceOf(
        StorageUnavailableError,
      );
      await expect(
        s.createUploadUrl({
          key: 'k',
          contentType: 'image/png',
          sizeBytes: 1,
          expiresInSeconds: 60,
        }),
      ).rejects.toBeInstanceOf(StorageUnavailableError);
    });
  });
});
