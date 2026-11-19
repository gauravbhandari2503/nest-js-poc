import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { runSeed } from '../../prisma/seed/run.js';
import { Permission, SystemRole } from '../../src/common/auth/permissions.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import {
  createAccount,
  createApp,
  createTenant,
  PASSWORD,
} from '../auth/helpers.js';
import {
  createBooking,
  createMovie,
  createTestPrisma,
  minutes,
  uid,
} from '../db/helpers.js';

const HOUR = 60;
// Movie is 120 min; a show with a 15 min interval and the default 15 min buffer
// occupies its screen for 150 min.
const SLOT = 150;

describe('shows (HTTP)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let admin: { id: string };
  let company: { id: string };
  let owner: ReturnType<typeof as>;
  let maintenance: ReturnType<typeof as>;
  let client: ReturnType<typeof as>;
  let scoped: ReturnType<typeof as>;
  let theaterA: { id: string };
  let theaterB: { id: string };
  let screenA: { id: string };
  let screenB: { id: string };
  let emptyScreen: { id: string };
  let gold: string;
  let silver: string;
  let movie: { id: string; durationMinutes: number };

  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const tokenFor = async (email: string): Promise<string> =>
    (await http.post('/v1/auth/login').send({ email, password: PASSWORD })).body
      .data.accessToken;
  const as = (token: string) => ({
    get: (url: string) => http.get(url).set(bearer(token)),
    post: (url: string) => http.post(url).set(bearer(token)),
    put: (url: string) => http.put(url).set(bearer(token)),
    patch: (url: string) => http.patch(url).set(bearer(token)),
    delete: (url: string) => http.delete(url).set(bearer(token)),
  });
  const auditRows = (entityId: string, action: string) =>
    prisma.auditLog.findMany({ where: { entityId, action } });

  // Every test gets its own stretch of far-future days so shows never collide
  // with each other on a shared screen.
  let dayCounter = 0;
  const day = () => {
    dayCounter += 1;
    return new Date(Date.UTC(2090, 0, 1) + dayCounter * 86_400_000);
  };

  const prices = (g = 25000, s = 15000) => [
    { seatCategoryId: gold, price: g },
    { seatCategoryId: silver, price: s },
  ];
  const body = (startsAt: Date, overrides: Record<string, unknown> = {}) => ({
    screenId: screenA.id,
    movieId: movie.id,
    startsAt: startsAt.toISOString(),
    intervalOffsetMinutes: 60,
    intervalDurationMinutes: 15,
    prices: prices(),
    ...overrides,
  });
  const newShow = async (
    startsAt = day(),
    overrides: Record<string, unknown> = {},
  ) =>
    (
      await owner
        .post('/v1/admin/shows')
        .send(body(startsAt, overrides))
        .expect(201)
    ).body.data as {
      id: string;
      startsAt: string;
      endsAt: string;
      prices: { seatCategoryId: string; price: number }[];
    };

  const theater = async () => {
    const city = await prisma.city.create({
      data: { name: `City ${uid()}`, state: 'Test State' },
    });
    return prisma.theater.create({
      data: {
        companyId: company.id,
        cityId: city.id,
        name: `Theater ${uid()}`,
        address: 'Street 1',
        pincode: '400001',
      },
    });
  };
  const screenWithSeats = async (theaterId: string, withSeats = true) => {
    const screen = await prisma.screen.create({
      data: { companyId: company.id, theaterId, name: `S ${uid()}` },
    });
    if (withSeats) {
      await owner
        .put(`/v1/admin/screens/${screen.id}/seats`)
        .send({
          rows: [
            {
              label: 'A',
              categoryId: gold,
              seats: [
                { number: 1, col: 1 },
                { number: 2, col: 2 },
              ],
            },
            {
              label: 'B',
              categoryId: silver,
              seats: [
                { number: 1, col: 1 },
                { number: 2, col: 2 },
              ],
            },
          ],
        })
        .expect(200);
    }
    return screen;
  };
  const category = async (name: string, sortOrder: number) =>
    (
      await owner
        .post('/v1/admin/seat-categories')
        .send({ name, sortOrder })
        .expect(201)
    ).body.data as { id: string };

  const staffWith = async (permissions: string[], theaterIds: string[]) => {
    const user = await createAccount(prisma, 'STAFF', {
      companyId: company.id,
      roleName: SystemRole.MaintenanceStaff,
    });
    const role = await prisma.role.create({
      data: { name: `Role ${uid()}`, companyId: company.id },
    });
    for (const code of permissions) {
      const permission = await prisma.permission.findUniqueOrThrow({
        where: { code },
      });
      await prisma.rolePermission.create({
        data: { roleId: role.id, permissionId: permission.id },
      });
    }
    const staff = await prisma.companyStaff.update({
      where: { userId: user.id },
      data: { roleId: role.id },
    });
    for (const theaterId of theaterIds) {
      await prisma.staffTheater.create({
        data: { staffId: staff.id, theaterId },
      });
    }
    return as(await tokenFor(user.email));
  };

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
    company = await createTenant(prisma, admin.id);
    owner = as(
      await tokenFor(
        (
          await createAccount(prisma, 'STAFF', {
            companyId: company.id,
            isOwner: true,
          })
        ).email,
      ),
    );
    const maintenanceUser = await createAccount(prisma, 'STAFF', {
      companyId: company.id,
      roleName: SystemRole.MaintenanceStaff,
    });
    maintenance = as(await tokenFor(maintenanceUser.email));
    client = as(await tokenFor((await createAccount(prisma, 'CLIENT')).email));
    gold = (await category(`Gold ${uid()}`, 20)).id;
    silver = (await category(`Silver ${uid()}`, 10)).id;
    theaterA = await theater();
    theaterB = await theater();
    // Staff only see the theaters assigned to them (none assigned means none visible).
    await prisma.staffTheater.create({
      data: {
        staffId: (
          await prisma.companyStaff.findFirstOrThrow({
            where: { userId: maintenanceUser.id },
          })
        ).id,
        theaterId: theaterA.id,
      },
    });
    screenA = await screenWithSeats(theaterA.id);
    screenB = await screenWithSeats(theaterB.id);
    emptyScreen = await screenWithSeats(theaterA.id, false);
    scoped = await staffWith(
      [Permission.ShowRead, Permission.ShowManage],
      [theaterA.id],
    );
    movie = await createMovie(prisma);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('create', () => {
    it('schedules a show: end time includes film, interval and cleaning buffer; audited', async () => {
      const start = day();
      const res = await owner
        .post('/v1/admin/shows')
        .send(body(start))
        .expect(201);
      const show = res.body.data;
      expect(new Date(show.endsAt).getTime()).toBe(
        start.getTime() + SLOT * 60_000,
      );
      expect(show).toMatchObject({
        status: 'SCHEDULED',
        theater: { id: theaterA.id },
        screen: { id: screenA.id },
        movie: { id: movie.id, durationMinutes: 120 },
        intervalOffsetMinutes: 60,
        intervalDurationMinutes: 15,
      });
      // Prices come back in seat category order (Silver sorts before Gold).
      expect(
        show.prices.map((p: { seatCategoryId: string }) => p.seatCategoryId),
      ).toEqual([silver, gold]);

      const [entry] = await auditRows(show.id, 'show.created');
      expect(entry).toMatchObject({ companyId: company.id, module: 'shows' });
    });

    it('collects every problem into one 422', async () => {
      const res = await owner
        .post('/v1/admin/shows')
        .send(
          body(new Date(Date.now() - 60_000), {
            intervalOffsetMinutes: 120,
            prices: [{ seatCategoryId: gold, price: 100 }],
          }),
        )
        .expect(422);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      const fields = (res.body.errors as { field: string }[]).map(
        (e) => e.field,
      );
      expect(fields).toEqual(
        expect.arrayContaining(['startsAt', 'intervalOffsetMinutes', 'prices']),
      );
    });

    it('needs a price for every category, and rejects extra, repeated and negative ones', async () => {
      const other = await category(`Other ${uid()}`, 5);
      const bad = (prices: unknown) =>
        owner.post('/v1/admin/shows').send(body(day(), { prices })).expect(422);
      await bad([{ seatCategoryId: gold, price: 1 }]);
      await bad([...prices(), { seatCategoryId: other.id, price: 1 }]);
      await bad([...prices(), { seatCategoryId: gold, price: 2 }]);
      await bad([
        { seatCategoryId: gold, price: -1 },
        { seatCategoryId: silver, price: 1 },
      ]);
      await bad([]);
    });

    it('refuses a screen without seats', async () => {
      const res = await owner
        .post('/v1/admin/shows')
        .send(body(day(), { screenId: emptyScreen.id }))
        .expect(422);
      expect(
        (res.body.errors as { field: string }[]).map((e) => e.field),
      ).toContain('screenId');
    });

    it('404s for an unknown screen, a removed movie, and malformed ids', async () => {
      await owner
        .post('/v1/admin/shows')
        .send(body(day(), { screenId: '0194d0a0-0000-7000-8000-0000000000ff' }))
        .expect(404);
      const gone = await createMovie(prisma);
      await prisma.movie.update({
        where: { id: gone.id },
        data: { deletedAt: new Date() },
      });
      await owner
        .post('/v1/admin/shows')
        .send(body(day(), { movieId: gone.id }))
        .expect(404);
      await owner
        .post('/v1/admin/shows')
        .send(body(day(), { screenId: 'nope' }))
        .expect(422);
    });
  });

  describe('overlap rule', () => {
    it('rejects an overlapping show on the same screen with SHOW_OVERLAP', async () => {
      const start = day();
      await newShow(start);
      const res = await owner
        .post('/v1/admin/shows')
        .send(body(minutes(start, 60)))
        .expect(409);
      expect(res.body.code).toBe('SHOW_OVERLAP');
    });

    it('allows back-to-back shows (the buffer is already inside the first one)', async () => {
      const start = day();
      const first = await newShow(start);
      await newShow(new Date(first.endsAt));
    });

    it('allows the same time on a different screen', async () => {
      const start = day();
      await newShow(start);
      await newShow(start, { screenId: screenB.id });
    });

    it('a cancelled show frees its slot', async () => {
      const start = day();
      const first = await newShow(start);
      await owner.post(`/v1/admin/shows/${first.id}/cancellation`).expect(200);
      await newShow(start);
    });

    it('two owners racing for one slot: exactly one wins', async () => {
      const start = day();
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          owner.post('/v1/admin/shows').send(body(start)),
        ),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(5);
      for (const r of results.filter((x) => x.status === 409)) {
        expect(r.body.code).toBe('SHOW_OVERLAP');
      }
    });
  });

  describe('reads', () => {
    it('lists newest start first with filters and keyset paging; gets by id', async () => {
      const m = await createMovie(prisma);
      const a = await newShow(day(), { movieId: m.id });
      const b = await newShow(day(), { movieId: m.id });
      const c = await newShow(day(), { movieId: m.id, screenId: screenB.id });

      const all = await owner
        .get(`/v1/admin/shows?movieId=${m.id}&limit=100`)
        .expect(200);
      expect(all.body.data.items.map((s: { id: string }) => s.id)).toEqual([
        c.id,
        b.id,
        a.id,
      ]);

      const byTheater = await owner
        .get(`/v1/admin/shows?movieId=${m.id}&theaterId=${theaterB.id}`)
        .expect(200);
      expect(
        byTheater.body.data.items.map((s: { id: string }) => s.id),
      ).toEqual([c.id]);
      const byScreen = await owner
        .get(`/v1/admin/shows?movieId=${m.id}&screenId=${screenA.id}`)
        .expect(200);
      expect(byScreen.body.data.items).toHaveLength(2);
      const window = await owner
        .get(
          `/v1/admin/shows?movieId=${m.id}&from=${a.startsAt}&to=${b.startsAt}`,
        )
        .expect(200);
      expect(window.body.data.items.map((s: { id: string }) => s.id)).toEqual([
        a.id,
      ]);
      const cancelled = await owner
        .get(`/v1/admin/shows?movieId=${m.id}&status=cancelled`)
        .expect(200);
      expect(cancelled.body.data.items).toEqual([]);

      const first = await owner
        .get(`/v1/admin/shows?movieId=${m.id}&limit=2`)
        .expect(200);
      expect(first.body.data.page.hasMore).toBe(true);
      const second = await owner
        .get(
          `/v1/admin/shows?movieId=${m.id}&limit=2&cursor=${first.body.data.page.nextCursor}`,
        )
        .expect(200);
      expect(second.body.data.items.map((s: { id: string }) => s.id)).toEqual([
        a.id,
      ]);

      const one = await owner.get(`/v1/admin/shows/${a.id}`).expect(200);
      expect(one.body.data.id).toBe(a.id);
      await owner
        .get('/v1/admin/shows/0194d0a0-0000-7000-8000-0000000000ff')
        .expect(404);
    });

    it('limits scoped staff to their theaters; the rest is 404', async () => {
      const inA = await newShow(day());
      const inB = await newShow(day(), { screenId: screenB.id });
      const list = await scoped.get('/v1/admin/shows?limit=100').expect(200);
      const ids = list.body.data.items.map((s: { id: string }) => s.id);
      expect(ids).toContain(inA.id);
      expect(ids).not.toContain(inB.id);
      await scoped.get(`/v1/admin/shows/${inA.id}`).expect(200);
      await scoped.get(`/v1/admin/shows/${inB.id}`).expect(404);
      await scoped.get('/v1/admin/shows?theaterId=' + theaterB.id).expect(200);
      await scoped
        .post('/v1/admin/shows')
        .send(body(day(), { screenId: screenB.id }))
        .expect(404);
    });
  });

  describe('update', () => {
    it('moves a show and recomputes its end; audits before and after', async () => {
      const show = await newShow(day());
      const moved = new Date(new Date(show.startsAt).getTime() + 5 * 3_600_000);
      const res = await owner
        .patch(`/v1/admin/shows/${show.id}`)
        .send({ startsAt: moved.toISOString(), intervalDurationMinutes: 30 })
        .expect(200);
      expect(res.body.data.startsAt).toBe(moved.toISOString());
      expect(new Date(res.body.data.endsAt).getTime()).toBe(
        moved.getTime() + (120 + 30 + 15) * 60_000,
      );
      const [entry] = await auditRows(show.id, 'show.updated');
      expect(entry?.before).toMatchObject({ intervalDurationMinutes: 15 });
      expect(entry?.after).toMatchObject({ intervalDurationMinutes: 30 });
    });

    it('does nothing and logs nothing when no value differs', async () => {
      const show = await newShow(day());
      await owner
        .patch(`/v1/admin/shows/${show.id}`)
        .send({ startsAt: show.startsAt, intervalOffsetMinutes: 60 })
        .expect(200);
      expect(await auditRows(show.id, 'show.updated')).toHaveLength(0);
    });

    it('needs at least one field and a valid result', async () => {
      const show = await newShow(day());
      await owner.patch(`/v1/admin/shows/${show.id}`).send({}).expect(422);
      await owner
        .patch(`/v1/admin/shows/${show.id}`)
        .send({ intervalOffsetMinutes: 500 })
        .expect(422);
      await owner
        .patch(`/v1/admin/shows/${show.id}`)
        .send({ startsAt: new Date(Date.now() - 1000).toISOString() })
        .expect(422);
    });

    it('cannot move onto another show', async () => {
      const start = day();
      const first = await newShow(start);
      const second = await newShow(new Date(first.endsAt));
      const res = await owner
        .patch(`/v1/admin/shows/${second.id}`)
        .send({ startsAt: minutes(start, 30).toISOString() })
        .expect(409);
      expect(res.body.code).toBe('SHOW_OVERLAP');
    });

    it('is refused once a booking exists, but prices may still change', async () => {
      const show = await newShow(day());
      const customer = await createAccount(prisma, 'CLIENT');
      await createBooking(prisma, company.id, show.id, customer.id);
      const res = await owner
        .patch(`/v1/admin/shows/${show.id}`)
        .send({ intervalDurationMinutes: 20 })
        .expect(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
      await owner
        .put(`/v1/admin/shows/${show.id}/prices`)
        .send({ prices: prices(30000, 20000) })
        .expect(200);
    });

    it('is refused for a cancelled show', async () => {
      const show = await newShow(day());
      await owner.post(`/v1/admin/shows/${show.id}/cancellation`).expect(200);
      await owner
        .patch(`/v1/admin/shows/${show.id}`)
        .send({ intervalDurationMinutes: 20 })
        .expect(409);
    });
  });

  describe('prices', () => {
    it('replaces the price list and audits the change', async () => {
      const show = await newShow(day());
      const res = await owner
        .put(`/v1/admin/shows/${show.id}/prices`)
        .send({ prices: prices(40000, 22000) })
        .expect(200);
      const byCategory = Object.fromEntries(
        res.body.data.prices.map(
          (p: { seatCategoryId: string; price: number }) => [
            p.seatCategoryId,
            p.price,
          ],
        ),
      );
      expect(byCategory).toEqual({ [gold]: 40000, [silver]: 22000 });
      const [entry] = await auditRows(show.id, 'show.prices_replaced');
      expect(entry).toBeDefined();
    });

    it('is a no-op for an identical list, and validates like create', async () => {
      const show = await newShow(day());
      await owner
        .put(`/v1/admin/shows/${show.id}/prices`)
        .send({ prices: prices() })
        .expect(200);
      expect(await auditRows(show.id, 'show.prices_replaced')).toHaveLength(0);
      await owner
        .put(`/v1/admin/shows/${show.id}/prices`)
        .send({ prices: [{ seatCategoryId: gold, price: 1 }] })
        .expect(422);
    });
  });

  describe('cancel', () => {
    it('cancels once; a second cancel is a state error; audited with the reason', async () => {
      const show = await newShow(day());
      const res = await owner
        .post(`/v1/admin/shows/${show.id}/cancellation`)
        .send({ reason: '  Projector broke ' })
        .expect(200);
      expect(res.body.data.status).toBe('CANCELLED');
      const [entry] = await auditRows(show.id, 'show.cancelled');
      expect(entry?.after).toMatchObject({
        status: 'CANCELLED',
        reason: 'Projector broke',
      });
      const again = await owner
        .post(`/v1/admin/shows/${show.id}/cancellation`)
        .expect(409);
      expect(again.body.code).toBe('INVALID_STATE_TRANSITION');
    });

    it('refuses a show that has already ended', async () => {
      const show = await newShow(day());
      await prisma.show.update({
        where: { id: show.id },
        data: {
          startsAt: new Date(Date.now() - 4 * HOUR * 60_000),
          endsAt: new Date(Date.now() - 60_000),
        },
      });
      await owner.post(`/v1/admin/shows/${show.id}/cancellation`).expect(409);
    });
  });

  describe('settings', () => {
    it('tells the form the constants the server uses for the end time', async () => {
      const res = await owner.get('/v1/admin/shows/settings').expect(200);
      expect(res.body.data).toEqual({
        cleaningBufferMinutes: 15,
        maxIntervalMinutes: 60,
      });
      // The numbers really are what endsAt is made of.
      const start = day();
      const show = await newShow(start);
      expect(new Date(show.endsAt).getTime() - start.getTime()).toBe(
        (120 + 15 + res.body.data.cleaningBufferMinutes) * 60_000,
      );
    });

    it('is readable by anyone who can read shows, and by nobody else', async () => {
      await maintenance.get('/v1/admin/shows/settings').expect(200);
      await client.get('/v1/admin/shows/settings').expect(403);
      await http.get('/v1/admin/shows/settings').expect(401);
    });
  });

  describe('release date', () => {
    // 2090-06-01 starts at 00:00 India time, which is 18:30 UTC on 31 May.
    const releaseDay = new Date('2090-06-01T00:00:00.000Z');
    const opens = new Date('2090-05-31T18:30:00.000Z');
    let ownScreen: { id: string };
    let released: { id: string };

    beforeAll(async () => {
      ownScreen = await screenWithSeats((await theater()).id);
      released = await createMovie(prisma);
      await prisma.movie.update({
        where: { id: released.id },
        data: { releaseDate: releaseDay },
      });
    });

    const create = (startsAt: Date) =>
      owner
        .post('/v1/admin/shows')
        .send(body(startsAt, { screenId: ownScreen.id, movieId: released.id }));

    it('refuses a show that starts before the release day begins in India', async () => {
      const res = await create(minutes(opens, -1)).expect(422);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      const [problem] = res.body.errors as { field: string; message: string }[];
      expect(problem).toMatchObject({ field: 'startsAt' });
      expect(problem?.message).toContain('2090-06-01');
    });

    it('allows a show from the first minute of the release day, and any later day', async () => {
      await create(opens).expect(201);
      await create(new Date('2090-06-05T10:00:00.000Z')).expect(201);
    });

    it('applies when moving a show too, but not to the other fields', async () => {
      const show = (
        await create(new Date('2090-07-01T10:00:00.000Z')).expect(201)
      ).body.data as { id: string };
      const res = await owner
        .patch(`/v1/admin/shows/${show.id}`)
        .send({ startsAt: minutes(opens, -60).toISOString() })
        .expect(422);
      expect(
        (res.body.errors as { field: string }[]).map((e) => e.field),
      ).toContain('startsAt');
      await owner
        .patch(`/v1/admin/shows/${show.id}`)
        .send({ intervalDurationMinutes: 20 })
        .expect(200);
      await owner
        .patch(`/v1/admin/shows/${show.id}`)
        .send({ startsAt: new Date('2090-07-02T10:00:00.000Z').toISOString() })
        .expect(200);
    });
  });

  describe('removals and layout changes that would break upcoming shows', () => {
    let adminToken: string;
    const asAdmin = () => as(adminToken);

    beforeAll(async () => {
      adminToken = await tokenFor(
        (await prisma.user.findUniqueOrThrow({ where: { id: admin.id } }))
          .email,
      );
    });

    it('refuses to remove a screen with an upcoming show, and allows it once the show is cancelled', async () => {
      const own = await screenWithSeats((await theater()).id);
      const show = await newShow(day(), { screenId: own.id });
      const res = await owner.delete(`/v1/admin/screens/${own.id}`).expect(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
      await owner.post(`/v1/admin/shows/${show.id}/cancellation`).expect(200);
      await owner.delete(`/v1/admin/screens/${own.id}`).expect(204);
    });

    it('a show that has already ended does not block removing its screen', async () => {
      const own = await screenWithSeats((await theater()).id);
      const show = await newShow(day(), { screenId: own.id });
      await prisma.show.update({
        where: { id: show.id },
        data: {
          startsAt: new Date(Date.now() - 4 * HOUR * 60_000),
          endsAt: new Date(Date.now() - 60_000),
        },
      });
      await owner.delete(`/v1/admin/screens/${own.id}`).expect(204);
    });

    it('refuses to remove a theater while any of its screens has an upcoming show', async () => {
      const t = await theater();
      const own = await screenWithSeats(t.id);
      const show = await newShow(day(), { screenId: own.id });
      const res = await owner.delete(`/v1/admin/theaters/${t.id}`).expect(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
      await owner.post(`/v1/admin/shows/${show.id}/cancellation`).expect(200);
      await owner.delete(`/v1/admin/theaters/${t.id}`).expect(204);
    });

    it('refuses to remove a movie with an upcoming show, in any company', async () => {
      const m = await createMovie(prisma);
      const show = await newShow(day(), { movieId: m.id });
      const res = await asAdmin()
        .delete(`/v1/platform/movies/${m.id}`)
        .expect(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
      await owner.post(`/v1/admin/shows/${show.id}/cancellation`).expect(200);
      await asAdmin().delete(`/v1/platform/movies/${m.id}`).expect(204);
    });

    it('refuses a layout that adds a seat category an upcoming show has no price for', async () => {
      const own = await screenWithSeats((await theater()).id);
      const show = await newShow(day(), { screenId: own.id });
      const extra = await category(`Extra ${uid()}`, 99);
      const layout = (categoryId: string) => ({
        rows: [
          {
            label: 'A',
            categoryId: gold,
            seats: [
              { number: 1, col: 1 },
              { number: 2, col: 2 },
            ],
          },
          { label: 'B', categoryId, seats: [{ number: 1, col: 1 }] },
        ],
      });

      const res = await owner
        .put(`/v1/admin/screens/${own.id}/seats`)
        .send(layout(extra.id))
        .expect(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
      expect(res.body.errors).toEqual({ showIds: [show.id] });

      // Same categories as the show is priced for: fine, even with an upcoming show.
      await owner
        .put(`/v1/admin/screens/${own.id}/seats`)
        .send(layout(silver))
        .expect(200);

      // Once the show is cancelled the new category is allowed.
      await owner.post(`/v1/admin/shows/${show.id}/cancellation`).expect(200);
      await owner
        .put(`/v1/admin/screens/${own.id}/seats`)
        .send(layout(extra.id))
        .expect(200);
    });
  });

  describe('access', () => {
    it('maintenance staff can read shows but not change or cancel them', async () => {
      const show = await newShow(day());
      await maintenance.get('/v1/admin/shows').expect(200);
      await maintenance.get(`/v1/admin/shows/${show.id}`).expect(200);
      await maintenance.post('/v1/admin/shows').send(body(day())).expect(403);
      await maintenance
        .patch(`/v1/admin/shows/${show.id}`)
        .send({ intervalDurationMinutes: 20 })
        .expect(403);
      await maintenance
        .put(`/v1/admin/shows/${show.id}/prices`)
        .send({ prices: prices() })
        .expect(403);
      await maintenance
        .post(`/v1/admin/shows/${show.id}/cancellation`)
        .expect(403);
    });

    it('scoped staff with show.manage but no show.cancel cannot cancel', async () => {
      const show = await newShow(day());
      await scoped.post(`/v1/admin/shows/${show.id}/cancellation`).expect(403);
    });

    it('needs a login', async () => {
      await http.get('/v1/admin/shows').expect(401);
    });

    it("another company's owner gets 404 on every by-id route", async () => {
      const show = await newShow(day());
      const other = await createTenant(prisma, admin.id);
      const stranger = as(
        await tokenFor(
          (
            await createAccount(prisma, 'STAFF', {
              companyId: other.id,
              isOwner: true,
            })
          ).email,
        ),
      );
      await stranger.get(`/v1/admin/shows/${show.id}`).expect(404);
      await stranger
        .patch(`/v1/admin/shows/${show.id}`)
        .send({ intervalDurationMinutes: 20 })
        .expect(404);
      await stranger
        .put(`/v1/admin/shows/${show.id}/prices`)
        .send({ prices: prices() })
        .expect(404);
      await stranger
        .post(`/v1/admin/shows/${show.id}/cancellation`)
        .expect(404);
      const list = await stranger.get('/v1/admin/shows').expect(200);
      expect(list.body.data.items).toEqual([]);
      await stranger.post('/v1/admin/shows').send(body(day())).expect(404);
    });
  });
});
