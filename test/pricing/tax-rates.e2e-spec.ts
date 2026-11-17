import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { runSeed } from '../../prisma/seed/run.js';
import { SystemRole } from '../../src/common/auth/permissions.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { PricingService } from '../../src/modules/pricing/index.js';
import {
  createAccount,
  createApp,
  createTenant,
  PASSWORD,
} from '../auth/helpers.js';
import { createTestPrisma } from '../db/helpers.js';

describe('tax rates (HTTP)', () => {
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
  };

  // Each test uses its own far-future year so reruns and other tests never clash and the
  // rate in force today is never changed.
  let year = 2200;
  const nextStart = () => new Date(`${year++}-01-01T00:00:00.000Z`);

  // The seed test expects exactly the 3 seeded rows, so these far-future rows must not outlive the file.
  const removeFutureRates = () =>
    prisma.taxRate.deleteMany({
      where: { effectiveFrom: { gte: new Date('2200-01-01T00:00:00.000Z') } },
    });

  beforeAll(async () => {
    prisma = createTestPrisma();
    await removeFutureRates();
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
          roleName: SystemRole.CompanyOwner,
        })
      ).email,
    );
    clientToken = await tokenFor((await createAccount(prisma, 'CLIENT')).email);
  });

  afterAll(async () => {
    await removeFutureRates();
    await app.close();
    await prisma.$disconnect();
  });

  it('adds a future rate, audits it, and leaves the current one alone', async () => {
    const effectiveFrom = nextStart();
    const res = await asAdmin
      .post('/v1/platform/tax-rates')
      .send({
        itemType: 'FOOD',
        rateBps: 1200,
        effectiveFrom: effectiveFrom.toISOString(),
      })
      .expect(201);
    expect(res.body.data).toMatchObject({
      itemType: 'FOOD',
      rateBps: 1200,
      isCurrent: false,
    });

    const audit = await prisma.auditLog.findMany({
      where: { entityId: res.body.data.id, action: 'tax_rate.added' },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.companyId).toBeNull();
  });

  it('refuses a second rate that starts at the same moment', async () => {
    const effectiveFrom = nextStart().toISOString();
    const body = { itemType: 'TICKET', rateBps: 1000, effectiveFrom };
    await asAdmin.post('/v1/platform/tax-rates').send(body).expect(201);
    const again = await asAdmin
      .post('/v1/platform/tax-rates')
      .send({ ...body, rateBps: 900 })
      .expect(409);
    expect(again.body.code).toBe('TAX_RATE_EXISTS');
  });

  it('refuses a rate dated in the past and out-of-range values', async () => {
    const past = await asAdmin
      .post('/v1/platform/tax-rates')
      .send({
        itemType: 'FOOD',
        rateBps: 500,
        effectiveFrom: '2020-01-01T00:00:00.000Z',
      })
      .expect(422);
    expect(past.body.code).toBe('VALIDATION_FAILED');

    await asAdmin
      .post('/v1/platform/tax-rates')
      .send({ itemType: 'FOOD', rateBps: 10001 })
      .expect(422);
    await asAdmin
      .post('/v1/platform/tax-rates')
      .send({ itemType: 'BEER', rateBps: 100 })
      .expect(422);
  });

  it('lists newest start first, filters by type, and flags the current rate', async () => {
    const all = await asAdmin
      .get('/v1/platform/tax-rates?limit=100')
      .expect(200);
    const items: {
      itemType: string;
      effectiveFrom: string;
      isCurrent: boolean;
    }[] = all.body.data.items;
    const starts = items.map((i) => new Date(i.effectiveFrom).getTime());
    expect(starts).toEqual([...starts].sort((a, b) => b - a));
    for (const type of ['TICKET', 'FOOD', 'MEMBERSHIP']) {
      const current = items.filter((i) => i.itemType === type && i.isCurrent);
      expect(current).toHaveLength(1);
      expect(new Date(current[0]!.effectiveFrom).getTime()).toBeLessThanOrEqual(
        Date.now(),
      );
    }

    const food = await asAdmin
      .get('/v1/platform/tax-rates?itemType=food&limit=100')
      .expect(200);
    expect(
      food.body.data.items.every(
        (i: { itemType: string }) => i.itemType === 'FOOD',
      ),
    ).toBe(true);

    const first = await asAdmin
      .get('/v1/platform/tax-rates?limit=1')
      .expect(200);
    expect(first.body.data.page.hasMore).toBe(true);
    const second = await asAdmin
      .get(
        `/v1/platform/tax-rates?limit=1&cursor=${first.body.data.page.nextCursor}`,
      )
      .expect(200);
    expect(second.body.data.items[0].id).not.toBe(first.body.data.items[0].id);
  });

  it('is for the super admin only', async () => {
    await http
      .get('/v1/platform/tax-rates')
      .set(bearer(staffToken))
      .expect(403);
    await http
      .post('/v1/platform/tax-rates')
      .set(bearer(clientToken))
      .send({ itemType: 'FOOD', rateBps: 500 })
      .expect(403);
    await http.get('/v1/platform/tax-rates').expect(401);
  });

  it('PricingService uses the rate in force at the moment asked', async () => {
    const pricing = app.get(PricingService);
    const now = await pricing.ratesAt(new Date());
    expect(now).toEqual({ TICKET: 1800, FOOD: 500, MEMBERSHIP: 1800 });

    const far = await pricing.ratesAt(new Date('2300-01-01T00:00:00Z'));
    expect(far.FOOD).toBe(1200);

    const { breakdown, rates } = await pricing.price(
      {
        seats: [{ seatId: 's', listPrice: 25000 }],
        food: [],
        discountBps: 0,
      },
      new Date(),
    );
    expect(rates.TICKET).toBe(1800);
    expect(breakdown.taxAmount).toBe(4500);
  });
});
