import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { runSeed } from '../../prisma/seed/run.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createAccount, createApp, PASSWORD } from '../auth/helpers.js';
import {
  createCompany,
  createShow,
  createTestPrisma,
  minutes,
  uid,
} from '../db/helpers.js';
import type { InMemoryObjectStorage } from '../storage/in-memory-object-storage.js';

const MB = 1024 * 1024;
const VIDEO = 'dQw4w9WgXcQ';
const WATCH = `https://www.youtube.com/watch?v=${VIDEO}`;
const EMBED = `https://www.youtube-nocookie.com/embed/${VIDEO}`;

describe('movie posters, banners and trailers (HTTP)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let storage: InMemoryObjectStorage;
  let adminToken: string;
  let staffToken: string;
  let customerToken: string;

  const login = async (email: string): Promise<string> =>
    (await http.post('/v1/auth/login').send({ email, password: PASSWORD })).body
      .data.accessToken;
  const as = (token: string) => ({
    get: (url: string) =>
      http.get(url).set({ Authorization: `Bearer ${token}` }),
    post: (url: string) =>
      http.post(url).set({ Authorization: `Bearer ${token}` }),
    put: (url: string) =>
      http.put(url).set({ Authorization: `Bearer ${token}` }),
    patch: (url: string) =>
      http.patch(url).set({ Authorization: `Bearer ${token}` }),
    delete: (url: string) =>
      http.delete(url).set({ Authorization: `Bearer ${token}` }),
  });
  const admin = () => as(adminToken);

  const newMovie = async (extra: Record<string, unknown> = {}) =>
    (
      await admin()
        .post('/v1/platform/movies')
        .send({
          title: `Movie ${uid()}`,
          description: 'A film',
          durationMinutes: 120,
          language: 'Hindi',
          certification: 'UA',
          genres: ['Drama'],
          releaseDate: '2026-12-25',
          ...extra,
        })
        .expect(201)
    ).body.data as { id: string; posterUrl: string | null };

  const requestUpload = (movieId: string, body: Record<string, unknown> = {}) =>
    admin()
      .post(`/v1/platform/movies/${movieId}/images/uploads`)
      .send({
        kind: 'poster',
        contentType: 'image/jpeg',
        sizeBytes: 200_000,
        ...body,
      });
  /** The whole two-step dance, the way the browser does it. */
  const uploadImage = async (
    movieId: string,
    kind: 'poster' | 'banner',
    contentType = 'image/jpeg',
    sizeBytes = 200_000,
  ) => {
    const up = (
      await requestUpload(movieId, { kind, contentType, sizeBytes }).expect(200)
    ).body.data;
    storage.put(up.key, sizeBytes, contentType);
    const res = await admin()
      .put(`/v1/platform/movies/${movieId}/images/${kind}`)
      .send({ key: up.key });
    return { key: up.key as string, res };
  };
  const audit = (entityId: string, action: string) =>
    prisma.auditLog.findMany({ where: { entityId, action } });

  beforeAll(async () => {
    prisma = createTestPrisma();
    await runSeed(prisma, {
      adminEmail: process.env['SEED_ADMIN_EMAIL']!,
      adminPassword: process.env['SEED_ADMIN_PASSWORD']!,
    });
    ({ app, storage } = await createApp());
    await app.listen(0);
    http = request(app.getHttpServer());

    const superAdmin = await createAccount(prisma, 'SUPER_ADMIN');
    adminToken = await login(superAdmin.email);
    const company = await createCompany(prisma, superAdmin.id);
    staffToken = await login(
      (
        await createAccount(prisma, 'STAFF', {
          companyId: company.id,
          isOwner: true,
        })
      ).email,
    );
    customerToken = await login((await createAccount(prisma, 'CLIENT')).email);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  beforeEach(() => {
    storage.unavailable = false;
  });

  describe('a new movie', () => {
    it('has no pictures and no trailer, shown as null everywhere', async () => {
      const movie = await newMovie();
      const empty = {
        posterUrl: null,
        bannerUrl: null,
        trailerUrl: null,
        trailerEmbedUrl: null,
      };
      expect(movie).toMatchObject(empty);
      expect(
        (await admin().get(`/v1/platform/movies/${movie.id}`)).body.data,
      ).toMatchObject(empty);
      expect(
        (await as(staffToken).get(`/v1/admin/movies/${movie.id}`)).body.data,
      ).toMatchObject(empty);
      expect(
        (await http.get(`/v1/public/movies/${movie.id}`).expect(200)).body.data,
      ).toMatchObject(empty);
    });
  });

  describe('the trailer (a YouTube link)', () => {
    it('is stored in one canonical form, with the address to embed', async () => {
      const movie = await newMovie({
        trailerUrl: `https://youtu.be/${VIDEO}?si=abc`,
      });
      expect(movie).toMatchObject({
        trailerUrl: WATCH,
        trailerEmbedUrl: EMBED,
      });
      const seen = await http.get(`/v1/public/movies/${movie.id}`).expect(200);
      expect(seen.body.data).toMatchObject({
        trailerUrl: WATCH,
        trailerEmbedUrl: EMBED,
      });
    });

    it('can be added, changed and removed with an edit', async () => {
      const movie = await newMovie();
      const added = await admin()
        .patch(`/v1/platform/movies/${movie.id}`)
        .send({ trailerUrl: `https://www.youtube.com/embed/${VIDEO}` })
        .expect(200);
      expect(added.body.data).toMatchObject({
        trailerUrl: WATCH,
        trailerEmbedUrl: EMBED,
      });

      const changed = await admin()
        .patch(`/v1/platform/movies/${movie.id}`)
        .send({ trailerUrl: 'https://www.youtube.com/shorts/abcdefghijk' })
        .expect(200);
      expect(changed.body.data.trailerUrl).toBe(
        'https://www.youtube.com/watch?v=abcdefghijk',
      );

      const removed = await admin()
        .patch(`/v1/platform/movies/${movie.id}`)
        .send({ trailerUrl: null })
        .expect(200);
      expect(removed.body.data).toMatchObject({
        trailerUrl: null,
        trailerEmbedUrl: null,
      });
      expect(await audit(movie.id, 'movie.updated')).toHaveLength(3);
    });

    it('refuses a link that is not a YouTube video, naming the field', async () => {
      const movie = await newMovie();
      for (const link of [
        'https://vimeo.com/123456789',
        'https://evil.com/watch?v=dQw4w9WgXcQ',
        `http://www.youtube.com/watch?v=${VIDEO}`,
        'https://www.youtube.com/@channel',
        'javascript:alert(1)',
        'not a link',
      ]) {
        const res = await admin()
          .patch(`/v1/platform/movies/${movie.id}`)
          .send({ trailerUrl: link })
          .expect(422);
        expect(res.body.errors[0].field).toBe('trailerUrl');
      }
      await admin()
        .post('/v1/platform/movies')
        .send({
          title: `Movie ${uid()}`,
          description: 'x',
          durationMinutes: 90,
          language: 'Hindi',
          certification: 'U',
          genres: [],
          releaseDate: '2026-12-25',
          trailerUrl: 'https://vimeo.com/1',
        })
        .expect(422);
      expect(
        (await admin().get(`/v1/platform/movies/${movie.id}`)).body.data
          .trailerUrl,
      ).toBeNull();
    });
  });

  describe('step 1: asking for an upload address', () => {
    it('gives a signed address for that exact file, and changes nothing yet', async () => {
      const movie = await newMovie();
      const res = await requestUpload(movie.id, {
        kind: 'banner',
        contentType: 'image/webp',
        sizeBytes: 1_234_567,
      }).expect(200);
      const up = res.body.data;
      expect(up).toMatchObject({
        method: 'PUT',
        expiresInSeconds: 600,
        maxBytes: 5 * MB,
        headers: { 'Content-Type': 'image/webp', 'Content-Length': '1234567' },
      });
      expect(up.key).toMatch(
        new RegExp(`^movies/${movie.id}/banner-[0-9a-f]{12}\\.webp$`),
      );
      expect(up.uploadUrl).toContain(up.key);
      expect(
        (await admin().get(`/v1/platform/movies/${movie.id}`)).body.data
          .bannerUrl,
      ).toBeNull();
    });

    it('refuses other file types, empty or oversized files, and an unknown picture', async () => {
      const movie = await newMovie();
      for (const bad of [
        { contentType: 'image/gif' },
        { contentType: 'image/svg+xml' },
        { contentType: 'application/pdf' },
        { contentType: 'video/mp4' },
        { sizeBytes: 0 },
        { sizeBytes: 5 * MB + 1 },
        { sizeBytes: 1.5 },
        { kind: 'trailer' },
      ]) {
        const res = await requestUpload(movie.id, bad).expect(422);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
      await requestUpload(movie.id, { sizeBytes: 5 * MB }).expect(200); // exactly the limit
    });

    it('is only for the super admin, and only for a movie that is still listed', async () => {
      const movie = await newMovie();
      const body = {
        kind: 'poster',
        contentType: 'image/png',
        sizeBytes: 1000,
      };
      await as(staffToken)
        .post(`/v1/platform/movies/${movie.id}/images/uploads`)
        .send(body)
        .expect(403);
      await as(customerToken)
        .post(`/v1/platform/movies/${movie.id}/images/uploads`)
        .send(body)
        .expect(403);
      await http
        .post(`/v1/platform/movies/${movie.id}/images/uploads`)
        .send(body)
        .expect(401);
      await requestUpload(randomUUID()).expect(404);

      await admin().delete(`/v1/platform/movies/${movie.id}`).expect(204);
      expect((await requestUpload(movie.id).expect(409)).body.code).toBe(
        'INVALID_STATE_TRANSITION',
      );
    });

    it('answers 503 when storage is down', async () => {
      const movie = await newMovie();
      storage.unavailable = true;
      const res = await requestUpload(movie.id).expect(503);
      expect(res.body.code).toBe('STORAGE_UNAVAILABLE');
    });
  });

  describe('step 2: attaching the uploaded file', () => {
    it('shows the poster and banner everywhere once attached', async () => {
      const movie = await newMovie();
      const poster = await uploadImage(movie.id, 'poster', 'image/png');
      expect(poster.res.status).toBe(200);
      expect(poster.res.body.data.posterUrl).toBe(
        `https://cdn.test/${poster.key}`,
      );
      const banner = await uploadImage(
        movie.id,
        'banner',
        'image/webp',
        900_000,
      );
      expect(banner.res.body.data).toMatchObject({
        posterUrl: `https://cdn.test/${poster.key}`,
        bannerUrl: `https://cdn.test/${banner.key}`,
      });

      const expected = {
        posterUrl: `https://cdn.test/${poster.key}`,
        bannerUrl: `https://cdn.test/${banner.key}`,
      };
      expect(
        (await admin().get(`/v1/platform/movies/${movie.id}`)).body.data,
      ).toMatchObject(expected);
      expect(
        (await as(staffToken).get(`/v1/admin/movies/${movie.id}`)).body.data,
      ).toMatchObject(expected);
      expect(
        (await http.get(`/v1/public/movies/${movie.id}`)).body.data,
      ).toMatchObject(expected);
      const list = await as(staffToken).get(
        '/v1/admin/movies?q=' +
          encodeURIComponent(
            (await admin().get(`/v1/platform/movies/${movie.id}`)).body.data
              .title,
          ),
      );
      expect(list.body.data.items[0]).toMatchObject(expected);
      expect(await audit(movie.id, 'movie.image_set')).toHaveLength(2);
    });

    it('appears on the customer show pages too', async () => {
      const movie = await newMovie({ trailerUrl: WATCH });
      const { key } = await uploadImage(movie.id, 'poster');

      const superAdmin = await createAccount(prisma, 'SUPER_ADMIN');
      const company = await createCompany(prisma, superAdmin.id);
      const city = await prisma.city.create({
        data: { name: `City ${uid()}`, state: 'Test State' },
      });
      const theater = await prisma.theater.create({
        data: {
          companyId: company.id,
          cityId: city.id,
          name: 'T',
          address: 'x',
          pincode: '400001',
        },
      });
      const screen = await prisma.screen.create({
        data: { companyId: company.id, theaterId: theater.id, name: 'S' },
      });
      const category = await prisma.seatCategory.create({
        data: { companyId: company.id, name: 'Gold' },
      });
      await prisma.seat.create({
        data: {
          companyId: company.id,
          screenId: screen.id,
          seatCategoryId: category.id,
          rowLabel: 'A',
          seatNumber: 1,
          colIndex: 1,
        },
      });
      const startsAt = new Date('2095-06-10T10:00:00.000Z');
      const show = await createShow(
        prisma,
        { company, screen },
        movie.id,
        startsAt,
        minutes(startsAt, 150),
      );
      await prisma.showPrice.create({
        data: { showId: show.id, seatCategoryId: category.id, price: 10000 },
      });

      const detail = await http.get(`/v1/public/shows/${show.id}`).expect(200);
      expect(detail.body.data.movie).toMatchObject({
        posterUrl: `https://cdn.test/${key}`,
        trailerUrl: WATCH,
        trailerEmbedUrl: EMBED,
        bannerUrl: null,
      });
      const movies = await http
        .get(`/v1/public/movies?cityId=${city.id}`)
        .expect(200);
      expect(movies.body.data.items[0]).toMatchObject({
        id: movie.id,
        posterUrl: `https://cdn.test/${key}`,
      });
      const day = await http
        .get(`/v1/public/shows?cityId=${city.id}&date=2095-06-10`)
        .expect(200);
      expect(day.body.data.theaters[0].shows[0].movie.posterUrl).toBe(
        `https://cdn.test/${key}`,
      );
    });

    it('replaces the old file, which is deleted from storage', async () => {
      const movie = await newMovie();
      const first = await uploadImage(movie.id, 'poster');
      const second = await uploadImage(movie.id, 'poster', 'image/webp');
      expect(second.res.body.data.posterUrl).toBe(
        `https://cdn.test/${second.key}`,
      );
      expect(storage.files.has(first.key)).toBe(false);
      expect(storage.removed).toContain(first.key);
      expect(storage.files.has(second.key)).toBe(true);
    });

    it('is harmless to repeat', async () => {
      const movie = await newMovie();
      const { key } = await uploadImage(movie.id, 'poster');
      const again = await admin()
        .put(`/v1/platform/movies/${movie.id}/images/poster`)
        .send({ key })
        .expect(200);
      expect(again.body.data.posterUrl).toBe(`https://cdn.test/${key}`);
      expect(storage.files.has(key)).toBe(true);
      expect(await audit(movie.id, 'movie.image_set')).toHaveLength(1);
    });

    it('refuses a key that is not an upload for this movie and picture', async () => {
      const movie = await newMovie();
      const other = await newMovie();
      const theirs = (await requestUpload(other.id).expect(200)).body.data;
      storage.put(theirs.key, 1000, 'image/jpeg');
      const mine = (await requestUpload(movie.id).expect(200)).body.data;
      storage.put(mine.key, 1000, 'image/jpeg');

      for (const key of [
        theirs.key, // another movie's file
        `movies/${movie.id}/poster-0123456789ab.jpg`, // never handed out, not stored
        'movies/../secrets/poster-0123456789ab.jpg',
        'anything',
      ]) {
        const res = await admin()
          .put(`/v1/platform/movies/${movie.id}/images/poster`)
          .send({ key })
          .expect(422);
        expect(res.body.errors[0].field).toBe('key');
      }
      // The right file, but for the other picture.
      await admin()
        .put(`/v1/platform/movies/${movie.id}/images/banner`)
        .send({ key: mine.key })
        .expect(422);
      expect(
        (await admin().get(`/v1/platform/movies/${movie.id}`)).body.data
          .posterUrl,
      ).toBeNull();
      await admin()
        .put(`/v1/platform/movies/${movie.id}/images/poster`)
        .send({})
        .expect(422);
    });

    it('refuses a file that was never uploaded', async () => {
      const movie = await newMovie();
      const up = (await requestUpload(movie.id).expect(200)).body.data;
      const res = await admin()
        .put(`/v1/platform/movies/${movie.id}/images/poster`)
        .send({ key: up.key })
        .expect(422);
      expect(res.body.errors[0].message).toMatch(/upload it first/);
    });

    it('refuses, and deletes, an upload that is the wrong type or too big', async () => {
      const movie = await newMovie();
      for (const [contentType, size] of [
        ['image/gif', 1000],
        ['text/html', 1000],
        ['image/jpeg', 5 * MB + 1],
        ['image/jpeg', 0],
      ] as const) {
        const up = (await requestUpload(movie.id).expect(200)).body.data;
        storage.put(up.key, size, contentType); // what actually reached storage
        await admin()
          .put(`/v1/platform/movies/${movie.id}/images/poster`)
          .send({ key: up.key })
          .expect(422);
        expect(storage.files.has(up.key)).toBe(false);
      }
      expect(
        (await admin().get(`/v1/platform/movies/${movie.id}`)).body.data
          .posterUrl,
      ).toBeNull();
    });

    it('answers 404 for an unknown picture or movie, 409 for a removed movie, 503 when storage is down', async () => {
      const movie = await newMovie();
      const { key } = await uploadImage(movie.id, 'poster');
      await admin()
        .put(`/v1/platform/movies/${movie.id}/images/trailer`)
        .send({ key })
        .expect(404);
      await admin()
        .put(`/v1/platform/movies/${randomUUID()}/images/poster`)
        .send({ key })
        .expect(404);

      const fresh = (
        await requestUpload(movie.id, { kind: 'banner' }).expect(200)
      ).body.data;
      storage.put(fresh.key, 1000, 'image/jpeg');
      storage.unavailable = true;
      expect(
        (
          await admin()
            .put(`/v1/platform/movies/${movie.id}/images/banner`)
            .send({ key: fresh.key })
            .expect(503)
        ).body.code,
      ).toBe('STORAGE_UNAVAILABLE');
      storage.unavailable = false;

      await admin().delete(`/v1/platform/movies/${movie.id}`).expect(204);
      await admin()
        .put(`/v1/platform/movies/${movie.id}/images/banner`)
        .send({ key: fresh.key })
        .expect(409);
    });

    it('is only for the super admin', async () => {
      const movie = await newMovie();
      const up = (await requestUpload(movie.id).expect(200)).body.data;
      storage.put(up.key, 1000, 'image/jpeg');
      const url = `/v1/platform/movies/${movie.id}/images/poster`;
      await as(staffToken).put(url).send({ key: up.key }).expect(403);
      await as(customerToken).put(url).send({ key: up.key }).expect(403);
      await http.put(url).send({ key: up.key }).expect(401);
    });
  });

  describe('removing a picture', () => {
    it('clears it and deletes the file, and repeating it is fine', async () => {
      const movie = await newMovie();
      const { key } = await uploadImage(movie.id, 'poster');
      await admin()
        .delete(`/v1/platform/movies/${movie.id}/images/poster`)
        .expect(204);
      expect(
        (await admin().get(`/v1/platform/movies/${movie.id}`)).body.data
          .posterUrl,
      ).toBeNull();
      expect(storage.files.has(key)).toBe(false);
      expect(await audit(movie.id, 'movie.image_removed')).toHaveLength(1);

      await admin()
        .delete(`/v1/platform/movies/${movie.id}/images/poster`)
        .expect(204);
      expect(await audit(movie.id, 'movie.image_removed')).toHaveLength(1);
    });

    it('leaves the other picture alone, and refuses staff and unknown pictures', async () => {
      const movie = await newMovie();
      const poster = await uploadImage(movie.id, 'poster');
      const banner = await uploadImage(movie.id, 'banner');
      await as(staffToken)
        .delete(`/v1/platform/movies/${movie.id}/images/poster`)
        .expect(403);
      await admin()
        .delete(`/v1/platform/movies/${movie.id}/images/video`)
        .expect(404);
      await admin()
        .delete(`/v1/platform/movies/${movie.id}/images/banner`)
        .expect(204);
      const now = (await admin().get(`/v1/platform/movies/${movie.id}`)).body
        .data;
      expect(now.posterUrl).toBe(`https://cdn.test/${poster.key}`);
      expect(now.bannerUrl).toBeNull();
      expect(storage.files.has(banner.key)).toBe(false);
    });
  });
});
