import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { ConfigService } from '@nestjs/config';
import {
  backendUrlFor,
  LocalObjectStorage,
  type LocalUploadRequest,
} from '../local-object-storage.js';

describe('LocalObjectStorage', () => {
  let dir: string;
  const make = () =>
    new LocalObjectStorage(
      new ConfigService({
        LOCAL_STORAGE_DIR: dir,
        STORAGE_LOCAL_BASE_URL: 'https://api.test/',
        PORT: 3000,
        JWT_ACCESS_SECRET: 'jwt-access-secret-jwt-access-secret-1',
      }) as never,
    );
  const KEY = 'movies/abc/poster-0123456789ab.png';
  const body = (bytes: number) => Buffer.alloc(bytes, 7);

  /** An upload request as the endpoint would build it from the signed address. */
  const requestFor = async (
    storage: LocalObjectStorage,
    over: { key?: string; type?: string; size?: number; seconds?: number } = {},
  ): Promise<LocalUploadRequest> => {
    const { url } = await storage.createUploadUrl({
      key: over.key ?? KEY,
      contentType: over.type ?? 'image/png',
      sizeBytes: over.size ?? 100,
      expiresInSeconds: over.seconds ?? 600,
    });
    const q = new URL(url).searchParams;
    return {
      key: q.get('key')!,
      contentType: q.get('type')!,
      sizeBytes: Number(q.get('size')),
      expires: Number(q.get('exp')),
      signature: q.get('sig')!,
    };
  };
  const send = (
    storage: LocalObjectStorage,
    request: LocalUploadRequest,
    data: Buffer,
    headers: { contentType?: string; contentLength?: number | null } = {},
  ) =>
    storage.receive(
      request,
      {
        contentType: headers.contentType ?? request.contentType,
        contentLength:
          headers.contentLength === null
            ? undefined
            : (headers.contentLength ?? data.length),
      },
      Readable.from([data]),
    );

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bmt-storage-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('makes an upload address on this backend that names the file, type, size and expiry', async () => {
    const { url, headers } = await make().createUploadUrl({
      key: KEY,
      contentType: 'image/png',
      sizeBytes: 321,
      expiresInSeconds: 600,
    });
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe(
      'https://api.test/v1/public/media/upload',
    );
    expect(parsed.searchParams.get('key')).toBe(KEY);
    expect(parsed.searchParams.get('type')).toBe('image/png');
    expect(parsed.searchParams.get('size')).toBe('321');
    expect(parsed.searchParams.get('sig')).toMatch(/^[0-9a-f]{64}$/);
    expect(headers).toEqual({
      'Content-Type': 'image/png',
      'Content-Length': '321',
    });
  });

  it('stores an upload, then reports it, serves its address and deletes it', async () => {
    const storage = make();
    const request = await requestFor(storage);
    await send(storage, request, body(100));

    expect(readFileSync(join(dir, KEY))).toEqual(body(100));
    expect(await storage.stat(KEY)).toEqual({
      sizeBytes: 100,
      contentType: 'image/png',
    });
    expect(storage.publicUrl(KEY)).toBe(`https://api.test/media/${KEY}`);

    await storage.remove(KEY);
    expect(await storage.stat(KEY)).toBeNull();
    expect(existsSync(join(dir, KEY))).toBe(false);
    await storage.remove(KEY); // deleting what is gone is fine
  });

  it('knows nothing about a key that was never uploaded', async () => {
    expect(await make().stat('movies/none/poster-0123456789ab.png')).toBeNull();
  });

  describe('refuses, and keeps nothing', () => {
    const noLeftovers = () => {
      const files = existsSync(join(dir, 'movies'))
        ? readdirSync(join(dir, 'movies', 'abc'))
        : [];
      expect(files).toEqual([]);
    };

    it('an address that was edited or signed by someone else', async () => {
      const storage = make();
      const request = await requestFor(storage);
      for (const bad of [
        { ...request, sizeBytes: 5000 },
        { ...request, key: 'movies/abc/poster-aaaaaaaaaaaa.png' },
        { ...request, contentType: 'image/jpeg' },
        { ...request, expires: request.expires + 1000 },
        { ...request, signature: '0'.repeat(64) },
        { ...request, signature: 'zz' },
      ]) {
        await expect(send(storage, bad, body(100))).rejects.toMatchObject({
          reason: 'forbidden',
        });
      }
      noLeftovers();
    });

    it('an address that has expired', async () => {
      const storage = make();
      const request = await requestFor(storage, { seconds: -10 });
      await expect(send(storage, request, body(100))).rejects.toMatchObject({
        reason: 'forbidden',
      });
      noLeftovers();
    });

    it('another file type, or another size than the address was made for', async () => {
      const storage = make();
      const request = await requestFor(storage);
      await expect(
        send(storage, request, body(100), { contentType: 'text/html' }),
      ).rejects.toMatchObject({ reason: 'invalid' });
      await expect(
        send(storage, request, body(100), { contentLength: 99 }),
      ).rejects.toMatchObject({ reason: 'invalid' });
      // A body longer or shorter than promised, whatever the headers claimed.
      await expect(
        send(storage, request, body(101), { contentLength: null }),
      ).rejects.toMatchObject({ reason: 'invalid' });
      await expect(
        send(storage, request, body(10), { contentLength: null }),
      ).rejects.toMatchObject({ reason: 'invalid' });
      expect(await storage.stat(KEY)).toBeNull();
      noLeftovers();
    });

    it('accepts a content type with parameters, as browsers sometimes send', async () => {
      const storage = make();
      const request = await requestFor(storage);
      await send(storage, request, body(100), {
        contentType: 'image/png; charset=binary',
      });
      expect((await storage.stat(KEY))?.sizeBytes).toBe(100);
    });
  });

  describe('keeps every file inside its folder', () => {
    const bad = [
      '../outside.png',
      'movies/../../outside.png',
      '/etc/passwd',
      'movies/./a.png',
      'movies\\a.png',
      '.hidden',
      '',
      'a b.png',
    ];

    it('refuses to make an address for a key that could escape', async () => {
      const storage = make();
      for (const key of bad) {
        await expect(
          storage.createUploadUrl({
            key,
            contentType: 'image/png',
            sizeBytes: 1,
            expiresInSeconds: 60,
          }),
        ).rejects.toThrow();
      }
    });

    it('answers a lookup or delete of such a key with an error, never touching the disk outside', async () => {
      const storage = make();
      for (const key of bad) {
        await expect(
          Promise.resolve().then(() => storage.stat(key)),
        ).rejects.toThrow();
        await expect(storage.remove(key)).rejects.toThrow();
      }
    });
  });

  describe('the default address of this backend', () => {
    it('is the frontend’s protocol and host on the backend’s port, so the certificate matches', () => {
      expect(backendUrlFor('https://bookmyticket.test:5173', 3000)).toBe(
        'https://bookmyticket.test:3000',
      );
      expect(backendUrlFor('http://localhost:5173', 4000)).toBe(
        'http://localhost:4000',
      );
      expect(backendUrlFor('https://app.example.com', 443)).toBe(
        'https://app.example.com:443',
      );
    });

    it('is used for upload and picture addresses when none is configured', async () => {
      const storage = new LocalObjectStorage(
        new ConfigService({
          LOCAL_STORAGE_DIR: dir,
          FRONTEND_ORIGIN: 'https://bookmyticket.test:5173',
          PORT: 3000,
          JWT_ACCESS_SECRET: 'jwt-access-secret-jwt-access-secret-1',
        }) as never,
      );
      expect(storage.publicUrl(KEY)).toBe(
        `https://bookmyticket.test:3000/media/${KEY}`,
      );
      const { url } = await storage.createUploadUrl({
        key: KEY,
        contentType: 'image/png',
        sizeBytes: 1,
        expiresInSeconds: 60,
      });
      expect(new URL(url).origin).toBe('https://bookmyticket.test:3000');
    });

    it('is overridden by STORAGE_LOCAL_BASE_URL', () => {
      expect(make().publicUrl(KEY)).toBe(`https://api.test/media/${KEY}`);
    });
  });
});
