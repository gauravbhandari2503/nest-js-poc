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
  claimSeats,
  createBooking,
  createMovie,
  createShow,
  createTestPrisma,
  minutes,
  uid,
} from '../db/helpers.js';

describe('screens, seat categories and seat layout (HTTP)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let admin: { id: string; email: string };
  let company: { id: string };
  let theaterA: { id: string };
  let theaterB: { id: string };
  let owner: ReturnType<typeof as>;
  let gold: string;
  let silver: string;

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
  const auditRows = (entityId: string, action?: string) =>
    prisma.auditLog.findMany({
      where: { entityId, ...(action ? { action } : {}) },
    });
  const ids = (res: { body: { data: { items: { id: string }[] } } }) =>
    res.body.data.items.map((t) => t.id);

  const theater = (companyId = company.id) =>
    prisma.city
      .create({ data: { name: `City ${uid()}`, state: 'Test State' } })
      .then((city) =>
        prisma.theater.create({
          data: {
            companyId,
            cityId: city.id,
            name: `Theater ${uid()}`,
            address: 'Street 1',
            pincode: '400001',
          },
        }),
      );
  const newScreen = async (theaterId = theaterA.id, name = `S ${uid()}`) =>
    (
      await owner
        .post(`/v1/admin/theaters/${theaterId}/screens`)
        .send({ name })
        .expect(201)
    ).body.data as { id: string; name: string };
  const category = async (name: string, sortOrder?: number) =>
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
    theaterA = await theater();
    theaterB = await theater();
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
    gold = (await category(`Gold ${uid()}`, 20)).id;
    silver = (await category(`Silver ${uid()}`, 10)).id;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('screens', () => {
    it('creates a screen with an audit entry, refuses a duplicate name, and validates', async () => {
      const name = `Audi ${uid()}`;
      const res = await owner
        .post(`/v1/admin/theaters/${theaterA.id}/screens`)
        .send({ name: `  ${name} ` })
        .expect(201);
      expect(res.body.data).toMatchObject({
        theaterId: theaterA.id,
        name,
        seatCount: 0,
      });
      const [entry] = await auditRows(res.body.data.id, 'screen.created');
      expect(entry).toMatchObject({ companyId: company.id, module: 'venues' });

      const dup = await owner
        .post(`/v1/admin/theaters/${theaterA.id}/screens`)
        .send({ name: name.toUpperCase() })
        .expect(409);
      expect(dup.body.code).toBe('SCREEN_EXISTS');
      await owner
        .post(`/v1/admin/theaters/${theaterB.id}/screens`)
        .send({ name })
        .expect(201);

      const bad = await owner
        .post(`/v1/admin/theaters/${theaterA.id}/screens`)
        .send({ name: '', extra: 1 })
        .expect(422);
      expect(
        (bad.body.errors as { field: string }[]).map((e) => e.field),
      ).toEqual(expect.arrayContaining(['name', 'extra']));
      await owner
        .post('/v1/admin/theaters/0194d0a0-0000-7000-8000-0000000000ff/screens')
        .send({ name: 'x' })
        .expect(404);
    });

    it('lists by name with a cursor, gets one, renames, and removes', async () => {
      const t = await theater();
      const a = await newScreen(t.id, 'Ant');
      const b = await newScreen(t.id, 'Bee');
      const c = await newScreen(t.id, 'Cat');

      const first = await owner
        .get(`/v1/admin/theaters/${t.id}/screens?limit=2`)
        .expect(200);
      expect(ids(first)).toEqual([a.id, b.id]);
      const second = await owner
        .get(
          `/v1/admin/theaters/${t.id}/screens?limit=2&cursor=${first.body.data.page.nextCursor}`,
        )
        .expect(200);
      expect(ids(second)).toEqual([c.id]);

      await owner.get(`/v1/admin/screens/${a.id}`).expect(200);
      await owner
        .get('/v1/admin/screens/0194d0a0-0000-7000-8000-0000000000ff')
        .expect(404);

      const renamed = await owner
        .patch(`/v1/admin/screens/${a.id}`)
        .send({ name: 'Alpha' })
        .expect(200);
      expect(renamed.body.data.name).toBe('Alpha');
      await owner
        .patch(`/v1/admin/screens/${a.id}`)
        .send({ name: 'Alpha' })
        .expect(200);
      expect(await auditRows(a.id, 'screen.updated')).toHaveLength(1);
      const clash = await owner
        .patch(`/v1/admin/screens/${b.id}`)
        .send({ name: 'alpha' })
        .expect(409);
      expect(clash.body.code).toBe('SCREEN_EXISTS');

      await owner.delete(`/v1/admin/screens/${c.id}`).expect(204);
      await owner.get(`/v1/admin/screens/${c.id}`).expect(404);
      expect(
        ids(await owner.get(`/v1/admin/theaters/${t.id}/screens`).expect(200)),
      ).toEqual([a.id, b.id]);
      expect(
        (await prisma.screen.findUniqueOrThrow({ where: { id: c.id } }))
          .deletedAt,
      ).not.toBeNull();
      await owner.delete(`/v1/admin/screens/${c.id}`).expect(404);
      await newScreen(t.id, 'Cat');
      expect(await auditRows(c.id, 'screen.deleted')).toHaveLength(1);
    });

    it('hides the screens of a removed theater', async () => {
      const t = await theater();
      const screen = await newScreen(t.id);
      await owner.delete(`/v1/admin/theaters/${t.id}`).expect(204);
      await owner.get(`/v1/admin/screens/${screen.id}`).expect(404);
      await owner.get(`/v1/admin/theaters/${t.id}/screens`).expect(404);
    });

    it('limits non-owner staff to their theaters and isolates companies', async () => {
      const inA = await newScreen(theaterA.id);
      const inB = await newScreen(theaterB.id);

      const manager = await staffWith(
        [Permission.ScreenRead, Permission.ScreenManage],
        [theaterA.id],
      );
      await manager.get(`/v1/admin/screens/${inA.id}`).expect(200);
      await manager.get(`/v1/admin/screens/${inB.id}`).expect(404);
      await manager
        .get(`/v1/admin/theaters/${theaterB.id}/screens`)
        .expect(404);
      await manager
        .post(`/v1/admin/theaters/${theaterA.id}/screens`)
        .send({ name: `M ${uid()}` })
        .expect(201);
      await manager
        .post(`/v1/admin/theaters/${theaterB.id}/screens`)
        .send({ name: `M ${uid()}` })
        .expect(404);
      await manager
        .patch(`/v1/admin/screens/${inB.id}`)
        .send({ name: 'x' })
        .expect(404);
      await manager.delete(`/v1/admin/screens/${inB.id}`).expect(404);

      const reader = await staffWith([Permission.ScreenRead], [theaterA.id]);
      await reader.get(`/v1/admin/screens/${inA.id}`).expect(200);
      await reader
        .post(`/v1/admin/theaters/${theaterA.id}/screens`)
        .send({ name: 'x' })
        .expect(403);
      await http.get(`/v1/admin/screens/${inA.id}`).expect(401);

      const other = as(
        await tokenFor(
          (
            await createAccount(prisma, 'STAFF', {
              companyId: (await createTenant(prisma, admin.id)).id,
              isOwner: true,
            })
          ).email,
        ),
      );
      await other.get(`/v1/admin/screens/${inA.id}`).expect(404);
      await other
        .patch(`/v1/admin/screens/${inA.id}`)
        .send({ name: 'x' })
        .expect(404);
      await other.delete(`/v1/admin/screens/${inA.id}`).expect(404);
      await other.get(`/v1/admin/theaters/${theaterA.id}/screens`).expect(404);
      await other.get(`/v1/admin/screens/${inA.id}/seats`).expect(404);
    });
  });

  describe('seat categories', () => {
    it('creates, lists by sort order, updates and deletes', async () => {
      const t = uid();
      const a = await category(`Cat-A ${t}`, 5);
      const b = await category(`Cat-B ${t}`, 1);
      const list = await owner
        .get('/v1/admin/seat-categories?limit=100')
        .expect(200);
      const mine = (list.body.data.items as { id: string }[])
        .map((c) => c.id)
        .filter((id) => [a.id, b.id].includes(id));
      expect(mine).toEqual([b.id, a.id]);

      const first = await owner
        .get('/v1/admin/seat-categories?limit=1')
        .expect(200);
      expect(first.body.data.page.hasMore).toBe(true);
      await owner
        .get(
          `/v1/admin/seat-categories?limit=1&cursor=${first.body.data.page.nextCursor}`,
        )
        .expect(200);

      const dup = await owner
        .post('/v1/admin/seat-categories')
        .send({ name: `cat-a ${t}` })
        .expect(409);
      expect(dup.body.code).toBe('SEAT_CATEGORY_EXISTS');

      const res = await owner
        .patch(`/v1/admin/seat-categories/${a.id}`)
        .send({ sortOrder: 7, name: `Cat-Z ${t}` })
        .expect(200);
      expect(res.body.data).toMatchObject({ name: `Cat-Z ${t}`, sortOrder: 7 });
      await owner
        .patch(`/v1/admin/seat-categories/${a.id}`)
        .send({ sortOrder: 7 })
        .expect(200);
      expect(await auditRows(a.id, 'seat_category.updated')).toHaveLength(1);
      await owner
        .patch(`/v1/admin/seat-categories/${a.id}`)
        .send({})
        .expect(422);
      const clash = await owner
        .patch(`/v1/admin/seat-categories/${b.id}`)
        .send({ name: `cat-z ${t}` })
        .expect(409);
      expect(clash.body.code).toBe('SEAT_CATEGORY_EXISTS');

      await owner.get(`/v1/admin/seat-categories/${a.id}`).expect(200);
      await owner.delete(`/v1/admin/seat-categories/${a.id}`).expect(204);
      await owner.get(`/v1/admin/seat-categories/${a.id}`).expect(404);
      await owner
        .post('/v1/admin/seat-categories')
        .send({ name: '', sortOrder: -1, extra: 1 })
        .expect(422);
    });

    it('keeps a category that seats use, and is owner-only for changes and per company', async () => {
      const used = await category(`Used ${uid()}`);
      const screen = await newScreen();
      await owner
        .put(`/v1/admin/screens/${screen.id}/seats`)
        .send({
          rows: [
            { label: 'A', categoryId: used.id, seats: [{ number: 1, col: 1 }] },
          ],
        })
        .expect(200);
      const inUse = await owner
        .delete(`/v1/admin/seat-categories/${used.id}`)
        .expect(409);
      expect(inUse.body.code).toBe('INVALID_STATE_TRANSITION');

      const manager = await staffWith(
        [Permission.ScreenRead, Permission.ScreenManage],
        [theaterA.id],
      );
      await manager.get('/v1/admin/seat-categories').expect(200);
      await manager
        .post('/v1/admin/seat-categories')
        .send({ name: 'Nope' })
        .expect(403);
      await manager
        .patch(`/v1/admin/seat-categories/${used.id}`)
        .send({ sortOrder: 3 })
        .expect(403);
      await manager.delete(`/v1/admin/seat-categories/${used.id}`).expect(403);

      const other = as(
        await tokenFor(
          (
            await createAccount(prisma, 'STAFF', {
              companyId: (await createTenant(prisma, admin.id)).id,
              isOwner: true,
            })
          ).email,
        ),
      );
      await other.get(`/v1/admin/seat-categories/${used.id}`).expect(404);
      await other
        .patch(`/v1/admin/seat-categories/${used.id}`)
        .send({ sortOrder: 3 })
        .expect(404);
      await other.delete(`/v1/admin/seat-categories/${used.id}`).expect(404);
      expect(
        ids(await other.get('/v1/admin/seat-categories?limit=100').expect(200)),
      ).not.toContain(used.id);
    });
  });

  describe('seat layout', () => {
    const rowsA = () => [
      {
        label: 'a',
        categoryId: gold,
        seats: [
          { number: 1, col: 1 },
          { number: 2, col: 2 },
          { number: 3, col: 5 },
        ],
      },
      {
        label: 'B',
        categoryId: gold,
        seats: [
          { number: 1, col: 1, categoryId: silver },
          { number: 2, col: 2 },
        ],
      },
    ];
    const put = (id: string, rows: unknown) =>
      owner.put(`/v1/admin/screens/${id}/seats`).send({ rows });
    const layoutOf = async (id: string) =>
      (await owner.get(`/v1/admin/screens/${id}/seats`).expect(200)).body
        .data as {
        seatCount: number;
        rows: {
          label: string;
          seats: {
            id: string;
            number: number;
            col: number;
            categoryId: string;
          }[];
        }[];
      };

    it('builds a layout, reads it back grouped by row with aisles as column gaps', async () => {
      const screen = await newScreen();
      const res = await put(screen.id, rowsA()).expect(200);
      expect(res.body.data).toEqual({
        seatCount: 5,
        created: 5,
        updated: 0,
        removed: 0,
        retired: 0,
      });

      const layout = await layoutOf(screen.id);
      expect(layout.seatCount).toBe(5);
      expect(layout.rows.map((r) => r.label)).toEqual(['A', 'B']);
      expect(layout.rows[0]!.seats.map((s) => s.col)).toEqual([1, 2, 5]);
      expect(layout.rows[1]!.seats.map((s) => s.categoryId)).toEqual([
        silver,
        gold,
      ]);
      expect(
        (await owner.get(`/v1/admin/screens/${screen.id}`).expect(200)).body
          .data.seatCount,
      ).toBe(5);
      const [entry] = await auditRows(screen.id, 'screen.layout_replaced');
      expect(entry!.after).toMatchObject({ created: 5 });
    });

    it('keeps seat ids when row and number stay, deletes unbooked seats, and logs nothing for an identical layout', async () => {
      const screen = await newScreen();
      await put(screen.id, rowsA()).expect(200);
      const before = await layoutOf(screen.id);
      const idOf = (l: typeof before, row: string, n: number) =>
        l.rows.find((r) => r.label === row)!.seats.find((s) => s.number === n)!
          .id;

      const again = await put(screen.id, rowsA()).expect(200);
      expect(again.body.data).toMatchObject({
        created: 0,
        updated: 0,
        removed: 0,
      });
      expect(await auditRows(screen.id, 'screen.layout_replaced')).toHaveLength(
        1,
      );

      const changed = await put(screen.id, [
        {
          label: 'A',
          categoryId: silver,
          seats: [
            { number: 1, col: 1 },
            { number: 2, col: 3 },
            { number: 4, col: 4 },
          ],
        },
      ]).expect(200);
      expect(changed.body.data).toEqual({
        seatCount: 3,
        created: 1,
        updated: 2,
        removed: 3,
        retired: 0,
      });
      const after = await layoutOf(screen.id);
      expect(idOf(after, 'A', 1)).toBe(idOf(before, 'A', 1));
      expect(idOf(after, 'A', 2)).toBe(idOf(before, 'A', 2));
      expect(after.rows).toHaveLength(1);
      expect(
        after.rows[0]!.seats.map((s) => [s.number, s.col, s.categoryId]),
      ).toEqual([
        [1, 1, silver],
        [2, 3, silver],
        [4, 4, silver],
      ]);
      expect(await prisma.seat.count({ where: { screenId: screen.id } })).toBe(
        3,
      );
    });

    it('switches off a booked seat instead of deleting it, and brings it back', async () => {
      const screen = await newScreen();
      await put(screen.id, rowsA()).expect(200);
      const layout = await layoutOf(screen.id);
      const booked = layout.rows[1]!.seats[1]!;

      const movie = await createMovie(prisma);
      const show = await createShow(
        prisma,
        { company, screen },
        movie.id,
        minutes(new Date(Date.now() + 86_400_000), 0),
        minutes(new Date(Date.now() + 86_400_000), 120),
      );
      // A real show is priced for every category its screen sells (the API requires it).
      await prisma.showPrice.createMany({
        data: [gold, silver].map((seatCategoryId) => ({
          showId: show.id,
          seatCategoryId,
          price: 10000,
        })),
      });
      const customer = await createAccount(prisma, 'CLIENT');
      const booking = await createBooking(
        prisma,
        company.id,
        show.id,
        customer.id,
      );
      const missing = await claimSeats(prisma, {
        bookingId: booking.id,
        showId: show.id,
        seatIds: [booked.id],
        seatCategoryId: booked.categoryId,
        heldUntil: new Date(Date.now() + 600_000),
      });
      expect(missing).toEqual([]);

      const res = await put(screen.id, [rowsA()[0]]).expect(200);
      expect(res.body.data).toMatchObject({ removed: 1, retired: 1 });
      const kept = await prisma.seat.findUniqueOrThrow({
        where: { id: booked.id },
      });
      expect(kept.isActive).toBe(false);
      expect((await layoutOf(screen.id)).seatCount).toBe(3);

      await put(screen.id, rowsA()).expect(200);
      const back = await prisma.seat.findUniqueOrThrow({
        where: { id: booked.id },
      });
      expect(back.isActive).toBe(true);
      expect(
        (await layoutOf(screen.id)).rows[1]!.seats.map((s) => s.id),
      ).toContain(booked.id);
    });

    it('rejects an unusable layout and changes nothing', async () => {
      const screen = await newScreen();
      await put(screen.id, rowsA()).expect(200);
      const before = await layoutOf(screen.id);

      const dup = await put(screen.id, [
        {
          label: 'A',
          categoryId: gold,
          seats: [
            { number: 1, col: 1 },
            { number: 1, col: 2 },
            { number: 2, col: 2 },
          ],
        },
        { label: 'a', seats: [{ number: 1, col: 1 }] },
      ]).expect(422);
      expect(
        (dup.body.errors as { field: string }[]).map((e) => e.field),
      ).toEqual(
        expect.arrayContaining([
          'rows.0.seats.1.number',
          'rows.0.seats.2.col',
          'rows.1.label',
          'rows.1.seats.0.categoryId',
        ]),
      );

      const foreign = await put(screen.id, [
        {
          label: 'A',
          categoryId: '0194d0a0-0000-7000-8000-0000000000ff',
          seats: [{ number: 1, col: 1 }],
        },
      ]).expect(422);
      expect(foreign.body.errors[0].field).toBe('rows.0.categoryId');

      const bad = await put(screen.id, [
        { label: 'A1', seats: [{ number: 0, col: 'x' }] },
      ]).expect(422);
      expect(bad.body.code).toBe('VALIDATION_FAILED');
      await put(screen.id, []).expect(422);
      await owner
        .put(`/v1/admin/screens/${screen.id}/seats`)
        .send({})
        .expect(422);

      expect(await layoutOf(screen.id)).toEqual(before);
    });

    it('is permission-gated and limited to the caller theaters', async () => {
      const inA = await newScreen(theaterA.id);
      const inB = await newScreen(theaterB.id);
      const manager = await staffWith(
        [Permission.ScreenRead, Permission.ScreenManage],
        [theaterA.id],
      );
      await manager
        .put(`/v1/admin/screens/${inA.id}/seats`)
        .send({ rows: rowsA() })
        .expect(200);
      await manager
        .put(`/v1/admin/screens/${inB.id}/seats`)
        .send({ rows: rowsA() })
        .expect(404);
      await manager.get(`/v1/admin/screens/${inB.id}/seats`).expect(404);

      const reader = await staffWith([Permission.ScreenRead], [theaterA.id]);
      await reader.get(`/v1/admin/screens/${inA.id}/seats`).expect(200);
      await reader
        .put(`/v1/admin/screens/${inA.id}/seats`)
        .send({ rows: rowsA() })
        .expect(403);
      await http
        .put(`/v1/admin/screens/${inA.id}/seats`)
        .send({ rows: rowsA() })
        .expect(401);
    });
  });
});
