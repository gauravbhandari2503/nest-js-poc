import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { LocalObjectStorage } from '../../src/infra/storage/local-object-storage.js';
import { createApp } from '../auth/helpers.js';
import { uid } from '../db/helpers.js';

/** The development upload endpoint, called the way the browser calls it. */
describe('local upload endpoint (HTTP)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let storage: LocalObjectStorage;
  const keys: string[] = [];

  /** A signed upload address as the movie image endpoint would hand out. */
  const addressFor = async (
    over: { type?: string; size?: number; seconds?: number } = {},
  ) => {
    const key =
      `movies/${uid()}/poster-${uid()}${uid().slice(0, 4)}.png`.replace(
        /[^a-z0-9/._-]/gi,
        'a',
      );
    keys.push(key);
    const { url } = await storage.createUploadUrl({
      key,
      contentType: over.type ?? 'image/png',
      sizeBytes: over.size ?? 64,
      expiresInSeconds: over.seconds ?? 600,
    });
    const parsed = new URL(url);
    return { key, path: `${parsed.pathname}${parsed.search}` };
  };

  beforeAll(async () => {
    ({ app } = await createApp());
    await app.listen(0);
    http = request(app.getHttpServer());
    storage = app.get(LocalObjectStorage);
  });

  afterAll(async () => {
    for (const key of keys) await storage.remove(key).catch(() => undefined);
    rmSync(join(storage.root, 'movies'), { recursive: true, force: true });
    await app.close();
  });

  it('stores the file, with no login, and reports it afterwards', async () => {
    const { key, path } = await addressFor({ size: 64 });
    const res = await http
      .put(path)
      .set('Content-Type', 'image/png')
      .send(Buffer.alloc(64, 9));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ stored: true });

    expect(readFileSync(join(storage.root, key))).toEqual(Buffer.alloc(64, 9));
    expect(await storage.stat(key)).toEqual({
      sizeBytes: 64,
      contentType: 'image/png',
    });
  });

  it('refuses an address that was changed or has expired, and stores nothing', async () => {
    const edited = await addressFor({ size: 64 });
    const tampered = edited.path.replace('size=64', 'size=65');
    expect(
      (
        await http
          .put(tampered)
          .set('Content-Type', 'image/png')
          .send(Buffer.alloc(65))
      ).status,
    ).toBe(403);

    const expired = await addressFor({ seconds: -5 });
    const res = await http
      .put(expired.path)
      .set('Content-Type', 'image/png')
      .send(Buffer.alloc(64));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN');
    for (const { key } of [edited, expired])
      expect(existsSync(join(storage.root, key))).toBe(false);
  });

  it('refuses another type or size than the address was made for', async () => {
    const { key, path } = await addressFor({ size: 64 });
    const wrongType = await http
      .put(path)
      .set('Content-Type', 'text/html')
      .send(Buffer.alloc(64));
    expect(wrongType.status).toBe(422);
    const wrongSize = await http
      .put(path)
      .set('Content-Type', 'image/png')
      .send(Buffer.alloc(80));
    expect(wrongSize.status).toBe(422);
    expect(wrongSize.body.code).toBe('VALIDATION_FAILED');
    expect(existsSync(join(storage.root, key))).toBe(false);
  });

  it('refuses a call that is missing parts of the address', async () => {
    expect(
      (
        await http
          .put('/v1/public/media/upload')
          .set('Content-Type', 'image/png')
          .send(Buffer.alloc(4))
      ).status,
    ).toBe(422);
    const { path } = await addressFor();
    const noSig = path.replace(/&sig=[0-9a-f]+/, '');
    expect(
      (
        await http
          .put(noSig)
          .set('Content-Type', 'image/png')
          .send(Buffer.alloc(64))
      ).status,
    ).toBe(422);
  });

  it('cannot be used to write outside the storage folder', async () => {
    const { path } = await addressFor();
    const escaping = path.replace(
      /key=[^&]+/,
      `key=${encodeURIComponent('../../../tmp/evil.png')}`,
    );
    const res = await http
      .put(escaping)
      .set('Content-Type', 'image/png')
      .send(Buffer.alloc(64));
    expect([403, 422]).toContain(res.status);
    expect(existsSync('/tmp/evil.png')).toBe(false);
  });
});
