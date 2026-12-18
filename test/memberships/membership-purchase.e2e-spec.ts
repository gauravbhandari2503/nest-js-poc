import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { runSeed } from '../../prisma/seed/run.js';
import { applyBps } from '../../src/common/utils/money/index.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { OutboxHandlerRegistry } from '../../src/infra/outbox/outbox-handler.registry.js';
import { PaymentOutcomeHandler } from '../../src/modules/booking/jobs/payment-outcome.handler.js';
import { BookingConfirmationService } from '../../src/modules/booking/services/booking-confirmation.service.js';
import { MembershipMailHandler } from '../../src/modules/memberships/jobs/membership-mail.handler.js';
import { MembershipPaymentHandler } from '../../src/modules/memberships/jobs/membership-payment.handler.js';
import { MembershipActivationService } from '../../src/modules/memberships/services/membership-activation.service.js';
import {
  type CapturedMail,
  createAccount,
  createApp,
  PASSWORD,
} from '../auth/helpers.js';
import {
  createCompany,
  createMovie,
  createShow,
  createTestPrisma,
  minutes,
  uid,
} from '../db/helpers.js';

const FAR = new Date('2097-06-10T10:00:00.000Z');
const SEAT_PRICE = 20000;

describe('memberships: buying and the discount (HTTP)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let mail: CapturedMail;
  let http: ReturnType<typeof request>;
  let company: { id: string; name: string };
  let screen: { id: string };
  let seats: { id: string }[];
  let movie: { id: string };
  let gold: { id: string };
  let owner: string;
  let admin: string;
  let memberRate = 0;
  let ticketRate = 0;
  let showSeq = 0;
  const startedAt = new Date();

  const login = async (email: string): Promise<string> =>
    (await http.post('/v1/auth/login').send({ email, password: PASSWORD })).body
      .data.accessToken;
  const as = (token: string) => ({
    get: (u: string) => http.get(u).set({ Authorization: `Bearer ${token}` }),
    post: (u: string) => http.post(u).set({ Authorization: `Bearer ${token}` }),
    put: (u: string) => http.put(u).set({ Authorization: `Bearer ${token}` }),
    patch: (u: string) =>
      http.patch(u).set({ Authorization: `Bearer ${token}` }),
  });
  const customer = async () => {
    const user = await createAccount(prisma, 'CLIENT');
    return { id: user.id, email: user.email, token: await login(user.email) };
  };

  /** A plan from the super admin, and this company's offer on it. */
  const plan = async (over: Record<string, unknown> = {}) =>
    (
      await as(admin)
        .post('/v1/platform/membership-plans')
        .send({
          name: `Plan ${uid()}`,
          durationDays: 365,
          discountBps: 1000,
          benefits: '10% off tickets',
          suggestedPrice: 100000,
          ...over,
        })
        .expect(201)
    ).body.data as { id: string };
  const offer = async (
    price = 100000,
    planOver: Record<string, unknown> = {},
  ) => {
    const p = await plan(planOver);
    const res = await as(owner)
      .put(`/v1/admin/company/membership-offers/${p.id}`)
      .send({ price })
      .expect(200);
    return { planId: p.id, offerId: res.body.data.offer.id as string };
  };
  const buy = (token: string, offerId: string, key: string = randomUUID()) =>
    http
      .post('/v1/client/memberships')
      .set({ Authorization: `Bearer ${token}` })
      .set('Idempotency-Key', key)
      .send({ offerId });
  const settle = (
    token: string,
    paymentId: string,
    outcome: 'success' | 'failure' = 'success',
  ) =>
    as(token)
      .post(`/v1/client/payments/${paymentId}/mock-outcome`)
      .send({ outcome });

  /** Which company an event belongs to, so each file handles only its own. */
  const companyOf = async (e: {
    type: string;
    payload: unknown;
  }): Promise<string | null> => {
    const data = (e.payload as { data?: Record<string, string> }).data ?? {};
    if (e.type.startsWith('payment.')) {
      const p = await prisma.payment.findUnique({
        where: { id: data['paymentId'] },
        include: { customerMembership: true, booking: true },
      });
      return p?.customerMembership?.companyId ?? p?.booking?.companyId ?? null;
    }
    if (e.type === 'membership.activated') {
      return (
        (
          await prisma.customerMembership.findUnique({
            where: { id: data['membershipId'] },
          })
        )?.companyId ?? null
      );
    }
    return null;
  };
  const drain = async () => {
    const reg = new OutboxHandlerRegistry();
    const handlers = [
      new MembershipPaymentHandler(reg, app.get(MembershipActivationService)),
      new MembershipMailHandler(reg, prisma as never, mail),
      // The booking handler sees membership payments too, and must leave them alone.
      new PaymentOutcomeHandler(reg, app.get(BookingConfirmationService)),
    ];
    const types = [...new Set(handlers.flatMap((h) => [...h.types]))];
    for (let round = 0; round < 5; round++) {
      const pending = await prisma.outboxEvent.findMany({
        where: {
          type: { in: types },
          processedAt: null,
          createdAt: { gte: startedAt },
        },
        orderBy: { id: 'asc' },
      });
      const mine = [];
      for (const e of pending)
        if ((await companyOf(e)) === company.id) mine.push(e);
      if (mine.length === 0) return;
      for (const e of mine) {
        const data =
          (e.payload as { data?: Record<string, unknown> }).data ?? {};
        for (const h of handlers.filter((h) => h.types.includes(e.type))) {
          await h.handle({
            id: e.id,
            type: e.type,
            aggregateId: e.aggregateId,
            data,
            attempts: 0,
          });
        }
        await prisma.outboxEvent.update({
          where: { id: e.id },
          data: { processedAt: new Date() },
        });
      }
    }
  };
  /** Buys, pays and activates one membership. */
  const member = async (offerId: string) => {
    const buyer = await customer();
    const m = (await buy(buyer.token, offerId).expect(201)).body.data;
    await settle(buyer.token, m.payment.id).expect(200);
    await drain();
    return { buyer, id: m.id as string };
  };
  const membershipRow = (id: string) =>
    prisma.customerMembership.findUniqueOrThrow({ where: { id } });

  const newShow = async () => {
    showSeq += 1;
    const at = minutes(FAR, showSeq * 200);
    const show = await createShow(
      prisma,
      { company, screen },
      movie.id,
      at,
      minutes(at, 150),
    );
    await prisma.showPrice.create({
      data: { showId: show.id, seatCategoryId: gold.id, price: SEAT_PRICE },
    });
    return show;
  };
  const book = (token: string, showId: string, seatIds: string[]) =>
    http
      .post('/v1/client/bookings')
      .set({ Authorization: `Bearer ${token}` })
      .set('Idempotency-Key', randomUUID())
      .send({ showId, seatIds });

  beforeAll(async () => {
    prisma = createTestPrisma();
    await runSeed(prisma, {
      adminEmail: process.env['SEED_ADMIN_EMAIL']!,
      adminPassword: process.env['SEED_ADMIN_PASSWORD']!,
    });
    ({ app, mail } = await createApp());
    await app.listen(0);
    http = request(app.getHttpServer());

    const superAdmin = await createAccount(prisma, 'SUPER_ADMIN');
    admin = await login(superAdmin.email);
    company = await createCompany(prisma, superAdmin.id);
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
    screen = await prisma.screen.create({
      data: { companyId: company.id, theaterId: theater.id, name: 'Audi' },
    });
    gold = await prisma.seatCategory.create({
      data: { companyId: company.id, name: 'Gold' },
    });
    seats = [];
    for (let n = 1; n <= 8; n++) {
      seats.push(
        await prisma.seat.create({
          data: {
            companyId: company.id,
            screenId: screen.id,
            seatCategoryId: gold.id,
            rowLabel: 'A',
            seatNumber: n,
            colIndex: n,
          },
        }),
      );
    }
    movie = await createMovie(prisma);
    owner = await login(
      (
        await createAccount(prisma, 'STAFF', {
          companyId: company.id,
          isOwner: true,
        })
      ).email,
    );
    const rate = async (type: 'MEMBERSHIP' | 'TICKET') =>
      (
        await prisma.taxRate.findFirst({
          where: { itemType: type, effectiveFrom: { lte: new Date() } },
          orderBy: { effectiveFrom: 'desc' },
        })
      )?.rateBps ?? 0;
    memberRate = await rate('MEMBERSHIP');
    ticketRate = await rate('TICKET');
  });

  afterAll(async () => {
    // Leave no pending outbox events behind: the test database is shared.
    const pending = await prisma.outboxEvent.findMany({
      where: { processedAt: null, createdAt: { gte: startedAt } },
    });
    for (const e of pending) {
      if ((await companyOf(e)) === company.id) {
        await prisma.outboxEvent.update({
          where: { id: e.id },
          data: { processedAt: new Date() },
        });
      }
    }
    await app.close();
    await prisma.$disconnect();
  });

  describe('what a company sells', () => {
    it('lists the plans on sale with price, tax and the discount, cheapest first', async () => {
      const dear = await offer(250000, {
        discountBps: 2000,
        name: `Dear ${uid()}`,
      });
      const cheap = await offer(50000, {
        discountBps: 500,
        name: `Cheap ${uid()}`,
      });
      const off = await offer(70000);
      await as(owner)
        .patch(`/v1/admin/company/membership-offers/${off.planId}`)
        .send({ isActive: false })
        .expect(200);

      const res = await http
        .get(`/v1/public/companies/${company.id}/membership-offers`)
        .expect(200);
      expect(res.headers['cache-control']).toBe('public, max-age=30');
      expect(res.body.data.company).toEqual({
        id: company.id,
        name: company.name,
      });
      const ids = res.body.data.offers.map(
        (o: { offerId: string }) => o.offerId,
      );
      expect(ids).toEqual(
        expect.arrayContaining([cheap.offerId, dear.offerId]),
      );
      expect(ids).not.toContain(off.offerId); // switched off: not for sale
      expect(ids.indexOf(cheap.offerId)).toBeLessThan(
        ids.indexOf(dear.offerId),
      );
      const cheapRow = res.body.data.offers.find(
        (o: { offerId: string }) => o.offerId === cheap.offerId,
      );
      expect(cheapRow).toMatchObject({
        plan: { durationDays: 365, discountBps: 500 },
        price: 50000,
        taxAmount: applyBps(50000, memberRate),
        totalAmount: 50000 + applyBps(50000, memberRate),
      });
    });

    it('is a 404 for an unknown or suspended company', async () => {
      await http
        .get(`/v1/public/companies/${randomUUID()}/membership-offers`)
        .expect(404);
      const other = await createCompany(
        prisma,
        (await createAccount(prisma, 'SUPER_ADMIN')).id,
      );
      await http
        .get(`/v1/public/companies/${other.id}/membership-offers`)
        .expect(200);
      await prisma.company.update({
        where: { id: other.id },
        data: { status: 'SUSPENDED' },
      });
      await http
        .get(`/v1/public/companies/${other.id}/membership-offers`)
        .expect(404);
    });
  });

  describe('buying', () => {
    it('charges the price plus tax, and activates the membership once the payment settles', async () => {
      const { offerId } = await offer(100000, {
        durationDays: 30,
        discountBps: 1500,
      });
      const buyer = await customer();
      const bought = await buy(buyer.token, offerId).expect(201);
      const m = bought.body.data;
      const tax = applyBps(100000, memberRate);

      expect(m).toMatchObject({
        status: 'PENDING',
        company: { id: company.id },
        discountBps: 1500,
        durationDays: 30,
        pricePaid: 100000,
        taxAmount: tax,
        startsAt: null,
        endsAt: null,
        payment: {
          amount: 100000 + tax,
          status: 'INITIATED',
          provider: 'mock',
        },
      });

      await settle(buyer.token, m.payment.id).expect(200);
      await drain();
      const active = (
        await as(buyer.token).get(`/v1/client/memberships/${m.id}`).expect(200)
      ).body.data;
      expect(active.status).toBe('ACTIVE');
      expect(active.payment.status).toBe('SUCCEEDED');
      const days =
        (new Date(active.endsAt).getTime() -
          new Date(active.startsAt).getTime()) /
        86_400_000;
      expect(days).toBe(30);

      const mine = await as(buyer.token)
        .get('/v1/client/memberships')
        .expect(200);
      expect(mine.body.data.items.map((i: { id: string }) => i.id)).toEqual([
        m.id,
      ]);

      // Invoice and email.
      const invoice = (
        await as(buyer.token)
          .get(`/v1/client/memberships/${m.id}/invoice`)
          .expect(200)
      ).body.data;
      expect(invoice).toMatchObject({
        company: { name: company.name },
        price: 100000,
        taxAmount: tax,
        totalAmount: 100000 + tax,
        plan: { durationDays: 30 },
      });
      expect(invoice.number).toMatch(/^INV-M-[0-9A-F]{10}$/);
      const sent = mail.sent.filter((x) => x.to === buyer.email);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.subject).toContain('is active');
      expect(sent[0]!.text).toContain('15% off');

      // It shows up in the payment history as a membership payment.
      const history = (
        await as(buyer.token).get('/v1/client/payments').expect(200)
      ).body.data.items;
      expect(history[0]).toMatchObject({
        kind: 'MEMBERSHIP',
        customerMembershipId: m.id,
        bookingId: null,
        status: 'SUCCEEDED',
      });
    });

    it('does nothing twice when the payment event is delivered again', async () => {
      const { offerId } = await offer();
      const { buyer, id } = await member(offerId);
      const before = await membershipRow(id);
      const activation = app.get(MembershipActivationService);
      const payment = await prisma.payment.findFirstOrThrow({
        where: { customerMembershipId: id },
      });
      await activation.onPaymentSucceeded(payment.id);
      await activation.onPaymentSucceeded(payment.id);
      const after = await membershipRow(id);
      expect(after.startsAt).toEqual(before.startsAt);
      expect(after.endsAt).toEqual(before.endsAt);
      expect(
        await prisma.invoice.count({ where: { customerMembershipId: id } }),
      ).toBe(1);
      expect(mail.sent.filter((x) => x.to === buyer.email)).toHaveLength(1);
    });

    it('is safe to retry with the same Idempotency-Key', async () => {
      const { offerId } = await offer();
      const buyer = await customer();
      const key = randomUUID();
      const first = await buy(buyer.token, offerId, key).expect(201);
      const again = await buy(buyer.token, offerId, key).expect(201);
      expect(again.body.data.id).toBe(first.body.data.id);
      expect(
        await prisma.customerMembership.count({
          where: { customerId: buyer.id },
        }),
      ).toBe(1);
    });

    it('refuses a plan that is not on sale, and needs a customer login and a key', async () => {
      const off = await offer();
      await as(owner)
        .patch(`/v1/admin/company/membership-offers/${off.planId}`)
        .send({ isActive: false })
        .expect(200);
      const ended = await offer();
      await prisma.companyMembershipOffer.update({
        where: { id: ended.offerId },
        data: { terminatedAt: new Date() },
      });
      const buyer = await customer();
      for (const id of [off.offerId, ended.offerId, randomUUID()]) {
        expect((await buy(buyer.token, id).expect(404)).body.code).toBe(
          'NOT_FOUND',
        );
      }
      const rival = await createCompany(
        prisma,
        (await createAccount(prisma, 'SUPER_ADMIN')).id,
      );
      const rivalPlan = await plan();
      const rivalOffer = await prisma.companyMembershipOffer.create({
        data: { companyId: rival.id, planId: rivalPlan.id, price: 100 },
      });
      await prisma.company.update({
        where: { id: rival.id },
        data: { status: 'SUSPENDED' },
      });
      await buy(buyer.token, rivalOffer.id).expect(404); // suspended company

      const { offerId } = await offer();
      await http
        .post('/v1/client/memberships')
        .set('Idempotency-Key', randomUUID())
        .send({ offerId })
        .expect(401);
      await http
        .post('/v1/client/memberships')
        .set({ Authorization: `Bearer ${buyer.token}` })
        .send({ offerId })
        .expect(422);
      await as(owner)
        .post('/v1/client/memberships')
        .send({ offerId })
        .expect(403);
      await as(buyer.token)
        .post('/v1/client/memberships')
        .set('Idempotency-Key', randomUUID())
        .send({ offerId: 'nope' })
        .expect(422);
    });

    it('allows one at a time per company: not while one is active, not while one is being paid', async () => {
      const { offerId } = await offer();
      const other = await offer();
      const buyer = await customer();
      const first = (await buy(buyer.token, offerId).expect(201)).body.data;

      const inProgress = await buy(buyer.token, other.offerId).expect(409);
      expect(inProgress.body.code).toBe('INVALID_STATE_TRANSITION');
      expect(inProgress.body.errors.membershipId).toBe(first.id);

      await settle(buyer.token, first.payment.id).expect(200);
      await drain();
      const active = await buy(buyer.token, other.offerId).expect(409);
      expect(active.body.code).toBe('MEMBERSHIP_ALREADY_ACTIVE');
    });

    it('lets only one of several simultaneous purchases through', async () => {
      const { offerId } = await offer();
      const buyer = await customer();
      const results = await Promise.all(
        Array.from({ length: 6 }, () => buy(buyer.token, offerId)),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      for (const r of results.filter((r) => r.status !== 201))
        expect(r.status).toBe(409);
      expect(
        await prisma.customerMembership.count({
          where: { customerId: buyer.id },
        }),
      ).toBe(1);
    });

    it('lets a customer hold memberships with different companies at once', async () => {
      const { offerId } = await offer();
      const buyer = await customer();
      await buy(buyer.token, offerId).expect(201);
      const rival = await createCompany(
        prisma,
        (await createAccount(prisma, 'SUPER_ADMIN')).id,
      );
      const rivalOffer = await prisma.companyMembershipOffer.create({
        data: { companyId: rival.id, planId: (await plan()).id, price: 5000 },
      });
      await buy(buyer.token, rivalOffer.id).expect(201);
    });

    it('fails the membership when the payment fails, lets the customer try again, and still honours a late success', async () => {
      const { offerId } = await offer();
      const buyer = await customer();
      const first = (await buy(buyer.token, offerId).expect(201)).body.data;
      await settle(buyer.token, first.payment.id, 'failure').expect(200);
      await drain();
      expect(
        (await as(buyer.token).get(`/v1/client/memberships/${first.id}`)).body
          .data.status,
      ).toBe('FAILED');

      const second = (await buy(buyer.token, offerId).expect(201)).body.data;
      expect(second.id).not.toBe(first.id);

      // The first payment succeeds after all: the customer paid, so it counts.
      await settle(buyer.token, first.payment.id, 'success').expect(200);
      await drain();
      expect(
        (await as(buyer.token).get(`/v1/client/memberships/${first.id}`)).body
          .data.status,
      ).toBe('ACTIVE');
    });

    it('gives up on an unpaid attempt after the pending window, so the customer can buy again', async () => {
      const { offerId } = await offer();
      const buyer = await customer();
      const stuck = (await buy(buyer.token, offerId).expect(201)).body.data;
      await prisma.customerMembership.update({
        where: { id: stuck.id },
        data: { createdAt: new Date(Date.now() - 31 * 60_000) },
      });
      await buy(buyer.token, offerId).expect(201);
      expect((await membershipRow(stuck.id)).status).toBe('FAILED');
    });

    it('can be bought again after it ends, and reads as expired meanwhile', async () => {
      const { offerId } = await offer();
      const { buyer, id } = await member(offerId);
      await prisma.customerMembership.update({
        where: { id },
        data: {
          startsAt: new Date(Date.now() - 400 * 86_400_000),
          endsAt: new Date(Date.now() - 86_400_000),
        },
      });
      expect(
        (await as(buyer.token).get(`/v1/client/memberships/${id}`)).body.data
          .status,
      ).toBe('EXPIRED');
      await buy(buyer.token, offerId).expect(201);
    });

    it('starts a free plan at once, with no payment', async () => {
      const { offerId } = await offer(0);
      const buyer = await customer();
      const m = (await buy(buyer.token, offerId).expect(201)).body.data;
      expect(m).toMatchObject({
        status: 'ACTIVE',
        payment: null,
        pricePaid: 0,
      });
      expect(m.endsAt).not.toBeNull();
      await drain();
      expect(
        mail.sent.some(
          (x) => x.to === buyer.email && x.subject.includes('is active'),
        ),
      ).toBe(true);
    });

    it('shows a customer only their own memberships and invoices', async () => {
      const { offerId } = await offer();
      const { buyer, id } = await member(offerId);
      const other = await customer();
      await as(other.token).get(`/v1/client/memberships/${id}`).expect(404);
      await as(other.token)
        .get(`/v1/client/memberships/${id}/invoice`)
        .expect(404);
      expect(
        (await as(other.token).get('/v1/client/memberships')).body.data.items,
      ).toEqual([]);
      await as(buyer.token).get(`/v1/client/memberships/${id}`).expect(200);
    });

    it('has no invoice before it is paid', async () => {
      const { offerId } = await offer();
      const buyer = await customer();
      const m = (await buy(buyer.token, offerId).expect(201)).body.data;
      await as(buyer.token)
        .get(`/v1/client/memberships/${m.id}/invoice`)
        .expect(404);
    });

    it('keeps what was bought when the plan or the price changes later', async () => {
      const { planId, offerId } = await offer(100000, {
        discountBps: 1000,
        durationDays: 100,
      });
      const { id } = await member(offerId);
      await as(admin)
        .patch(`/v1/platform/membership-plans/${planId}`)
        .send({ discountBps: 5000, durationDays: 5 })
        .expect(200);
      await as(owner)
        .put(`/v1/admin/company/membership-offers/${planId}`)
        .send({ price: 1 })
        .expect(200);
      const row = await membershipRow(id);
      expect(row).toMatchObject({
        discountBps: 1000,
        durationDays: 100,
        pricePaid: 100000,
      });
    });

    it('keeps a member’s benefits when the company switches the plan off or leaves it', async () => {
      const { planId, offerId } = await offer();
      const { buyer, id } = await member(offerId);
      await as(owner)
        .patch(`/v1/admin/company/membership-offers/${planId}`)
        .send({ isActive: false })
        .expect(200);
      await prisma.companyMembershipOffer.update({
        where: { id: offerId },
        data: { terminatedAt: new Date() },
      });
      expect(
        (await as(buyer.token).get(`/v1/client/memberships/${id}`)).body.data
          .status,
      ).toBe('ACTIVE');
      const show = await newShow();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      expect(b.membership).toMatchObject({ id });
      expect(b.discountAmount).toBe(applyBps(SEAT_PRICE, 1000));
    });
  });

  describe('the discount when booking', () => {
    it('takes the member’s percentage off each seat, taxes the discounted price, and records the membership', async () => {
      const { offerId } = await offer(100000, {
        discountBps: 1000,
        name: `Gold ${uid()}`,
      });
      const { buyer, id } = await member(offerId);
      const show = await newShow();
      const res = await book(buyer.token, show.id, [
        seats[0]!.id,
        seats[1]!.id,
      ]).expect(201);
      const b = res.body.data;

      const off = applyBps(SEAT_PRICE, 1000);
      const netEach = SEAT_PRICE - off;
      const taxEach = applyBps(netEach, ticketRate);
      expect(b.membership).toMatchObject({ id, discountBps: 1000 });
      expect(b.membership.planName).toMatch(/^Gold /);
      expect(b.seatsSubtotal).toBe(2 * SEAT_PRICE);
      expect(b.discountAmount).toBe(2 * off);
      expect(b.taxAmount).toBe(2 * taxEach);
      expect(b.totalAmount).toBe(2 * netEach + 2 * taxEach);
      expect(b.payment.amount).toBe(b.totalAmount);
      expect(b.seats[0]).toMatchObject({
        unitPrice: SEAT_PRICE,
        discountAmount: off,
        taxAmount: taxEach,
      });

      const row = await prisma.booking.findUniqueOrThrow({
        where: { id: b.id },
      });
      expect(row).toMatchObject({
        customerMembershipId: id,
        discountBps: 1000,
        discountAmount: 2 * off,
      });
    });

    it('applies to seats only, not to food', async () => {
      const { offerId } = await offer(100000, { discountBps: 2000 });
      const { buyer } = await member(offerId);
      const snack = await prisma.foodItem.create({
        data: { companyId: company.id, name: `Snack ${uid()}`, price: 10000 },
      });
      const show = await newShow();
      const res = await http
        .post('/v1/client/bookings')
        .set({ Authorization: `Bearer ${buyer.token}` })
        .set('Idempotency-Key', randomUUID())
        .send({
          showId: show.id,
          seatIds: [seats[0]!.id],
          food: [{ foodItemId: snack.id, quantity: 1, slot: 'PRE_INTERVAL' }],
        })
        .expect(201);
      expect(res.body.data.foodSubtotal).toBe(10000);
      expect(res.body.data.discountAmount).toBe(applyBps(SEAT_PRICE, 2000));
      expect(res.body.data.food[0].unitPrice).toBe(10000);
    });

    it('gives no discount to a non-member, an unpaid, failed, expired or other company’s membership', async () => {
      const show = await newShow();
      const full = async (token: string, seat: number) => {
        const b = (await book(token, show.id, [seats[seat]!.id]).expect(201))
          .body.data;
        expect(b.membership).toBeNull();
        expect(b.discountAmount).toBe(0);
        expect(b.totalAmount).toBe(
          SEAT_PRICE + applyBps(SEAT_PRICE, ticketRate),
        );
      };
      await full((await customer()).token, 0);

      const { offerId } = await offer();
      const pending = await customer();
      await buy(pending.token, offerId).expect(201); // not paid yet
      await full(pending.token, 1);

      const { buyer: expired, id: expiredId } = await member(offerId);
      await prisma.customerMembership.update({
        where: { id: expiredId },
        data: {
          startsAt: new Date(Date.now() - 400 * 86_400_000),
          endsAt: new Date(Date.now() - 1000),
        },
      });
      await full(expired.token, 2);

      // A membership with another company does not help here.
      const rival = await createCompany(
        prisma,
        (await createAccount(prisma, 'SUPER_ADMIN')).id,
      );
      const stranger = await customer();
      const rivalOffer = await prisma.companyMembershipOffer.create({
        data: { companyId: rival.id, planId: (await plan()).id, price: 100 },
      });
      await prisma.customerMembership.create({
        data: {
          customerId: stranger.id,
          companyId: rival.id,
          offerId: rivalOffer.id,
          status: 'ACTIVE',
          startsAt: new Date(Date.now() - 1000),
          endsAt: new Date(Date.now() + 86_400_000),
          durationDays: 30,
          discountBps: 5000,
          pricePaid: 100,
          taxAmount: 0,
          membershipCommissionBps: 0,
        },
      });
      await full(stranger.token, 3);
    });

    it('keeps the discount a booking was made with when the membership changes later', async () => {
      const { offerId } = await offer(100000, { discountBps: 1000 });
      const { buyer, id } = await member(offerId);
      const show = await newShow();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      await prisma.customerMembership.update({
        where: { id },
        data: {
          discountBps: 9000,
          startsAt: new Date(Date.now() - 400 * 86_400_000),
          endsAt: new Date(Date.now() - 1000),
        },
      });
      const again = (
        await as(buyer.token).get(`/v1/client/bookings/${b.id}`).expect(200)
      ).body.data;
      expect(again.discountAmount).toBe(b.discountAmount);
      expect(again.totalAmount).toBe(b.totalAmount);
    });

    it('shows the super admin the commission on the discounted price', async () => {
      const { offerId } = await offer(100000, { discountBps: 1000 });
      const { buyer } = await member(offerId);
      const show = await newShow();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      const row = (
        await as(admin).get(`/v1/platform/bookings/${b.id}`).expect(200)
      ).body.data;
      // Company commission is 10%, on the price after the discount and before tax.
      expect(row.commissionAmount).toBe(0); // not paid yet: nothing earned
      await prisma.booking.update({
        where: { id: b.id },
        data: { status: 'CONFIRMED' },
      });
      const paid = (
        await as(admin).get(`/v1/platform/bookings/${b.id}`).expect(200)
      ).body.data;
      expect(paid.commissionAmount).toBe(
        applyBps(SEAT_PRICE - applyBps(SEAT_PRICE, 1000), 1000),
      );
    });
  });
});
