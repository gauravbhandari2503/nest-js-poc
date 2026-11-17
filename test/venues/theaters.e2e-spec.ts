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
import { createTestPrisma, uid } from '../db/helpers.js';

describe('theaters (HTTP)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let admin: { id: string; email: string };
  let company: { id: string };
  let ownerToken: string;
  let cityId: string;
  let otherCityId: string;

  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const tokenFor = async (email: string): Promise<string> =>
    (await http.post('/v1/auth/login').send({ email, password: PASSWORD })).body
      .data.accessToken;
  const as = (token: string) => ({
    get: (url: string) => http.get(url).set(bearer(token)),
    post: (url: string) => http.post(url).set(bearer(token)),
    patch: (url: string) => http.patch(url).set(bearer(token)),
    delete: (url: string) => http.delete(url).set(bearer(token)),
  });
  const owner = () => as(ownerToken);

  const body = (overrides: Record<string, unknown> = {}) => ({
    name: `Cinema ${uid()}`,
    address: '12 MG Road',
    pincode: '400001',
    cityId,
    ...overrides,
  });
  const createTheater = async (overrides: Record<string, unknown> = {}) =>
    (await owner().post('/v1/admin/theaters').send(body(overrides)).expect(201))
      .body.data as { id: string; name: string };

  const auditRows = (entityId: string, action?: string) =>
    prisma.auditLog.findMany({
      where: { entityId, ...(action ? { action } : {}) },
    });
  const ids = (res: { body: { data: { items: { id: string }[] } } }) =>
    res.body.data.items.map((t) => t.id);

  /** Non-owner staff of `company`, with the given role permissions and theaters. */
  const staffWith = async (
    permissions: string[],
    theaterIds: string[],
    companyId = company.id,
  ) => {
    const user = await createAccount(prisma, 'STAFF', {
      companyId,
      roleName: SystemRole.MaintenanceStaff,
    });
    const role = await prisma.role.create({
      data: { name: `Role ${uid()}`, companyId },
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
    ownerToken = await tokenFor(
      (
        await createAccount(prisma, 'STAFF', {
          companyId: company.id,
          isOwner: true,
        })
      ).email,
    );
    cityId = (
      await prisma.city.create({
        data: { name: `City ${uid()}`, state: 'Test State' },
      })
    ).id;
    otherCityId = (
      await prisma.city.create({
        data: { name: `City ${uid()}`, state: 'Test State' },
      })
    ).id;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('creates a theater with the city embedded and an audit entry', async () => {
    const payload = body({ name: `  Starplex ${uid()} ` });
    const res = await owner()
      .post('/v1/admin/theaters')
      .send(payload)
      .expect(201);
    expect(res.body.data).toMatchObject({
      name: payload.name.trim(),
      address: '12 MG Road',
      pincode: '400001',
      city: { id: cityId, state: 'Test State' },
    });

    const stored = await prisma.theater.findUniqueOrThrow({
      where: { id: res.body.data.id },
    });
    expect(stored.companyId).toBe(company.id);
    const [entry] = await auditRows(res.body.data.id, 'theater.created');
    expect(entry).toMatchObject({
      companyId: company.id,
      module: 'venues',
      correlationId: res.body.correlationId,
    });
  });

  it('validates the body, the city, and refuses a duplicate name in one city', async () => {
    const bad = await owner()
      .post('/v1/admin/theaters')
      .send({ name: '', pincode: '12', cityId: 'x', extra: 1 })
      .expect(422);
    expect(
      (bad.body.errors as { field: string }[]).map((e) => e.field),
    ).toEqual(
      expect.arrayContaining(['name', 'address', 'pincode', 'cityId', 'extra']),
    );

    const off = await prisma.city.create({
      data: { name: `Off ${uid()}`, state: 'Test State', isActive: false },
    });
    const inactive = await owner()
      .post('/v1/admin/theaters')
      .send(body({ cityId: off.id }))
      .expect(422);
    expect(inactive.body.errors[0].field).toBe('cityId');
    await owner()
      .post('/v1/admin/theaters')
      .send(body({ cityId: '0194d0a0-0000-7000-8000-0000000000ff' }))
      .expect(422);

    const first = await createTheater();
    const dup = await owner()
      .post('/v1/admin/theaters')
      .send(body({ name: first.name.toUpperCase() }))
      .expect(409);
    expect(dup.body.code).toBe('THEATER_EXISTS');
    // Another city, or another company, may use the same name.
    await createTheater({ name: first.name, cityId: otherCityId });
    const otherCompany = await createTenant(prisma, admin.id);
    const otherOwner = await createAccount(prisma, 'STAFF', {
      companyId: otherCompany.id,
      isOwner: true,
    });
    await as(await tokenFor(otherOwner.email))
      .post('/v1/admin/theaters')
      .send(body({ name: first.name }))
      .expect(201);
  });

  it('lists by name with a cursor and filters, and gets one', async () => {
    const tag = uid();
    const a = await createTheater({ name: `Ant ${tag}` });
    const b = await createTheater({ name: `Bee ${tag}`, cityId: otherCityId });
    const c = await createTheater({ name: `Cat ${tag}` });

    const first = await owner()
      .get(`/v1/admin/theaters?q=${tag}&limit=2`)
      .expect(200);
    expect(ids(first)).toEqual([a.id, b.id]);
    expect(first.body.data.page.hasMore).toBe(true);
    const second = await owner()
      .get(
        `/v1/admin/theaters?q=${tag}&limit=2&cursor=${first.body.data.page.nextCursor}`,
      )
      .expect(200);
    expect(ids(second)).toEqual([c.id]);

    expect(
      ids(
        await owner()
          .get(`/v1/admin/theaters?q=${tag}&cityId=${otherCityId}`)
          .expect(200),
      ),
    ).toEqual([b.id]);

    const one = await owner().get(`/v1/admin/theaters/${a.id}`).expect(200);
    expect(one.body.data.name).toBe(a.name);
    await owner()
      .get('/v1/admin/theaters/0194d0a0-0000-7000-8000-0000000000ff')
      .expect(404);
    await owner().get('/v1/admin/theaters/nope').expect(422);
  });

  it('updates, logs only real changes, and guards name, city and empty bodies', async () => {
    const theater = await createTheater();
    const other = await createTheater();
    const url = `/v1/admin/theaters/${theater.id}`;

    const res = await owner()
      .patch(url)
      .send({ address: '99 Link Road', pincode: '400050', cityId: otherCityId })
      .expect(200);
    expect(res.body.data).toMatchObject({
      address: '99 Link Road',
      pincode: '400050',
      city: { id: otherCityId },
    });
    const [entry] = await auditRows(theater.id, 'theater.updated');
    expect(entry!.before).toEqual({
      address: '12 MG Road',
      pincode: '400001',
      cityId,
    });
    expect(entry!.after).toEqual({
      address: '99 Link Road',
      pincode: '400050',
      cityId: otherCityId,
    });

    await owner().patch(url).send({ address: '99 Link Road' }).expect(200);
    expect(await auditRows(theater.id, 'theater.updated')).toHaveLength(1);

    expect((await owner().patch(url).send({}).expect(422)).body.code).toBe(
      'VALIDATION_FAILED',
    );
    // Move to the other theater's city under its name: a clash.
    await prisma.theater.update({
      where: { id: other.id },
      data: { cityId: otherCityId },
    });
    const clash = await owner()
      .patch(url)
      .send({ name: other.name })
      .expect(409);
    expect(clash.body.code).toBe('THEATER_EXISTS');
    await owner()
      .patch(url)
      .send({ cityId: '0194d0a0-0000-7000-8000-0000000000ff' })
      .expect(422);
  });

  it('removes a theater and its screens, keeping the rows', async () => {
    const theater = await createTheater();
    const screen = await prisma.screen.create({
      data: { companyId: company.id, theaterId: theater.id, name: 'Screen 1' },
    });
    const url = `/v1/admin/theaters/${theater.id}`;
    await owner().delete(url).expect(204);

    await owner().get(url).expect(404);
    expect(
      ids(
        await owner().get(`/v1/admin/theaters?q=${theater.name}`).expect(200),
      ),
    ).toEqual([]);
    expect(
      (await prisma.theater.findUniqueOrThrow({ where: { id: theater.id } }))
        .deletedAt,
    ).not.toBeNull();
    expect(
      (await prisma.screen.findUniqueOrThrow({ where: { id: screen.id } }))
        .deletedAt,
    ).not.toBeNull();
    const [entry] = await auditRows(theater.id, 'theater.deleted');
    expect(entry!.after).toEqual({ screensRemoved: 1 });

    await owner().delete(url).expect(404);
    await owner().patch(url).send({ name: 'x' }).expect(404);
    // The name is free again.
    await createTheater({ name: theater.name });
  });

  it("isolates companies: another company's owner cannot see or change a theater", async () => {
    const theater = await createTheater();
    const otherCompany = await createTenant(prisma, admin.id);
    const other = as(
      await tokenFor(
        (
          await createAccount(prisma, 'STAFF', {
            companyId: otherCompany.id,
            isOwner: true,
          })
        ).email,
      ),
    );
    const url = `/v1/admin/theaters/${theater.id}`;
    await other.get(url).expect(404);
    await other.patch(url).send({ name: 'Hijacked' }).expect(404);
    await other.delete(url).expect(404);
    expect(
      ids(await other.get(`/v1/admin/theaters?limit=100`).expect(200)),
    ).not.toContain(theater.id);
    await prisma.theater.findFirstOrThrow({
      where: { id: theater.id, deletedAt: null },
    });
  });

  it('limits non-owner staff to their assigned theaters', async () => {
    const mine = await createTheater();
    const theirs = await createTheater();

    const reader = await staffWith([Permission.TheaterRead], [mine.id]);
    expect(
      ids(await reader.get('/v1/admin/theaters?limit=100').expect(200)),
    ).toEqual([mine.id]);
    await reader.get(`/v1/admin/theaters/${mine.id}`).expect(200);
    await reader.get(`/v1/admin/theaters/${theirs.id}`).expect(404);

    const nobody = await staffWith([Permission.TheaterRead], []);
    expect(ids(await nobody.get('/v1/admin/theaters').expect(200))).toEqual([]);

    // Manage permission: may edit assigned theaters, but not add or remove theaters.
    const manager = await staffWith(
      [Permission.TheaterRead, Permission.TheaterManage],
      [mine.id],
    );
    await manager
      .patch(`/v1/admin/theaters/${mine.id}`)
      .send({ address: 'New St' })
      .expect(200);
    await manager
      .patch(`/v1/admin/theaters/${theirs.id}`)
      .send({ address: 'New St' })
      .expect(404);
    expect(
      (await manager.post('/v1/admin/theaters').send(body()).expect(403)).body
        .code,
    ).toBe('FORBIDDEN');
    await manager.delete(`/v1/admin/theaters/${mine.id}`).expect(403);
    await manager.delete(`/v1/admin/theaters/${theirs.id}`).expect(404);
    await prisma.theater.findFirstOrThrow({
      where: { id: mine.id, deletedAt: null },
    });
  });

  it('is permission-gated; the super admin acts through X-Company-Id', async () => {
    const worker = as(
      await tokenFor(
        (
          await createAccount(prisma, 'STAFF', {
            companyId: company.id,
            roleName: SystemRole.MaintenanceStaff,
          })
        ).email,
      ),
    );
    await worker.post('/v1/admin/theaters').send(body()).expect(403);
    await worker.get('/v1/admin/theaters').expect(200);
    await http.get('/v1/admin/theaters').expect(401);

    const adminToken = await tokenFor(admin.email);
    const mine = await createTheater();
    const list = await http
      .get('/v1/admin/theaters?limit=100')
      .set(bearer(adminToken))
      .set('X-Company-Id', company.id)
      .expect(200);
    expect(ids(list)).toContain(mine.id);
    const created = await http
      .post('/v1/admin/theaters')
      .set(bearer(adminToken))
      .set('X-Company-Id', company.id)
      .send(body())
      .expect(201);
    const [entry] = await auditRows(created.body.data.id, 'theater.created');
    expect(entry).toMatchObject({
      actorId: admin.id,
      actorKind: 'SUPER_ADMIN',
    });
  });
});
