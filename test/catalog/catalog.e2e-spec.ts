import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { runSeed } from '../../prisma/seed/run.js';
import { SystemRole } from '../../src/common/auth/permissions.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import {
  createAccount,
  createApp,
  createTenant,
  PASSWORD,
} from '../auth/helpers.js';
import { createTestPrisma, uid } from '../db/helpers.js';

describe('catalog: cities and movies (HTTP)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let admin: { id: string; email: string };
  let adminToken: string;
  let staffToken: string;
  let clientToken: string;

  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const tokenFor = async (email: string): Promise<string> =>
    (await http.post('/v1/auth/login').send({ email, password: PASSWORD })).body
      .data.accessToken;
  const asAdmin = {
    post: (url: string) => http.post(url).set(bearer(adminToken)),
    get: (url: string) => http.get(url).set(bearer(adminToken)),
    patch: (url: string) => http.patch(url).set(bearer(adminToken)),
    delete: (url: string) => http.delete(url).set(bearer(adminToken)),
  };
  const asStaff = (url: string) => http.get(url).set(bearer(staffToken));

  const auditRows = (entityId: string, action?: string) =>
    prisma.auditLog.findMany({
      where: { entityId, ...(action ? { action } : {}) },
    });

  const movieBody = (overrides: Record<string, unknown> = {}) => ({
    title: `Movie ${uid()}`,
    description: 'A film',
    durationMinutes: 142,
    language: 'Hindi',
    certification: 'UA',
    genres: ['action', ' Drama ', 'ACTION'],
    releaseDate: '2026-12-25',
    ...overrides,
  });

  beforeAll(async () => {
    prisma = createTestPrisma();
    await runSeed(prisma, {
      adminEmail: process.env['SEED_ADMIN_EMAIL']!,
      adminPassword: process.env['SEED_ADMIN_PASSWORD']!,
    });
    ({ app } = await createApp());
    await app.listen(0);
    http = request(app.getHttpServer());
    admin = await createAccount(prisma, 'SUPER_ADMIN');
    adminToken = await tokenFor(admin.email);
    const company = await createTenant(prisma, admin.id);
    staffToken = await tokenFor(
      (
        await createAccount(prisma, 'STAFF', {
          companyId: company.id,
          roleName: SystemRole.MaintenanceStaff,
        })
      ).email,
    );
    clientToken = await tokenFor((await createAccount(prisma, 'CLIENT')).email);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('cities', () => {
    const state = `State ${uid()}`;

    it('creates a city with an audit entry and refuses a case-insensitive duplicate', async () => {
      const name = `Newtown ${uid()}`;
      const res = await asAdmin
        .post('/v1/platform/cities')
        .send({ name: `  ${name} `, state })
        .expect(201);
      expect(res.body.data).toMatchObject({ name, state, isActive: true });

      const audit = await auditRows(res.body.data.id, 'city.created');
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        actorId: admin.id,
        companyId: null,
        module: 'catalog',
      });
      expect(audit[0]!.correlationId).toBe(res.body.correlationId);

      const dup = await asAdmin
        .post('/v1/platform/cities')
        .send({ name: name.toUpperCase(), state: state.toLowerCase() })
        .expect(409);
      expect(dup.body.code).toBe('CITY_EXISTS');

      // The same name in another state is a different city.
      await asAdmin
        .post('/v1/platform/cities')
        .send({ name, state: `Other ${uid()}` })
        .expect(201);
    });

    it('validates the body', async () => {
      const res = await asAdmin
        .post('/v1/platform/cities')
        .send({ name: '', extra: true })
        .expect(422);
      expect(
        (res.body.errors as { field: string }[]).map((e) => e.field),
      ).toEqual(expect.arrayContaining(['name', 'state', 'extra']));
    });

    it('updates, records only real changes, and refuses a rename onto another city', async () => {
      const a = (
        await asAdmin
          .post('/v1/platform/cities')
          .send({ name: `Alpha ${uid()}`, state })
          .expect(201)
      ).body.data;
      const b = (
        await asAdmin
          .post('/v1/platform/cities')
          .send({ name: `Beta ${uid()}`, state })
          .expect(201)
      ).body.data;

      const off = await asAdmin
        .patch(`/v1/platform/cities/${a.id}`)
        .send({ isActive: false })
        .expect(200);
      expect(off.body.data.isActive).toBe(false);
      const [entry] = await auditRows(a.id, 'city.updated');
      expect(entry).toMatchObject({
        before: { isActive: true },
        after: { isActive: false },
      });

      // Same value again: nothing changes, nothing is logged.
      await asAdmin
        .patch(`/v1/platform/cities/${a.id}`)
        .send({ isActive: false })
        .expect(200);
      expect(await auditRows(a.id, 'city.updated')).toHaveLength(1);

      const clash = await asAdmin
        .patch(`/v1/platform/cities/${b.id}`)
        .send({ name: a.name.toLowerCase() })
        .expect(409);
      expect(clash.body.code).toBe('CITY_EXISTS');

      expect(
        (
          await asAdmin
            .patch(`/v1/platform/cities/${a.id}`)
            .send({})
            .expect(422)
        ).body.code,
      ).toBe('VALIDATION_FAILED');
      await asAdmin
        .patch('/v1/platform/cities/0194d0a0-0000-7000-8000-0000000000ff')
        .send({ isActive: true })
        .expect(404);
      await asAdmin.get('/v1/platform/cities/not-a-uuid').expect(422);
    });

    it('lists by name with a cursor, filters, and shows inactive cities to the platform only', async () => {
      const group = `Zed${uid()}`;
      const make = async (name: string) =>
        (
          await asAdmin
            .post('/v1/platform/cities')
            .send({ name: `${group} ${name}`, state: group })
            .expect(201)
        ).body.data as { id: string; name: string };
      const c1 = await make('A');
      const c2 = await make('B');
      const c3 = await make('C');
      await asAdmin
        .patch(`/v1/platform/cities/${c2.id}`)
        .send({ isActive: false })
        .expect(200);

      const first = await asAdmin
        .get(`/v1/platform/cities?q=${group}&limit=2`)
        .expect(200);
      expect(first.body.data.items.map((c: { id: string }) => c.id)).toEqual([
        c1.id,
        c2.id,
      ]);
      expect(first.body.data.page.hasMore).toBe(true);
      const second = await asAdmin
        .get(
          `/v1/platform/cities?q=${group}&limit=2&cursor=${first.body.data.page.nextCursor}`,
        )
        .expect(200);
      expect(second.body.data.items.map((c: { id: string }) => c.id)).toEqual([
        c3.id,
      ]);
      expect(second.body.data.page).toEqual({
        nextCursor: null,
        hasMore: false,
      });

      const inactive = await asAdmin
        .get(`/v1/platform/cities?q=${group}&isActive=false`)
        .expect(200);
      expect(inactive.body.data.items.map((c: { id: string }) => c.id)).toEqual(
        [c2.id],
      );
      await asAdmin.get('/v1/platform/cities?isActive=maybe').expect(422);

      // Staff see only active cities.
      const staff = await asStaff(`/v1/admin/cities?q=${group}`).expect(200);
      expect(staff.body.data.items.map((c: { id: string }) => c.id)).toEqual([
        c1.id,
        c3.id,
      ]);
      await asAdmin.get('/v1/platform/cities?cursor=%%%').expect(422);
    });
  });

  describe('movies', () => {
    it('creates a movie: genres are tidied, the date stays the same day, audit is written', async () => {
      const res = await asAdmin
        .post('/v1/platform/movies')
        .send(movieBody())
        .expect(201);
      expect(res.body.data).toMatchObject({
        genres: ['Action', 'Drama'],
        releaseDate: '2026-12-25',
        durationMinutes: 142,
        certification: 'UA',
        deletedAt: null,
      });
      expect(await auditRows(res.body.data.id, 'movie.created')).toHaveLength(
        1,
      );
    });

    it('validates the body', async () => {
      const res = await asAdmin
        .post('/v1/platform/movies')
        .send(
          movieBody({
            title: '',
            durationMinutes: 0,
            certification: 'XX',
            releaseDate: '25-12-2026',
            genres: 'action',
            extra: 1,
          }),
        )
        .expect(422);
      expect(
        (res.body.errors as { field: string }[]).map((e) => e.field),
      ).toEqual(
        expect.arrayContaining([
          'title',
          'durationMinutes',
          'certification',
          'releaseDate',
          'genres',
          'extra',
        ]),
      );
    });

    it('updates only what changed and logs before and after', async () => {
      const movie = (
        await asAdmin.post('/v1/platform/movies').send(movieBody()).expect(201)
      ).body.data;
      const url = `/v1/platform/movies/${movie.id}`;

      const res = await asAdmin
        .patch(url)
        .send({
          title: 'New Title',
          language: movie.language,
          genres: ['comedy'],
        })
        .expect(200);
      expect(res.body.data).toMatchObject({
        title: 'New Title',
        genres: ['Comedy'],
      });
      const [entry] = await auditRows(movie.id, 'movie.updated');
      expect(entry!.before).toEqual({
        title: movie.title,
        genres: ['Action', 'Drama'],
      });
      expect(entry!.after).toEqual({ title: 'New Title', genres: ['Comedy'] });

      await asAdmin.patch(url).send({ title: 'New Title' }).expect(200);
      expect(await auditRows(movie.id, 'movie.updated')).toHaveLength(1);
      await asAdmin.patch(url).send({}).expect(422);
    });

    it('lists newest first with search and filters, and the staff list hides removed movies', async () => {
      const tag = uid();
      const make = async (extra: Record<string, unknown>) =>
        (
          await asAdmin
            .post('/v1/platform/movies')
            .send(movieBody({ title: `Saga ${tag} ${uid()}`, ...extra }))
            .expect(201)
        ).body.data as { id: string };
      const hindi = await make({ language: 'Hindi', genres: ['Drama'] });
      const tamil = await make({ language: 'Tamil', genres: ['Thriller'] });
      const gone = await make({ language: 'Hindi', genres: ['Drama'] });
      await asAdmin.delete(`/v1/platform/movies/${gone.id}`).expect(204);

      const ids = (res: { body: { data: { items: { id: string }[] } } }) =>
        res.body.data.items.map((m) => m.id);

      expect(
        ids(await asAdmin.get(`/v1/platform/movies?q=saga ${tag}`).expect(200)),
      ).toEqual([tamil.id, hindi.id]);
      expect(
        ids(
          await asAdmin
            .get(`/v1/platform/movies?q=${tag}&includeDeleted=true`)
            .expect(200),
        ),
      ).toEqual([gone.id, tamil.id, hindi.id]);
      expect(
        ids(
          await asAdmin
            .get(`/v1/platform/movies?q=${tag}&language=tamil`)
            .expect(200),
        ),
      ).toEqual([tamil.id]);
      expect(
        ids(
          await asAdmin
            .get(`/v1/platform/movies?q=${tag}&genre=drama`)
            .expect(200),
        ),
      ).toEqual([hindi.id]);

      const page = await asAdmin
        .get(`/v1/platform/movies?q=${tag}&limit=1`)
        .expect(200);
      expect(page.body.data.page.hasMore).toBe(true);
      const next = await asAdmin
        .get(
          `/v1/platform/movies?q=${tag}&limit=1&cursor=${page.body.data.page.nextCursor}`,
        )
        .expect(200);
      expect(ids(next)).toEqual([hindi.id]);

      expect(
        ids(await asStaff(`/v1/admin/movies?q=${tag}`).expect(200)),
      ).toEqual([tamil.id, hindi.id]);
      await asStaff(`/v1/admin/movies/${hindi.id}`).expect(200);
      await asStaff(`/v1/admin/movies/${gone.id}`).expect(404);
    });

    it('removes a movie once; a removed movie cannot be edited or removed again', async () => {
      const movie = (
        await asAdmin.post('/v1/platform/movies').send(movieBody()).expect(201)
      ).body.data;
      const url = `/v1/platform/movies/${movie.id}`;
      await asAdmin.delete(url).expect(204);

      const stored = await prisma.movie.findUniqueOrThrow({
        where: { id: movie.id },
      });
      expect(stored.deletedAt).not.toBeNull();
      expect(
        (await asAdmin.get(url).expect(200)).body.data.deletedAt,
      ).not.toBeNull();
      expect((await asAdmin.delete(url).expect(409)).body.code).toBe(
        'INVALID_STATE_TRANSITION',
      );
      expect(
        (await asAdmin.patch(url).send({ title: 'x' }).expect(409)).body.code,
      ).toBe('INVALID_STATE_TRANSITION');
      expect(await auditRows(movie.id, 'movie.deleted')).toHaveLength(1);
      await asAdmin
        .delete('/v1/platform/movies/0194d0a0-0000-7000-8000-0000000000ff')
        .expect(404);
    });
  });

  it('keeps the platform routes for the super admin and the admin routes for staff', async () => {
    const platformRoutes = ['/v1/platform/cities', '/v1/platform/movies'];
    for (const url of platformRoutes) {
      await http.get(url).expect(401);
      await http.get(url).set(bearer(staffToken)).expect(403);
      await http.get(url).set(bearer(clientToken)).expect(403);
      await http.post(url).set(bearer(staffToken)).send({}).expect(403);
    }
    for (const url of ['/v1/admin/cities', '/v1/admin/movies']) {
      await http.get(url).expect(401);
      await http.get(url).set(bearer(clientToken)).expect(403);
      await asStaff(url).expect(200);
    }
    // Staff cannot write the catalog through the admin surface.
    await http
      .post('/v1/admin/movies')
      .set(bearer(staffToken))
      .send({})
      .expect(404);
  });
});
