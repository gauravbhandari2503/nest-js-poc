import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { runSeed } from '../../prisma/seed/run.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { BookingExpiryService } from '../../src/modules/booking/services/booking-expiry.service.js';
import { createAccount, createApp, PASSWORD } from '../auth/helpers.js';
import {
  createCompany,
  createMovie,
  createShow,
  createTestPrisma,
  minutes,
  uid,
} from '../db/helpers.js';

const FAR = new Date('2092-06-10T10:00:00.000Z');
const PRICE = 20000;

describe('booking: seat map and hold (HTTP)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let company: { id: string };
  let screen: { id: string };
  let otherScreen: { id: string };
  let seats: { id: string; label: string }[];
  let otherScreenSeat: { id: string };
  let movie: { id: string };
  let gold: { id: string };
  let showSeq = 0;

  const login = async (email: string): Promise<string> =>
    (await http.post('/v1/auth/login').send({ email, password: PASSWORD })).body
      .data.accessToken;
  const customer = async () => {
    const user = await createAccount(prisma, 'CLIENT');
    const token = await login(user.email);
    return { id: user.id, token };
  };
  const book = (
    token: string,
    showId: string,
    seatIds: string[],
    key: string = randomUUID(),
  ) =>
    http
      .post('/v1/client/bookings')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send({ showId, seatIds });
  const get = (token: string, path: string) =>
    http.get(path).set('Authorization', `Bearer ${token}`);
  /** A fresh show each time keeps tests independent (one customer, one open checkout, per show). */
  const newShow = async (startsAt?: Date) => {
    showSeq += 1;
    const at = startsAt ?? minutes(FAR, showSeq * 200);
    const show = await createShow(
      prisma,
      { company, screen },
      movie.id,
      at,
      minutes(at, 150),
    );
    await prisma.showPrice.create({
      data: { showId: show.id, seatCategoryId: gold.id, price: PRICE },
    });
    return show;
  };
  const heldRows = (showId: string) =>
    prisma.bookingSeat.findMany({
      where: { showId, status: { in: ['HELD', 'SOLD'] } },
    });
  const age = async (bookingId: string) => {
    const past = new Date(Date.now() - 60_000);
    await prisma.booking.update({
      where: { id: bookingId },
      data: { heldUntil: past },
    });
    await prisma.bookingSeat.updateMany({
      where: { bookingId },
      data: { heldUntil: past },
    });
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

    const admin = await createAccount(prisma, 'SUPER_ADMIN');
    company = await createCompany(prisma, admin.id);
    const city = await prisma.city.create({
      data: { name: `City ${uid()}`, state: 'Test State' },
    });
    const theater = await prisma.theater.create({
      data: {
        companyId: company.id,
        cityId: city.id,
        name: 'Theater',
        address: 'Street 1',
        pincode: '400001',
      },
    });
    screen = await prisma.screen.create({
      data: { companyId: company.id, theaterId: theater.id, name: 'Audi 1' },
    });
    otherScreen = await prisma.screen.create({
      data: { companyId: company.id, theaterId: theater.id, name: 'Audi 2' },
    });
    gold = await prisma.seatCategory.create({
      data: { companyId: company.id, name: 'Gold' },
    });
    const made = [];
    for (let n = 1; n <= 12; n++) {
      made.push(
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
    seats = made.map((s) => ({ id: s.id, label: `A${s.seatNumber}` }));
    otherScreenSeat = await prisma.seat.create({
      data: {
        companyId: company.id,
        screenId: otherScreen.id,
        seatCategoryId: gold.id,
        rowLabel: 'A',
        seatNumber: 1,
        colIndex: 1,
      },
    });
    movie = await createMovie(prisma);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('seat map', () => {
    it('lists every seat with its price, and marks held seats', async () => {
      const show = await newShow();
      const before = await http
        .get(`/v1/public/shows/${show.id}/seats`)
        .expect(200);
      expect(before.headers['cache-control']).toBe('no-store');
      expect(before.body.data).toMatchObject({
        showId: show.id,
        bookable: true,
        categories: [{ id: gold.id, price: PRICE }],
      });
      const row = before.body.data.rows[0];
      expect(row.label).toBe('A');
      expect(row.seats).toHaveLength(12);
      expect(row.seats[0]).toMatchObject({
        label: 'A1',
        col: 1,
        price: PRICE,
        status: 'AVAILABLE',
      });

      const buyer = await customer();
      await book(buyer.token, show.id, [seats[0]!.id, seats[2]!.id]).expect(
        201,
      );
      const after = await http
        .get(`/v1/public/shows/${show.id}/seats`)
        .expect(200);
      const status = Object.fromEntries(
        after.body.data.rows[0].seats.map(
          (s: { label: string; status: string }) => [s.label, s.status],
        ),
      );
      expect(status).toMatchObject({
        A1: 'HELD',
        A2: 'AVAILABLE',
        A3: 'HELD',
      });
    });

    it('shows an expired hold as available even before any sweep', async () => {
      const show = await newShow();
      const buyer = await customer();
      const made = await book(buyer.token, show.id, [seats[0]!.id]).expect(201);
      await age(made.body.data.id);
      const map = await http.get(`/v1/public/shows/${show.id}/seats`);
      expect(map.body.data.rows[0].seats[0].status).toBe('AVAILABLE');
    });

    it('is read-only for a cancelled show, and a 404 for an unknown one', async () => {
      const show = await newShow();
      await prisma.show.update({
        where: { id: show.id },
        data: { status: 'CANCELLED' },
      });
      const res = await http
        .get(`/v1/public/shows/${show.id}/seats`)
        .expect(200);
      expect(res.body.data.bookable).toBe(false);
      await http.get(`/v1/public/shows/${randomUUID()}/seats`).expect(404);
    });
  });

  describe('creating a booking', () => {
    it('holds the seats for 10 minutes and snapshots price, tax and commission', async () => {
      const show = await newShow();
      const buyer = await customer();
      const res = await book(buyer.token, show.id, [
        seats[0]!.id,
        seats[1]!.id,
      ]).expect(201);
      const b = res.body.data;

      expect(b.reference).toMatch(/^BMT-[A-HJ-NP-Z2-9]{8}$/);
      expect(b.status).toBe('PENDING');
      const minutesLeft =
        (new Date(b.heldUntil).getTime() - Date.now()) / 60000;
      expect(minutesLeft).toBeGreaterThan(9);
      expect(minutesLeft).toBeLessThanOrEqual(10);
      expect(b.seats.map((s: { label: string }) => s.label)).toEqual([
        'A1',
        'A2',
      ]);
      expect(b.seatsSubtotal).toBe(2 * PRICE);
      expect(b.totalAmount).toBe(
        b.seatsSubtotal - b.discountAmount + b.foodSubtotal + b.taxAmount,
      );
      expect(b.seats[0]).toMatchObject({
        unitPrice: PRICE,
        seatCategoryName: 'Gold',
      });
      expect(
        b.seats.reduce(
          (n: number, s: { taxAmount: number }) => n + s.taxAmount,
          0,
        ),
      ).toBe(b.taxAmount);

      const row = await prisma.booking.findUniqueOrThrow({
        where: { id: b.id },
      });
      expect(row.commissionBps).toBe(1000);
      expect(row.companyId).toBe(company.id);
      expect(row.customerId).toBe(buyer.id);
    });

    it('is safe to retry with the same Idempotency-Key', async () => {
      const show = await newShow();
      const buyer = await customer();
      const key = randomUUID();
      const first = await book(
        buyer.token,
        show.id,
        [seats[0]!.id],
        key,
      ).expect(201);
      const again = await book(buyer.token, show.id, [seats[0]!.id], key);
      expect(again.status).toBe(201);
      expect(again.body.data.id).toBe(first.body.data.id);
      expect(await prisma.booking.count({ where: { showId: show.id } })).toBe(
        1,
      );
    });

    it('requires a customer login and an Idempotency-Key', async () => {
      const show = await newShow();
      await http
        .post('/v1/client/bookings')
        .set('Idempotency-Key', randomUUID())
        .send({ showId: show.id, seatIds: [seats[0]!.id] })
        .expect(401);
      const buyer = await customer();
      await http
        .post('/v1/client/bookings')
        .set('Authorization', `Bearer ${buyer.token}`)
        .send({ showId: show.id, seatIds: [seats[0]!.id] })
        .expect(422);
      const staff = await createAccount(prisma, 'STAFF', {
        companyId: company.id,
        isOwner: true,
      });
      await book(await login(staff.email), show.id, [seats[0]!.id]).expect(403);
    });

    it('rejects 0, 11 or repeated seats and seats of another screen', async () => {
      const show = await newShow();
      const buyer = await customer();
      for (const seatIds of [
        [],
        seats.slice(0, 11).map((s) => s.id),
        [seats[0]!.id, seats[0]!.id],
        ['not-a-uuid'],
      ]) {
        const res = await book(buyer.token, show.id, seatIds).expect(422);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
      const res = await book(buyer.token, show.id, [otherScreenSeat.id]).expect(
        422,
      );
      expect(res.body.errors[0].field).toBe('seatIds');
      expect(await heldRows(show.id)).toHaveLength(0);
    });

    it('allows exactly 10 seats', async () => {
      const show = await newShow();
      const buyer = await customer();
      const res = await book(
        buyer.token,
        show.id,
        seats.slice(0, 10).map((s) => s.id),
      ).expect(201);
      expect(res.body.data.seats).toHaveLength(10);
    });

    it('refuses a started, cancelled or unknown show, and a suspended company', async () => {
      const buyer = await customer();
      const started = await newShow(new Date(Date.now() - 60_000));
      expect(
        (await book(buyer.token, started.id, [seats[0]!.id]).expect(409)).body
          .code,
      ).toBe('SHOW_NOT_BOOKABLE');

      const cancelled = await newShow();
      await prisma.show.update({
        where: { id: cancelled.id },
        data: { status: 'CANCELLED' },
      });
      expect(
        (await book(buyer.token, cancelled.id, [seats[0]!.id]).expect(409)).body
          .code,
      ).toBe('SHOW_NOT_BOOKABLE');

      await book(buyer.token, randomUUID(), [seats[0]!.id]).expect(404);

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
      const sScreen = await prisma.screen.create({
        data: { companyId: other.id, theaterId: theater.id, name: 'S' },
      });
      const cat = await prisma.seatCategory.create({
        data: { companyId: other.id, name: 'Gold' },
      });
      const seat = await prisma.seat.create({
        data: {
          companyId: other.id,
          screenId: sScreen.id,
          seatCategoryId: cat.id,
          rowLabel: 'A',
          seatNumber: 1,
          colIndex: 1,
        },
      });
      const suspendedShow = await createShow(
        prisma,
        { company: other, screen: sScreen },
        movie.id,
        minutes(FAR, 5000),
        minutes(FAR, 5150),
      );
      await prisma.showPrice.create({
        data: { showId: suspendedShow.id, seatCategoryId: cat.id, price: 100 },
      });
      await prisma.company.update({
        where: { id: other.id },
        data: { status: 'SUSPENDED' },
      });
      await book(buyer.token, suspendedShow.id, [seat.id]).expect(404);
    });

    it('refuses a second open checkout for the same show, naming the first', async () => {
      const show = await newShow();
      const buyer = await customer();
      const first = await book(buyer.token, show.id, [seats[0]!.id]).expect(
        201,
      );
      const second = await book(buyer.token, show.id, [seats[1]!.id]).expect(
        409,
      );
      expect(second.body.code).toBe('OPEN_CHECKOUT_EXISTS');
      expect(second.body.errors.bookingId).toBe(first.body.data.id);
      // Other shows are unaffected.
      const other = await newShow();
      await book(buyer.token, other.id, [seats[1]!.id]).expect(201);
    });
  });

  describe('races', () => {
    it('gives one seat to exactly one of many simultaneous customers', async () => {
      const show = await newShow();
      const buyers = await Promise.all(Array.from({ length: 12 }, customer));
      const results = await Promise.all(
        buyers.map((b) => book(b.token, show.id, [seats[5]!.id])),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(11);
      for (const r of results.filter((r) => r.status === 409)) {
        expect(r.body.code).toBe('SEAT_UNAVAILABLE');
        expect(r.body.errors.seatIds).toEqual([seats[5]!.id]);
      }
      expect(await heldRows(show.id)).toHaveLength(1);
      // The losers left no booking behind.
      expect(await prisma.booking.count({ where: { showId: show.id } })).toBe(
        1,
      );
    });

    it('never double-sells when overlapping groups of seats collide', async () => {
      const show = await newShow();
      const buyers = await Promise.all(Array.from({ length: 6 }, customer));
      // Group i takes seats i..i+3, so neighbours overlap; every order is ascending
      // here, so also reverse the request order of half of them.
      const results = await Promise.all(
        buyers.map((b, i) => {
          const ids = seats.slice(i, i + 4).map((s) => s.id);
          return book(b.token, show.id, i % 2 ? ids.reverse() : ids);
        }),
      );
      expect(results.every((r) => r.status === 201 || r.status === 409)).toBe(
        true,
      );
      expect(results.some((r) => r.status === 201)).toBe(true);

      const held = await heldRows(show.id);
      expect(new Set(held.map((h) => h.seatId)).size).toBe(held.length);
      const winners = results.filter((r) => r.status === 201);
      expect(held).toHaveLength(winners.length * 4);
    });

    it('lets one customer open only one checkout when two race', async () => {
      const show = await newShow();
      const buyer = await customer();
      const results = await Promise.all([
        book(buyer.token, show.id, [seats[0]!.id]),
        book(buyer.token, show.id, [seats[1]!.id]),
        book(buyer.token, show.id, [seats[2]!.id]),
      ]);
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      for (const r of results.filter((r) => r.status !== 201)) {
        expect(r.status).toBe(409);
        expect(r.body.code).toBe('OPEN_CHECKOUT_EXISTS');
      }
      expect(await prisma.booking.count({ where: { showId: show.id } })).toBe(
        1,
      );
    });
  });

  describe('hold expiry', () => {
    it('lets someone else take a seat whose hold ran out, without any sweeper', async () => {
      const show = await newShow();
      const first = await customer();
      const second = await customer();
      const held = await book(first.token, show.id, [seats[0]!.id]).expect(201);
      await book(second.token, show.id, [seats[0]!.id]).expect(409);

      await age(held.body.data.id);
      await book(second.token, show.id, [seats[0]!.id]).expect(201);

      const old = await get(
        first.token,
        `/v1/client/bookings/${held.body.data.id}`,
      );
      expect(old.body.data.status).toBe('EXPIRED');
      const rows = await prisma.bookingSeat.findMany({
        where: { bookingId: held.body.data.id },
      });
      expect(rows.map((r) => r.status)).toEqual(['RELEASED']);
      expect(await heldRows(show.id)).toHaveLength(1);
    });

    it('lets a customer book again after their own hold ran out', async () => {
      const show = await newShow();
      const buyer = await customer();
      const first = await book(buyer.token, show.id, [seats[0]!.id]).expect(
        201,
      );
      await age(first.body.data.id);
      const again = await book(buyer.token, show.id, [seats[1]!.id]).expect(
        201,
      );
      expect(again.body.data.id).not.toBe(first.body.data.id);
    });

    it('the sweep expires overdue holds and leaves live and paid ones alone', async () => {
      const show = await newShow();
      const [a, b, c] = await Promise.all([customer(), customer(), customer()]);
      const overdue = await book(a.token, show.id, [seats[0]!.id]).expect(201);
      const live = await book(b.token, show.id, [seats[1]!.id]).expect(201);
      const paid = await book(c.token, show.id, [seats[2]!.id]).expect(201);
      // Paid: confirmed and sold, with an old deadline that must no longer matter.
      await prisma.booking.update({
        where: { id: paid.body.data.id },
        data: { status: 'CONFIRMED', heldUntil: new Date(Date.now() - 60_000) },
      });
      await prisma.bookingSeat.updateMany({
        where: { bookingId: paid.body.data.id },
        data: { status: 'SOLD' },
      });
      await age(overdue.body.data.id);

      await app.get(BookingExpiryService).sweep();

      const state = async (id: string) => ({
        booking: (await prisma.booking.findUniqueOrThrow({ where: { id } }))
          .status,
        seats: (
          await prisma.bookingSeat.findMany({ where: { bookingId: id } })
        ).map((s) => s.status),
      });
      expect(await state(overdue.body.data.id)).toEqual({
        booking: 'EXPIRED',
        seats: ['RELEASED'],
      });
      expect(await state(live.body.data.id)).toEqual({
        booking: 'PENDING',
        seats: ['HELD'],
      });
      expect(await state(paid.body.data.id)).toEqual({
        booking: 'CONFIRMED',
        seats: ['SOLD'],
      });
    });
  });

  describe('my bookings and giving one up', () => {
    it('shows a customer only their own bookings', async () => {
      const show = await newShow();
      const mine = await customer();
      const theirs = await customer();
      const made = await book(mine.token, show.id, [seats[0]!.id]).expect(201);
      await book(theirs.token, show.id, [seats[1]!.id]).expect(201);

      const list = await get(mine.token, '/v1/client/bookings').expect(200);
      expect(list.body.data.items.map((b: { id: string }) => b.id)).toEqual([
        made.body.data.id,
      ]);
      await get(mine.token, `/v1/client/bookings/${made.body.data.id}`).expect(
        200,
      );
      await get(
        theirs.token,
        `/v1/client/bookings/${made.body.data.id}`,
      ).expect(404);
    });

    it('frees the seats at once when the customer cancels an unpaid booking', async () => {
      const show = await newShow();
      const first = await customer();
      const second = await customer();
      const made = await book(first.token, show.id, [seats[0]!.id]).expect(201);
      const id = made.body.data.id;

      await http
        .post(`/v1/client/bookings/${id}/cancellation`)
        .set('Authorization', `Bearer ${second.token}`)
        .expect(404);
      const done = await http
        .post(`/v1/client/bookings/${id}/cancellation`)
        .set('Authorization', `Bearer ${first.token}`)
        .expect(200);
      expect(done.body.data.status).toBe('CANCELLED');
      expect(done.body.data.seats).toEqual([]);

      await book(second.token, show.id, [seats[0]!.id]).expect(201);
      const again = await http
        .post(`/v1/client/bookings/${id}/cancellation`)
        .set('Authorization', `Bearer ${first.token}`)
        .expect(409);
      expect(again.body.code).toBe('INVALID_STATE_TRANSITION');
    });

    it('answers BOOKING_EXPIRED to cancelling a hold that already ran out', async () => {
      const show = await newShow();
      const buyer = await customer();
      const made = await book(buyer.token, show.id, [seats[0]!.id]).expect(201);
      await age(made.body.data.id);
      const res = await http
        .post(`/v1/client/bookings/${made.body.data.id}/cancellation`)
        .set('Authorization', `Bearer ${buyer.token}`)
        .expect(409);
      expect(res.body.code).toBe('BOOKING_EXPIRED');
    });
  });
});
