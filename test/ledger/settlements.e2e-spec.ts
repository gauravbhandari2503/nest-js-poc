import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { runSeed } from '../../prisma/seed/run.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createAccount, createApp, PASSWORD } from '../auth/helpers.js';
import {
  createBooking,
  createCompany,
  createMovie,
  createShow,
  createTestPrisma,
  uid,
} from '../db/helpers.js';

describe('ledger: balance, payouts and corrections (HTTP)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let admin: string;
  let adminId: string;
  let customerToken: string;

  const login = async (email: string): Promise<string> =>
    (await http.post('/v1/auth/login').send({ email, password: PASSWORD })).body
      .data.accessToken;
  const as = (token: string) => ({
    get: (u: string) => http.get(u).set({ Authorization: `Bearer ${token}` }),
    post: (u: string) => http.post(u).set({ Authorization: `Bearer ${token}` }),
  });
  const keyed = (
    token: string,
    url: string,
    body: object,
    key: string = randomUUID(),
  ) =>
    http
      .post(url)
      .set({ Authorization: `Bearer ${token}` })
      .set('Idempotency-Key', key)
      .send(body);

  /** A company with an owner and some money owed to it (a correction is how the test funds it). */
  const newCompany = async (owed = 0) => {
    const company = await createCompany(prisma, adminId);
    const ownerEmail = (
      await createAccount(prisma, 'STAFF', {
        companyId: company.id,
        isOwner: true,
      })
    ).email;
    if (owed > 0) await adjust(company.id, 'COMPANY_PAYABLE', owed).expect(201);
    return {
      id: company.id,
      name: company.name,
      owner: await login(ownerEmail),
    };
  };
  const adjust = (
    companyId: string,
    account: string,
    amount: number,
    memo = 'Opening balance for the test',
  ) =>
    keyed(admin, '/v1/platform/ledger-adjustments', {
      companyId,
      account,
      amount,
      memo,
    });
  const settle = (
    companyId: string,
    amount: number,
    over: Record<string, unknown> = {},
    key?: string,
  ) =>
    keyed(
      admin,
      '/v1/platform/settlements',
      {
        companyId,
        amount,
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        bankReference: `UTR-${uid()}-${uid()}`,
        ...over,
      },
      key,
    );
  const balanceOf = async (companyId: string) =>
    (
      await as(admin)
        .get(`/v1/platform/companies/${companyId}/balance`)
        .expect(200)
    ).body.data;
  const payableSum = async (companyId: string) =>
    (
      await prisma.ledgerEntry.aggregate({
        where: { companyId, account: 'COMPANY_PAYABLE' },
        _sum: { amount: true },
      })
    )._sum.amount ?? 0;

  beforeAll(async () => {
    prisma = createTestPrisma();
    await runSeed(prisma, {
      adminEmail: process.env['SEED_ADMIN_EMAIL']!,
      adminPassword: process.env['SEED_ADMIN_PASSWORD']!,
    });
    ({ app } = await createApp());
    await app.listen(0);
    http = request(app.getHttpServer());

    const superAdmin = await createAccount(prisma, 'SUPER_ADMIN');
    adminId = superAdmin.id;
    admin = await login(superAdmin.email);
    customerToken = await login((await createAccount(prisma, 'CLIENT')).email);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('a company’s balance', () => {
    it('starts at nothing and follows the ledger', async () => {
      const c = await newCompany();
      expect(await balanceOf(c.id)).toMatchObject({
        company: { id: c.id, name: c.name },
        payable: 0,
        pendingNotYetEarned: 0,
        platformIncome: 0,
        settledTotal: 0,
        lastSettlementAt: null,
      });

      await adjust(c.id, 'COMPANY_PAYABLE', 120000).expect(201);
      await adjust(c.id, 'PLATFORM_INCOME', 15000).expect(201);
      expect(await balanceOf(c.id)).toMatchObject({
        payable: 120000,
        platformIncome: 15000,
      });
      expect((await balanceOf(c.id)).payable).toBe(await payableSum(c.id));
    });

    it('counts a paid booking whose show has not ended as pending, not payable', async () => {
      const c = await newCompany(50000);
      const venue = await createVenueFor(c.id);
      const show = await createShow(
        prisma,
        { company: { id: c.id }, screen: venue.screen },
        (await createMovie(prisma)).id,
        new Date('2099-01-01T10:00:00Z'),
        new Date('2099-01-01T13:00:00Z'),
      );
      const customer = await createAccount(prisma, 'CLIENT');
      const booking = await createBooking(prisma, c.id, show.id, customer.id);
      await prisma.booking.update({
        where: { id: booking.id },
        data: {
          status: 'CONFIRMED',
          paidAmount: 1000,
          seatsSubtotal: 1000,
          totalAmount: 1000,
        },
      });
      const b = await balanceOf(c.id);
      expect(b.pendingNotYetEarned).toBe(1000);
      expect(b.payable).toBe(50000); // unchanged: nothing is earned until the show ends
    });

    it('is a 404 for an unknown company and a 422 for a bad id', async () => {
      await as(admin)
        .get(`/v1/platform/companies/${randomUUID()}/balance`)
        .expect(404);
      await as(admin).get('/v1/platform/companies/nope/balance').expect(422);
    });
  });

  describe('paying a company out', () => {
    it('records the payout, takes it off the balance with a negative ledger entry, and audits it', async () => {
      const c = await newCompany(100000);
      const res = await settle(c.id, 60000, {
        bankReference: `UTR-${uid()}`,
        note: 'November payout',
      }).expect(201);
      const s = res.body.data;
      expect(s).toMatchObject({
        company: { id: c.id },
        amount: 60000,
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        note: 'November payout',
        recordedBy: { id: adminId },
      });

      const entry = await prisma.ledgerEntry.findFirstOrThrow({
        where: { settlementId: s.id },
      });
      expect(entry).toMatchObject({
        account: 'COMPANY_PAYABLE',
        entryType: 'SETTLEMENT',
        amount: -60000,
        companyId: c.id,
      });
      const b = await balanceOf(c.id);
      expect(b).toMatchObject({ payable: 40000, settledTotal: 60000 });
      expect(b.lastSettlementAt).not.toBeNull();
      expect(await payableSum(c.id)).toBe(40000);

      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { entityId: s.id, action: 'settlement.recorded' },
      });
      expect(audit.after).toMatchObject({
        amount: 60000,
        balanceBefore: 100000,
      });
    });

    it('allows paying exactly the balance, and nothing more afterwards', async () => {
      const c = await newCompany(25000);
      await settle(c.id, 25000).expect(201);
      expect((await balanceOf(c.id)).payable).toBe(0);
      const more = await settle(c.id, 1).expect(422);
      expect(more.body.code).toBe('SETTLEMENT_EXCEEDS_BALANCE');
      expect(more.body.errors.balance).toBe(0);
    });

    it('refuses more than the company is owed, saying how much that is, and records nothing', async () => {
      const c = await newCompany(10000);
      const res = await settle(c.id, 10001).expect(422);
      expect(res.body.code).toBe('SETTLEMENT_EXCEEDS_BALANCE');
      expect(res.body.errors.balance).toBe(10000);
      expect(
        await prisma.settlement.count({ where: { companyId: c.id } }),
      ).toBe(0);
      expect((await balanceOf(c.id)).payable).toBe(10000);
    });

    it('lets only one of several simultaneous payouts take the same money', async () => {
      const c = await newCompany(100000);
      const results = await Promise.all(
        Array.from({ length: 6 }, () => settle(c.id, 60000)),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      for (const r of results.filter((r) => r.status !== 201)) {
        expect(r.status).toBe(422);
        expect(r.body.code).toBe('SETTLEMENT_EXCEEDS_BALANCE');
      }
      expect(
        await prisma.settlement.count({ where: { companyId: c.id } }),
      ).toBe(1);
      expect(await payableSum(c.id)).toBe(40000);
    });

    it('lets several small payouts through together as long as the money lasts, never going below zero', async () => {
      const c = await newCompany(50000);
      const results = await Promise.all(
        Array.from({ length: 8 }, () => settle(c.id, 10000)),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(5);
      expect(results.filter((r) => r.status === 422)).toHaveLength(3);
      expect(await payableSum(c.id)).toBe(0);
    });

    it('records a bank reference only once, even across companies and when sent together', async () => {
      const a = await newCompany(100000);
      const b = await newCompany(100000);
      const ref = `UTR-${uid()}`;
      await settle(a.id, 1000, { bankReference: ref }).expect(201);
      expect(
        (await settle(a.id, 1000, { bankReference: ref }).expect(409)).body
          .code,
      ).toBe('SETTLEMENT_EXISTS');
      expect(
        (await settle(b.id, 1000, { bankReference: ref }).expect(409)).body
          .code,
      ).toBe('SETTLEMENT_EXISTS');

      const racing = `UTR-${uid()}`;
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          settle(a.id, 500, { bankReference: racing }),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      for (const r of results.filter((r) => r.status !== 201))
        expect(r.status).toBe(409);
    });

    it('is safe to retry with the same Idempotency-Key, and needs one', async () => {
      const c = await newCompany(100000);
      const body = {
        companyId: c.id,
        amount: 30000,
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        bankReference: `UTR-${uid()}`,
      };
      const key = randomUUID();
      const first = await keyed(
        admin,
        '/v1/platform/settlements',
        body,
        key,
      ).expect(201);
      const again = await keyed(admin, '/v1/platform/settlements', body, key);
      expect(again.status).toBe(201);
      expect(again.body.data.id).toBe(first.body.data.id);
      expect(await payableSum(c.id)).toBe(70000);

      await as(admin)
        .post('/v1/platform/settlements')
        .send({ ...body, bankReference: `UTR-${uid()}` })
        .expect(422);
    });

    it('refuses bad input', async () => {
      const c = await newCompany(100000);
      for (const bad of [
        { amount: 0 },
        { amount: -5 },
        { amount: 10.5 },
        { amount: 10_000_000_001 },
        { periodStart: '2026-11-31' },
        { periodStart: 'yesterday' },
        { periodEnd: '2026-10-31' }, // before the start
        { bankReference: '' },
        { bankReference: 'x'.repeat(101) },
        { paidAt: new Date(Date.now() + 86_400_000).toISOString() },
        { paidAt: 'not a date' },
      ]) {
        const res = await settle(c.id, 1000, bad).expect(422);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
      await keyed(admin, '/v1/platform/settlements', {
        companyId: 'nope',
        amount: 1,
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        bankReference: 'x',
      }).expect(422);
      expect(
        await prisma.settlement.count({ where: { companyId: c.id } }),
      ).toBe(0);
      await settle(randomUUID(), 1000).expect(404);
    });

    it('records a past payment date, and works for a suspended company', async () => {
      const c = await newCompany(10000);
      const paidAt = '2026-11-20T09:30:00.000Z';
      const res = await settle(c.id, 1000, { paidAt }).expect(201);
      expect(res.body.data.paidAt).toBe(paidAt);
      await prisma.company.update({
        where: { id: c.id },
        data: { status: 'SUSPENDED' },
      });
      await settle(c.id, 1000).expect(201);
    });

    it('is only for the super admin', async () => {
      const c = await newCompany(10000);
      const body = {
        companyId: c.id,
        amount: 100,
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        bankReference: `UTR-${uid()}`,
      };
      for (const token of [c.owner, customerToken]) {
        await keyed(token, '/v1/platform/settlements', body).expect(403);
        await as(token).get('/v1/platform/settlements').expect(403);
        await as(token)
          .get(`/v1/platform/companies/${c.id}/balance`)
          .expect(403);
      }
      await http
        .post('/v1/platform/settlements')
        .set('Idempotency-Key', randomUUID())
        .send(body)
        .expect(401);
    });
  });

  describe('listing payouts', () => {
    it('lists them newest first, by company, with the person who recorded each, and pages', async () => {
      const c = await newCompany(100000);
      const other = await newCompany(100000);
      const refs: string[] = [];
      for (let i = 0; i < 3; i++) {
        const ref = `UTR-${uid()}`;
        refs.push(ref);
        await settle(c.id, 1000, { bankReference: ref }).expect(201);
      }
      await settle(other.id, 1000).expect(201);

      const all = await as(admin)
        .get(`/v1/platform/settlements?companyId=${c.id}&limit=2`)
        .expect(200);
      expect(
        all.body.data.items.map(
          (s: { bankReference: string }) => s.bankReference,
        ),
      ).toEqual([refs[2], refs[1]]);
      const next = await as(admin)
        .get(
          `/v1/platform/settlements?companyId=${c.id}&limit=2&cursor=${all.body.data.page.nextCursor}`,
        )
        .expect(200);
      expect(
        next.body.data.items.map(
          (s: { bankReference: string }) => s.bankReference,
        ),
      ).toEqual([refs[0]]);
      expect(next.body.data.page.hasMore).toBe(false);
      expect(all.body.data.items[0].recordedBy.fullName).toBeTruthy();
    });
  });

  describe('corrections', () => {
    it('adds an entry with its reason, who made it, and changes the balance', async () => {
      const c = await newCompany(10000);
      const res = await adjust(
        c.id,
        'COMPANY_PAYABLE',
        -2500,
        'Duplicate payout found on audit',
      ).expect(201);
      expect(res.body.data).toMatchObject({
        account: 'COMPANY_PAYABLE',
        entryType: 'ADJUSTMENT',
        amount: -2500,
        memo: 'Duplicate payout found on audit',
        company: { id: c.id },
      });
      const row = await prisma.ledgerEntry.findUniqueOrThrow({
        where: { id: res.body.data.id },
      });
      expect(row.createdBy).toBe(adminId);
      expect((await balanceOf(c.id)).payable).toBe(7500);
      expect(
        await prisma.auditLog.count({
          where: { entityId: res.body.data.id, action: 'ledger.adjusted' },
        }),
      ).toBe(1);
    });

    it('can correct the platform’s income without touching what the company is owed', async () => {
      const c = await newCompany(10000);
      await adjust(
        c.id,
        'PLATFORM_INCOME',
        3000,
        'Late fee waived: reverse',
      ).expect(201);
      expect(await balanceOf(c.id)).toMatchObject({
        payable: 10000,
        platformIncome: 3000,
      });
    });

    it('needs a real reason, a non-zero amount and a valid account', async () => {
      const c = await newCompany(1000);
      for (const bad of [
        { memo: '' },
        { memo: 'ab' },
        { memo: 'x'.repeat(501) },
        { amount: 0 },
        { amount: 1.5 },
        { account: 'NOBODY' },
        { companyId: 'nope' },
      ]) {
        const body = {
          companyId: c.id,
          account: 'COMPANY_PAYABLE',
          amount: 100,
          memo: 'A good reason',
          ...bad,
        };
        expect(
          (
            await keyed(admin, '/v1/platform/ledger-adjustments', body).expect(
              422,
            )
          ).body.code,
        ).toBe('VALIDATION_FAILED');
      }
      await adjust(randomUUID(), 'COMPANY_PAYABLE', 100).expect(404);
      expect((await balanceOf(c.id)).payable).toBe(1000);
    });

    it('is safe to retry with the same Idempotency-Key, and only for the super admin', async () => {
      const c = await newCompany();
      const body = {
        companyId: c.id,
        account: 'COMPANY_PAYABLE',
        amount: 700,
        memo: 'Once only please',
      };
      const key = randomUUID();
      const first = await keyed(
        admin,
        '/v1/platform/ledger-adjustments',
        body,
        key,
      ).expect(201);
      const again = await keyed(
        admin,
        '/v1/platform/ledger-adjustments',
        body,
        key,
      );
      expect(again.body.data.id).toBe(first.body.data.id);
      expect((await balanceOf(c.id)).payable).toBe(700);
      await keyed(c.owner, '/v1/platform/ledger-adjustments', body).expect(403);
      await keyed(
        customerToken,
        '/v1/platform/ledger-adjustments',
        body,
      ).expect(403);
    });

    it('cannot be edited or deleted afterwards', async () => {
      const c = await newCompany(500);
      const entry = await prisma.ledgerEntry.findFirstOrThrow({
        where: { companyId: c.id },
      });
      await expect(
        prisma.ledgerEntry.update({
          where: { id: entry.id },
          data: { amount: 1 },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.ledgerEntry.delete({ where: { id: entry.id } }),
      ).rejects.toThrow();
    });
  });

  describe('reading the ledger', () => {
    it('lists entries newest first with filters and paging, and every entry names its company', async () => {
      const c = await newCompany();
      await adjust(c.id, 'COMPANY_PAYABLE', 100).expect(201);
      await adjust(c.id, 'PLATFORM_INCOME', 200).expect(201);
      await adjust(c.id, 'COMPANY_PAYABLE', 300).expect(201);

      const all = await as(admin)
        .get(`/v1/platform/ledger-entries?companyId=${c.id}`)
        .expect(200);
      expect(
        all.body.data.items.map((e: { amount: number }) => e.amount),
      ).toEqual([300, 200, 100]);
      expect(all.body.data.items[0].company).toEqual({
        id: c.id,
        name: expect.any(String),
      });

      const payable = await as(admin)
        .get(
          `/v1/platform/ledger-entries?companyId=${c.id}&account=COMPANY_PAYABLE`,
        )
        .expect(200);
      expect(
        payable.body.data.items.map((e: { amount: number }) => e.amount),
      ).toEqual([300, 100]);
      const typed = await as(admin)
        .get(
          `/v1/platform/ledger-entries?companyId=${c.id}&entryType=SETTLEMENT`,
        )
        .expect(200);
      expect(typed.body.data.items).toEqual([]);

      const page1 = await as(admin)
        .get(`/v1/platform/ledger-entries?companyId=${c.id}&limit=2`)
        .expect(200);
      const page2 = await as(admin)
        .get(
          `/v1/platform/ledger-entries?companyId=${c.id}&limit=2&cursor=${page1.body.data.page.nextCursor}`,
        )
        .expect(200);
      expect(
        [...page1.body.data.items, ...page2.body.data.items].map(
          (e: { amount: number }) => e.amount,
        ),
      ).toEqual([300, 200, 100]);

      await as(admin)
        .get('/v1/platform/ledger-entries?account=NOBODY')
        .expect(422);
      await as(admin)
        .get('/v1/platform/ledger-entries?from=garbage')
        .expect(422);
      await as(c.owner).get('/v1/platform/ledger-entries').expect(403);
    });
  });

  describe('what the company sees (/v1/admin/payouts)', () => {
    it('shows its own balance and payouts, with no commission', async () => {
      const mine = await newCompany(90000);
      const theirs = await newCompany(90000);
      await adjust(mine.id, 'PLATFORM_INCOME', 9000).expect(201);
      const ref = `UTR-${uid()}`;
      await settle(mine.id, 40000, { bankReference: ref }).expect(201);
      await settle(theirs.id, 5000).expect(201);

      const balance = await as(mine.owner)
        .get('/v1/admin/payouts/balance')
        .expect(200);
      expect(balance.body.data).toMatchObject({
        payable: 50000,
        settledTotal: 40000,
        pendingNotYetEarned: 0,
      });
      expect(JSON.stringify(balance.body.data)).not.toMatch(
        /income|commission/i,
      );

      const list = await as(mine.owner).get('/v1/admin/payouts').expect(200);
      expect(
        list.body.data.items.map(
          (s: { bankReference: string }) => s.bankReference,
        ),
      ).toEqual([ref]);
      // Asking for another company's payouts changes nothing: the company comes from the token.
      const sneaky = await as(mine.owner).get(
        `/v1/admin/payouts?companyId=${theirs.id}`,
      );
      expect([200, 422]).toContain(sneaky.status);
      if (sneaky.status === 200) {
        expect(
          sneaky.body.data.items.map(
            (s: { bankReference: string }) => s.bankReference,
          ),
        ).toEqual([ref]);
      }
    });

    it('needs report.read, so maintenance staff and customers are refused, and the super admin names a company', async () => {
      const c = await newCompany(1000);
      const maintenance = await login(
        (
          await createAccount(prisma, 'STAFF', {
            companyId: c.id,
            roleName: 'MAINTENANCE_STAFF',
          })
        ).email,
      );
      await as(maintenance).get('/v1/admin/payouts/balance').expect(403);
      await as(maintenance).get('/v1/admin/payouts').expect(403);
      await as(customerToken).get('/v1/admin/payouts/balance').expect(403);
      await http.get('/v1/admin/payouts/balance').expect(401);

      const viaAdmin = await http
        .get('/v1/admin/payouts/balance')
        .set({ Authorization: `Bearer ${admin}`, 'X-Company-Id': c.id })
        .expect(200);
      expect(viaAdmin.body.data.payable).toBe(1000);
    });
  });

  /** A theater and screen for a company, for the one test that needs a show. */
  async function createVenueFor(companyId: string) {
    const city = await prisma.city.create({
      data: { name: `City ${uid()}`, state: 'Test State' },
    });
    const theater = await prisma.theater.create({
      data: {
        companyId,
        cityId: city.id,
        name: 'T',
        address: 'x',
        pincode: '400001',
      },
    });
    const screen = await prisma.screen.create({
      data: { companyId, theaterId: theater.id, name: 'S' },
    });
    return { theater, screen };
  }
});
