import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { runSeed } from '../../prisma/seed/run.js';
import { applyBps } from '../../src/common/utils/money/index.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { OutboxHandlerRegistry } from '../../src/infra/outbox/outbox-handler.registry.js';
import { PaymentOutcomeHandler } from '../../src/modules/booking/jobs/payment-outcome.handler.js';
import { BookingConfirmationService } from '../../src/modules/booking/services/booking-confirmation.service.js';
import { MockPaymentGateway } from '../../src/modules/payments/gateway/mock-payment-gateway.js';
import { createAccount, createApp, PASSWORD } from '../auth/helpers.js';
import {
  createCompany,
  createMovie,
  createShow,
  createTestPrisma,
  minutes,
  uid,
} from '../db/helpers.js';

const FAR = new Date('2096-06-10T10:00:00.000Z');

describe('food: menu and ordering (HTTP)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let gateway: MockPaymentGateway;
  let company: { id: string };
  let theaterA: { id: string };
  let theaterB: { id: string };
  let screenA: { id: string };
  let seats: { id: string }[];
  let movie: { id: string };
  let gold: { id: string };
  let owner: string;
  let showSeq = 0;
  let foodRate = 0;

  const login = async (email: string): Promise<string> =>
    (await http.post('/v1/auth/login').send({ email, password: PASSWORD })).body
      .data.accessToken;
  const as = (token: string) => ({
    get: (u: string) => http.get(u).set({ Authorization: `Bearer ${token}` }),
    post: (u: string) => http.post(u).set({ Authorization: `Bearer ${token}` }),
    patch: (u: string) =>
      http.patch(u).set({ Authorization: `Bearer ${token}` }),
    delete: (u: string) =>
      http.delete(u).set({ Authorization: `Bearer ${token}` }),
  });
  const o = () => as(owner);
  const customer = async () => {
    const user = await createAccount(prisma, 'CLIENT');
    return { id: user.id, token: await login(user.email) };
  };
  const item = async (body: Record<string, unknown>) =>
    (await o().post('/v1/admin/food-items').send(body).expect(201)).body
      .data as {
      id: string;
      name: string;
      price: number;
    };
  const nm = (label: string) => `${label} ${uid()}`;
  const newShow = async () => {
    showSeq += 1;
    const at = minutes(FAR, showSeq * 200);
    const show = await createShow(
      prisma,
      { company, screen: screenA },
      movie.id,
      at,
      minutes(at, 150),
    );
    await prisma.showPrice.create({
      data: { showId: show.id, seatCategoryId: gold.id, price: 20000 },
    });
    return show;
  };
  const book = (token: string, showId: string, body: Record<string, unknown>) =>
    http
      .post('/v1/client/bookings')
      .set({ Authorization: `Bearer ${token}` })
      .set('Idempotency-Key', randomUUID())
      .send({ showId, ...body });

  beforeAll(async () => {
    prisma = createTestPrisma();
    await runSeed(prisma, {
      adminEmail: process.env['SEED_ADMIN_EMAIL']!,
      adminPassword: process.env['SEED_ADMIN_PASSWORD']!,
    });
    ({ app } = await createApp());
    await app.listen(0);
    http = request(app.getHttpServer());
    gateway = app.get(MockPaymentGateway);

    const admin = await createAccount(prisma, 'SUPER_ADMIN');
    company = await createCompany(prisma, admin.id);
    const city = await prisma.city.create({
      data: { name: `City ${uid()}`, state: 'Test State' },
    });
    const mkTheater = (name: string) =>
      prisma.theater.create({
        data: {
          companyId: company.id,
          cityId: city.id,
          name,
          address: 'x',
          pincode: '400001',
        },
      });
    theaterA = await mkTheater('Theater A');
    theaterB = await mkTheater('Theater B');
    screenA = await prisma.screen.create({
      data: { companyId: company.id, theaterId: theaterA.id, name: 'Audi 1' },
    });
    gold = await prisma.seatCategory.create({
      data: { companyId: company.id, name: 'Gold' },
    });
    seats = [];
    for (let n = 1; n <= 6; n++) {
      seats.push(
        await prisma.seat.create({
          data: {
            companyId: company.id,
            screenId: screenA.id,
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
    const rate = await prisma.taxRate.findFirst({
      where: { itemType: 'FOOD', effectiveFrom: { lte: new Date() } },
      orderBy: { effectiveFrom: 'desc' },
    });
    foodRate = rate?.rateBps ?? 0;
  });

  afterAll(async () => {
    // Leave no pending outbox rows behind: the test database is shared.
    const bookings = await prisma.booking.findMany({
      where: { companyId: company.id },
      select: { id: true },
    });
    const payments = await prisma.payment.findMany({
      where: { bookingId: { in: bookings.map((b) => b.id) } },
      select: { id: true },
    });
    await prisma.outboxEvent.updateMany({
      where: {
        processedAt: null,
        aggregateId: { in: [...bookings, ...payments].map((r) => r.id) },
      },
      data: { processedAt: new Date() },
    });
    await app.close();
    await prisma.$disconnect();
  });

  describe('managing the menu', () => {
    it('adds items sold everywhere or at one theater, and lists them by name', async () => {
      const everywhere = await item({ name: nm('Popcorn'), price: 25000 });
      const onlyB = await item({
        name: nm('Nachos'),
        price: 18000,
        theaterId: theaterB.id,
      });
      expect(everywhere).toMatchObject({
        price: 25000,
        theater: null,
        isAvailable: true,
      });
      expect(
        (await o().get(`/v1/admin/food-items/${onlyB.id}`).expect(200)).body
          .data.theater,
      ).toEqual({
        id: theaterB.id,
        name: 'Theater B',
      });

      const list = await o().get('/v1/admin/food-items?limit=100').expect(200);
      await item({ name: nm('Water'), price: 2000 });
      // Items come back in a stable order: paging through them never repeats or skips one.
      const firstPage = await o()
        .get('/v1/admin/food-items?limit=2')
        .expect(200);
      const secondPage = await o()
        .get(
          `/v1/admin/food-items?limit=2&cursor=${firstPage.body.data.page.nextCursor}`,
        )
        .expect(200);
      const seen = [
        ...firstPage.body.data.items,
        ...secondPage.body.data.items,
      ].map((i: { id: string }) => i.id);
      expect(new Set(seen).size).toBe(seen.length);
      expect(list.body.data.items.map((i: { id: string }) => i.id)).toEqual(
        expect.arrayContaining([everywhere.id, onlyB.id]),
      );

      // At theater A: the company-wide item only. At theater B: both.
      const atA = await o()
        .get(`/v1/admin/food-items?theaterId=${theaterA.id}`)
        .expect(200);
      const idsA = atA.body.data.items.map((i: { id: string }) => i.id);
      expect(idsA).toContain(everywhere.id);
      expect(idsA).not.toContain(onlyB.id);
      const found = await o()
        .get(
          `/v1/admin/food-items?q=${encodeURIComponent(onlyB.name.slice(0, 8))}`,
        )
        .expect(200);
      expect(found.body.data.items.map((i: { id: string }) => i.id)).toContain(
        onlyB.id,
      );
    });

    it('refuses bad input and a theater that is not the company’s', async () => {
      const bad = [
        { name: '', price: 100 },
        { name: 'x'.repeat(81), price: 100 },
        { name: nm('A'), price: -1 },
        { name: nm('A'), price: 1.5 },
        { name: nm('A'), price: 10_000_001 },
        { name: nm('A'), price: 100, theaterId: 'nope' },
        { price: 100 },
      ];
      for (const body of bad)
        await o().post('/v1/admin/food-items').send(body).expect(422);

      const other = await createCompany(
        prisma,
        (await createAccount(prisma, 'SUPER_ADMIN')).id,
      );
      const foreign = await prisma.theater.create({
        data: {
          companyId: other.id,
          cityId: (await prisma.city.findFirstOrThrow()).id,
          name: 'Foreign',
          address: 'x',
          pincode: '400001',
        },
      });
      const res = await o()
        .post('/v1/admin/food-items')
        .send({ name: nm('A'), price: 100, theaterId: foreign.id })
        .expect(422);
      expect(res.body.errors[0].field).toBe('theaterId');
      await o()
        .post('/v1/admin/food-items')
        .send({ name: nm('A'), price: 100, theaterId: randomUUID() })
        .expect(422);
    });

    it('keeps names unique per scope, ignoring case, even when created together', async () => {
      const name = nm('Samosa');
      await item({ name, price: 100 });
      const dup = await o()
        .post('/v1/admin/food-items')
        .send({ name: name.toUpperCase(), price: 200 })
        .expect(409);
      expect(dup.body.code).toBe('FOOD_ITEM_EXISTS');
      // Another scope is fine.
      await item({ name, price: 100, theaterId: theaterA.id });
      await item({ name, price: 100, theaterId: theaterB.id });

      const racing = nm('Racing');
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          o().post('/v1/admin/food-items').send({ name: racing, price: 100 }),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      for (const r of results.filter((r) => r.status !== 201)) {
        expect(r.status).toBe(409);
        expect(r.body.code).toBe('FOOD_ITEM_EXISTS');
      }
    });

    it('edits the price, name, availability and scope, and audits it', async () => {
      const created = await item({ name: nm('Cola'), price: 10000 });
      const res = await o()
        .patch(`/v1/admin/food-items/${created.id}`)
        .send({ price: 12000, isAvailable: false, theaterId: theaterA.id })
        .expect(200);
      expect(res.body.data).toMatchObject({
        price: 12000,
        isAvailable: false,
        theater: { id: theaterA.id },
      });
      const back = await o()
        .patch(`/v1/admin/food-items/${created.id}`)
        .send({ theaterId: null })
        .expect(200);
      expect(back.body.data.theater).toBeNull();
      await o()
        .patch(`/v1/admin/food-items/${created.id}`)
        .send({})
        .expect(422);

      const audits = await prisma.auditLog.findMany({
        where: { entityId: created.id, action: 'food_item.updated' },
      });
      expect(audits).toHaveLength(2);
      // Saving the same values again writes nothing.
      await o()
        .patch(`/v1/admin/food-items/${created.id}`)
        .send({ price: 12000 })
        .expect(200);
      expect(
        await prisma.auditLog.count({
          where: { entityId: created.id, action: 'food_item.updated' },
        }),
      ).toBe(2);

      const other = await item({ name: nm('Taken'), price: 1 });
      const clash = await o()
        .patch(`/v1/admin/food-items/${created.id}`)
        .send({ name: other.name.toLowerCase() })
        .expect(409);
      expect(clash.body.code).toBe('FOOD_ITEM_EXISTS');
    });

    it('removes an item, hides it, and lets its name be used again', async () => {
      const created = await item({ name: nm('Gone'), price: 500 });
      await o().delete(`/v1/admin/food-items/${created.id}`).expect(204);
      await o().get(`/v1/admin/food-items/${created.id}`).expect(404);
      await o().delete(`/v1/admin/food-items/${created.id}`).expect(404);
      const ids = (
        await o().get('/v1/admin/food-items?limit=100').expect(200)
      ).body.data.items.map((i: { id: string }) => i.id);
      expect(ids).not.toContain(created.id);
      await item({ name: created.name, price: 700 });
    });

    it('lets read-only staff see their theaters’ items, and nothing else', async () => {
      const everywhere = await item({ name: nm('Everywhere'), price: 100 });
      const atA = await item({
        name: nm('AtA'),
        price: 100,
        theaterId: theaterA.id,
      });
      const atB = await item({
        name: nm('AtB'),
        price: 100,
        theaterId: theaterB.id,
      });
      const staff = await createAccount(prisma, 'STAFF', {
        companyId: company.id,
        roleName: 'MAINTENANCE_STAFF',
      });
      const token = await login(staff.email);

      // Not assigned to any theater: only the company-wide items.
      let ids = (
        await as(token).get('/v1/admin/food-items?limit=100').expect(200)
      ).body.data.items.map((i: { id: string }) => i.id);
      expect(ids).toContain(everywhere.id);
      expect(ids).not.toContain(atA.id);
      await as(token).get(`/v1/admin/food-items/${atA.id}`).expect(404);

      const member = await prisma.companyStaff.findFirstOrThrow({
        where: { userId: staff.id },
      });
      await prisma.staffTheater.create({
        data: { staffId: member.id, theaterId: theaterA.id },
      });
      ids = (
        await as(token).get('/v1/admin/food-items?limit=100').expect(200)
      ).body.data.items.map((i: { id: string }) => i.id);
      expect(ids).toEqual(expect.arrayContaining([everywhere.id, atA.id]));
      expect(ids).not.toContain(atB.id);
      await as(token).get(`/v1/admin/food-items/${atA.id}`).expect(200);

      // Reading is all they may do.
      await as(token)
        .post('/v1/admin/food-items')
        .send({ name: nm('No'), price: 1 })
        .expect(403);
      await as(token)
        .patch(`/v1/admin/food-items/${atA.id}`)
        .send({ price: 1 })
        .expect(403);
      await as(token).delete(`/v1/admin/food-items/${atA.id}`).expect(403);
    });

    it('keeps companies apart, and needs a staff login', async () => {
      const mine = await item({ name: nm('Mine'), price: 100 });
      const rival = await createCompany(
        prisma,
        (await createAccount(prisma, 'SUPER_ADMIN')).id,
      );
      const rivalToken = await login(
        (
          await createAccount(prisma, 'STAFF', {
            companyId: rival.id,
            isOwner: true,
          })
        ).email,
      );
      await as(rivalToken).get(`/v1/admin/food-items/${mine.id}`).expect(404);
      await as(rivalToken)
        .patch(`/v1/admin/food-items/${mine.id}`)
        .send({ price: 1 })
        .expect(404);
      await as(rivalToken)
        .delete(`/v1/admin/food-items/${mine.id}`)
        .expect(404);
      expect(
        (
          await as(rivalToken).get('/v1/admin/food-items').expect(200)
        ).body.data.items.map((i: { id: string }) => i.id),
      ).not.toContain(mine.id);

      const buyer = await customer();
      await as(buyer.token).get('/v1/admin/food-items').expect(403);
      await http.get('/v1/admin/food-items').expect(401);
    });
  });

  describe('the menu a customer sees at a show', () => {
    it('lists what is on sale at that theater, by name, with the delivery slots', async () => {
      const show = await newShow(); // at theater A
      const here = await item({
        name: nm('A-Here'),
        price: 5000,
        theaterId: theaterA.id,
      });
      const everywhere = await item({ name: nm('A-All'), price: 6000 });
      const elsewhere = await item({
        name: nm('A-There'),
        price: 7000,
        theaterId: theaterB.id,
      });
      const off = await item({ name: nm('A-Off'), price: 8000 });
      await o()
        .patch(`/v1/admin/food-items/${off.id}`)
        .send({ isAvailable: false })
        .expect(200);
      const removed = await item({ name: nm('A-Removed'), price: 9000 });
      await o().delete(`/v1/admin/food-items/${removed.id}`).expect(204);

      const res = await http
        .get(`/v1/public/shows/${show.id}/food`)
        .expect(200);
      expect(res.headers['cache-control']).toBe('public, max-age=30');
      expect(res.body.data.showId).toBe(show.id);
      expect(res.body.data.slots).toEqual(['PRE_INTERVAL', 'POST_INTERVAL']);
      const ids = res.body.data.items.map((i: { id: string }) => i.id);
      expect(ids).toEqual(expect.arrayContaining([here.id, everywhere.id]));
      for (const gone of [elsewhere.id, off.id, removed.id])
        expect(ids).not.toContain(gone);
      expect(
        res.body.data.items.find((i: { id: string }) => i.id === here.id),
      ).toEqual({
        id: here.id,
        name: here.name,
        price: 5000,
      });
      await http.get(`/v1/public/shows/${randomUUID()}/food`).expect(404);
    });

    it('disappears with a suspended company', async () => {
      const admin = await createAccount(prisma, 'SUPER_ADMIN');
      const other = await createCompany(prisma, admin.id);
      const theater = await prisma.theater.create({
        data: {
          companyId: other.id,
          cityId: (await prisma.city.findFirstOrThrow()).id,
          name: 'T',
          address: 'x',
          pincode: '400001',
        },
      });
      const screen = await prisma.screen.create({
        data: { companyId: other.id, theaterId: theater.id, name: 'S' },
      });
      const show = await createShow(
        prisma,
        { company: other, screen },
        movie.id,
        minutes(FAR, 99_000),
        minutes(FAR, 99_150),
      );
      await http.get(`/v1/public/shows/${show.id}/food`).expect(200);
      await prisma.company.update({
        where: { id: other.id },
        data: { status: 'SUSPENDED' },
      });
      await http.get(`/v1/public/shows/${show.id}/food`).expect(404);
    });
  });

  describe('ordering food with a booking', () => {
    it('prices it with food tax, copies name and price onto the booking, and charges the total', async () => {
      const show = await newShow();
      const popcorn = await item({ name: nm('Popcorn'), price: 25000 });
      const cola = await item({
        name: nm('Cola'),
        price: 10000,
        theaterId: theaterA.id,
      });
      const buyer = await customer();
      const res = await book(buyer.token, show.id, {
        seatIds: [seats[0]!.id],
        food: [
          { foodItemId: popcorn.id, quantity: 2, slot: 'PRE_INTERVAL' },
          { foodItemId: cola.id, quantity: 1, slot: 'POST_INTERVAL' },
        ],
      }).expect(201);
      const b = res.body.data;

      const popcornTax = applyBps(2 * 25000, foodRate);
      const colaTax = applyBps(10000, foodRate);
      expect(b.foodSubtotal).toBe(60000);
      expect(b.food).toEqual([
        {
          foodItemId: popcorn.id,
          name: popcorn.name,
          quantity: 2,
          unitPrice: 25000,
          slot: 'PRE_INTERVAL',
          taxAmount: popcornTax,
        },
        {
          foodItemId: cola.id,
          name: cola.name,
          quantity: 1,
          unitPrice: 10000,
          slot: 'POST_INTERVAL',
          taxAmount: colaTax,
        },
      ]);
      const seatTax = b.seats[0].taxAmount;
      expect(b.taxAmount).toBe(seatTax + popcornTax + colaTax);
      expect(b.totalAmount).toBe(20000 + 60000 + b.taxAmount);
      expect(b.payment.amount).toBe(b.totalAmount);

      const rows = await prisma.bookingFoodLine.findMany({
        where: { bookingId: b.id },
      });
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.taxRateBps === foodRate)).toBe(true);
    });

    it('prices the same item per slot as separate lines', async () => {
      const show = await newShow();
      const tea = await item({ name: nm('Tea'), price: 3333 });
      const buyer = await customer();
      const res = await book(buyer.token, show.id, {
        seatIds: [seats[0]!.id],
        food: [
          { foodItemId: tea.id, quantity: 3, slot: 'PRE_INTERVAL' },
          { foodItemId: tea.id, quantity: 1, slot: 'POST_INTERVAL' },
        ],
      }).expect(201);
      const lines = res.body.data.food;
      expect(lines).toHaveLength(2);
      expect(lines.map((l: { taxAmount: number }) => l.taxAmount)).toEqual([
        applyBps(3 * 3333, foodRate),
        applyBps(3333, foodRate),
      ]);
    });

    it('books with no food as before', async () => {
      const show = await newShow();
      const buyer = await customer();
      const res = await book(buyer.token, show.id, {
        seatIds: [seats[0]!.id],
      }).expect(201);
      expect(res.body.data).toMatchObject({ food: [], foodSubtotal: 0 });
      const withEmpty = await book((await customer()).token, show.id, {
        seatIds: [seats[1]!.id],
        food: [],
      }).expect(201);
      expect(withEmpty.body.data.food).toEqual([]);
    });

    it('refuses food that is not on the menu of this theater, and bad lines', async () => {
      const show = await newShow(); // theater A
      const buyer = await customer();
      const ok = await item({ name: nm('Fine'), price: 100 });
      const elsewhere = await item({
        name: nm('There'),
        price: 100,
        theaterId: theaterB.id,
      });
      const off = await item({ name: nm('Off'), price: 100 });
      await o()
        .patch(`/v1/admin/food-items/${off.id}`)
        .send({ isAvailable: false })
        .expect(200);
      const removed = await item({ name: nm('Removed'), price: 100 });
      await o().delete(`/v1/admin/food-items/${removed.id}`).expect(204);
      const rival = await createCompany(
        prisma,
        (await createAccount(prisma, 'SUPER_ADMIN')).id,
      );
      const foreign = await prisma.foodItem.create({
        data: { companyId: rival.id, name: 'Foreign', price: 100 },
      });

      for (const bad of [
        elsewhere.id,
        off.id,
        removed.id,
        foreign.id,
        randomUUID(),
      ]) {
        const res = await book(buyer.token, show.id, {
          seatIds: [seats[0]!.id],
          food: [
            { foodItemId: ok.id, quantity: 1, slot: 'PRE_INTERVAL' },
            { foodItemId: bad, quantity: 1, slot: 'PRE_INTERVAL' },
          ],
        }).expect(422);
        expect(res.body.errors[0].field).toBe('food.1.foodItemId');
      }

      const lines = (food: unknown) =>
        book(buyer.token, show.id, { seatIds: [seats[0]!.id], food }).expect(
          422,
        );
      await lines([{ foodItemId: ok.id, quantity: 0, slot: 'PRE_INTERVAL' }]);
      await lines([{ foodItemId: ok.id, quantity: 21, slot: 'PRE_INTERVAL' }]);
      await lines([{ foodItemId: ok.id, quantity: 1.5, slot: 'PRE_INTERVAL' }]);
      await lines([{ foodItemId: ok.id, quantity: 1, slot: 'DURING' }]);
      await lines([{ foodItemId: 'nope', quantity: 1, slot: 'PRE_INTERVAL' }]);
      await lines([
        { foodItemId: ok.id, quantity: 1, slot: 'PRE_INTERVAL' },
        { foodItemId: ok.id, quantity: 2, slot: 'PRE_INTERVAL' },
      ]);
      await lines(
        Array.from({ length: 21 }, (_, i) => ({
          foodItemId: randomUUID(),
          quantity: 1,
          slot: i % 2 ? 'PRE_INTERVAL' : 'POST_INTERVAL',
        })),
      );
      await lines('popcorn');
      // Nothing was held by any of the refusals.
      expect(
        await prisma.booking.count({ where: { customerId: buyer.id } }),
      ).toBe(0);
    });

    it('keeps the booking as it was when the menu changes afterwards', async () => {
      const show = await newShow();
      const snack = await item({ name: nm('Snack'), price: 4000 });
      const buyer = await customer();
      const b = (
        await book(buyer.token, show.id, {
          seatIds: [seats[0]!.id],
          food: [{ foodItemId: snack.id, quantity: 2, slot: 'PRE_INTERVAL' }],
        }).expect(201)
      ).body.data;

      await o()
        .patch(`/v1/admin/food-items/${snack.id}`)
        .send({ price: 9999, name: nm('Renamed') })
        .expect(200);
      await o().delete(`/v1/admin/food-items/${snack.id}`).expect(204);

      const again = (
        await as(buyer.token).get(`/v1/client/bookings/${b.id}`).expect(200)
      ).body.data;
      expect(again.food).toEqual(b.food);
      expect(again.food[0]).toMatchObject({
        name: snack.name,
        unitPrice: 4000,
        quantity: 2,
      });
      expect(again.totalAmount).toBe(b.totalAmount);
    });

    it('shows the theater what to bring, on the booking list, the ticket and the gate scan, and the customer the invoice', async () => {
      const show = await newShow();
      const snack = await item({ name: nm('Combo'), price: 15000 });
      const buyer = await customer();
      const b = (
        await book(buyer.token, show.id, {
          seatIds: [seats[0]!.id],
          food: [{ foodItemId: snack.id, quantity: 2, slot: 'POST_INTERVAL' }],
        }).expect(201)
      ).body.data;

      // Pay, and run the worker's confirmation by hand.
      const event = gateway.signedEvent({
        providerRef: b.payment.orderId,
        amount: b.payment.amount,
        outcome: 'success',
      });
      await http
        .post('/v1/webhooks/payments/mock')
        .set('content-type', 'application/json')
        .set('x-signature', event.signature)
        .set('x-timestamp', event.timestamp)
        .send(event.rawBody)
        .expect(200);
      await new PaymentOutcomeHandler(
        new OutboxHandlerRegistry(),
        app.get(BookingConfirmationService),
      ).handle({
        id: 'x',
        type: 'payment.succeeded',
        aggregateId: b.payment.id,
        data: { paymentId: b.payment.id },
        attempts: 0,
      });

      const food = [{ name: snack.name, quantity: 2, slot: 'POST_INTERVAL' }];
      const staff = await o().get(`/v1/admin/bookings/${b.id}`).expect(200);
      expect(staff.body.data.food).toEqual(food);
      expect(JSON.stringify(staff.body.data.food)).not.toMatch(/price|tax/i);

      const ticket = (
        await as(buyer.token)
          .get(`/v1/client/bookings/${b.id}/ticket`)
          .expect(200)
      ).body.data;
      expect(ticket.booking.food).toEqual(food);
      const scan = await o()
        .post('/v1/admin/tickets/verify')
        .send({ qrPayload: ticket.qrPayload })
        .expect(200);
      expect(scan.body.data.booking.food).toEqual(food);

      const invoice = (
        await as(buyer.token)
          .get(`/v1/client/bookings/${b.id}/invoice`)
          .expect(200)
      ).body.data;
      expect(invoice.foodLines).toEqual([
        {
          name: snack.name,
          quantity: 2,
          slot: 'POST_INTERVAL',
          unitPrice: 15000,
          taxAmount: applyBps(30000, foodRate),
        },
      ]);
      expect(invoice.foodSubtotal).toBe(30000);
    });
  });
});
