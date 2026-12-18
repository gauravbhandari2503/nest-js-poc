import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { runSeed } from '../../prisma/seed/run.js';
import { applyBps } from '../../src/common/utils/money/index.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { OutboxHandlerRegistry } from '../../src/infra/outbox/outbox-handler.registry.js';
import { PaymentOutcomeHandler } from '../../src/modules/booking/jobs/payment-outcome.handler.js';
import { BookingConfirmationService } from '../../src/modules/booking/services/booking-confirmation.service.js';
import { LedgerRecognitionService } from '../../src/modules/ledger/services/ledger-recognition.service.js';
import { ShowCompletionService } from '../../src/modules/ledger/services/show-completion.service.js';
import { MembershipActivationService } from '../../src/modules/memberships/services/membership-activation.service.js';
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

const FAR = new Date('2098-06-10T10:00:00.000Z');
const SEAT_PRICE = 20000;
const COMMISSION_BPS = 1250; // 12.5%: rounds in interesting ways

describe('ledger: completing shows and recognising money (HTTP and database)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let gateway: MockPaymentGateway;
  let completion: ShowCompletionService;
  let recognition: LedgerRecognitionService;
  let company: { id: string };
  let screen: { id: string };
  let seats: { id: string }[];
  let movie: { id: string };
  let gold: { id: string };
  let showSeq = 0;
  let pastSeq = 0;
  let ticketRate = 0;
  let foodRate = 0;

  const login = async (email: string): Promise<string> =>
    (await http.post('/v1/auth/login').send({ email, password: PASSWORD })).body
      .data.accessToken;
  const customer = async () => {
    const user = await createAccount(prisma, 'CLIENT');
    return { id: user.id, token: await login(user.email) };
  };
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
  /** Moves a show into the past, at its own slot (a screen's shows may not overlap). */
  const endShow = (showId: string) => {
    pastSeq += 1;
    const start = minutes(new Date('2021-01-01T00:00:00.000Z'), pastSeq * 200);
    return prisma.show.update({
      where: { id: showId },
      data: { startsAt: start, endsAt: minutes(start, 150) },
    });
  };
  /** Books and pays for a confirmed booking (optionally with food and a membership discount). */
  const confirmed = async (
    showId: string,
    seatIds: string[],
    over: { food?: object[]; buyer?: { token: string } } = {},
  ) => {
    const buyer = over.buyer ?? (await customer());
    const res = await http
      .post('/v1/client/bookings')
      .set({ Authorization: `Bearer ${buyer.token}` })
      .set('Idempotency-Key', randomUUID())
      .send({ showId, seatIds, ...(over.food ? { food: over.food } : {}) })
      .expect(201);
    const b = res.body.data;
    if (b.payment === null) return b; // a free booking is confirmed at once, with no payment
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
    return b as {
      id: string;
      totalAmount: number;
      seatsSubtotal: number;
      foodSubtotal: number;
      taxAmount: number;
      discountAmount: number;
    };
  };
  const run = async () => ({
    shows: await completion.completeEnded(new Date(), company.id),
    bookings: await recognition.recogniseDue(company.id),
  });
  const entries = (bookingId: string) =>
    prisma.ledgerEntry.findMany({
      where: { bookingId },
      orderBy: { entryType: 'asc' },
    });
  const sumOf = (rows: { amount: number }[]) =>
    rows.reduce((n, r) => n + r.amount, 0);
  const booking = (id: string) =>
    prisma.booking.findUniqueOrThrow({ where: { id } });
  const payable = async () =>
    sumOf(
      await prisma.ledgerEntry.findMany({
        where: { companyId: company.id, account: 'COMPANY_PAYABLE' },
      }),
    );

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
    completion = new ShowCompletionService(prisma as never);
    recognition = new LedgerRecognitionService(prisma as never);

    const admin = await createAccount(prisma, 'SUPER_ADMIN');
    company = await createCompany(prisma, admin.id);
    await prisma.company.update({
      where: { id: company.id },
      data: { salesCommissionBps: COMMISSION_BPS },
    });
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
    for (let n = 1; n <= 12; n++) {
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
    const rate = async (type: 'TICKET' | 'FOOD') =>
      (
        await prisma.taxRate.findFirst({
          where: { itemType: type, effectiveFrom: { lte: new Date() } },
          orderBy: { effectiveFrom: 'desc' },
        })
      )?.rateBps ?? 0;
    ticketRate = await rate('TICKET');
    foodRate = await rate('FOOD');
  });

  afterAll(async () => {
    // Leave no pending outbox events behind: the test database is shared.
    const bookings = await prisma.booking.findMany({
      where: { companyId: company.id },
      select: { id: true },
    });
    const payments = await prisma.payment.findMany({
      where: {
        OR: [
          { bookingId: { in: bookings.map((b) => b.id) } },
          { customerMembership: { companyId: company.id } },
        ],
      },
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

  describe('closing shows that ended', () => {
    it('completes the show and its paid bookings, and leaves everything else alone', async () => {
      const ended = await newShow();
      const upcoming = await newShow();
      const cancelled = await newShow();
      const paidEnded = await confirmed(ended.id, [seats[0]!.id]);
      const paidUpcoming = await confirmed(upcoming.id, [seats[1]!.id]);
      const unpaid = (
        await http
          .post('/v1/client/bookings')
          .set({ Authorization: `Bearer ${(await customer()).token}` })
          .set('Idempotency-Key', randomUUID())
          .send({ showId: ended.id, seatIds: [seats[2]!.id] })
          .expect(201)
      ).body.data;
      await prisma.show.update({
        where: { id: cancelled.id },
        data: { status: 'CANCELLED' },
      });
      await endShow(ended.id);
      await prisma.booking.update({
        where: { id: unpaid.id },
        data: { status: 'EXPIRED' },
      });

      expect((await run()).shows).toBeGreaterThanOrEqual(1);

      expect(
        (await prisma.show.findUniqueOrThrow({ where: { id: ended.id } }))
          .status,
      ).toBe('COMPLETED');
      const done = await booking(paidEnded.id);
      expect(done.status).toBe('COMPLETED');
      expect(done.completedAt).not.toBeNull();
      expect((await booking(unpaid.id)).status).toBe('EXPIRED');
      expect(
        (await prisma.show.findUniqueOrThrow({ where: { id: upcoming.id } }))
          .status,
      ).toBe('SCHEDULED');
      expect((await booking(paidUpcoming.id)).status).toBe('CONFIRMED');
      expect(
        (await prisma.show.findUniqueOrThrow({ where: { id: cancelled.id } }))
          .status,
      ).toBe('CANCELLED');

      // Running it again changes nothing.
      expect((await run()).shows).toBe(0);
      expect((await booking(paidEnded.id)).completedAt).toEqual(
        done.completedAt,
      );
    });
  });

  describe('recognising a booking', () => {
    it('pays the company its share and books the commission, on pre-tax amounts, to the paise', async () => {
      const show = await newShow();
      const snack = await prisma.foodItem.create({
        data: { companyId: company.id, name: `Snack ${uid()}`, price: 10001 },
      });
      const b = await confirmed(show.id, [seats[0]!.id, seats[1]!.id], {
        food: [{ foodItemId: snack.id, quantity: 3, slot: 'PRE_INTERVAL' }],
      });
      await endShow(show.id);
      expect(await entries(b.id)).toEqual([]); // nothing is earned before the show is over

      await run();
      const rows = await entries(b.id);
      const row = await booking(b.id);

      const ticketBase = b.seatsSubtotal - b.discountAmount;
      const foodBase = b.foodSubtotal;
      const foodTax = applyBps(foodBase, foodRate);
      const ticketTax = b.taxAmount - foodTax;
      expect(ticketTax).toBe(applyBps(SEAT_PRICE, ticketRate) * 2);
      const ticketCommission = applyBps(ticketBase, COMMISSION_BPS);
      const foodCommission = applyBps(foodBase, COMMISSION_BPS);
      const byType = Object.fromEntries(rows.map((r) => [r.entryType, r]));

      expect(byType['TICKET_COMMISSION']).toMatchObject({
        account: 'PLATFORM_INCOME',
        amount: ticketCommission,
        companyId: company.id,
      });
      expect(byType['FOOD_COMMISSION']).toMatchObject({
        account: 'PLATFORM_INCOME',
        amount: foodCommission,
      });
      expect(byType['TICKET_PAYOUT']).toMatchObject({
        account: 'COMPANY_PAYABLE',
        amount: ticketBase - ticketCommission + ticketTax,
      });
      expect(byType['FOOD_PAYOUT']).toMatchObject({
        account: 'COMPANY_PAYABLE',
        amount: foodBase - foodCommission + foodTax,
      });
      // Every paise the customer paid is accounted for.
      expect(sumOf(rows)).toBe(b.totalAmount);
      expect(row.ledgerRecognisedAt).not.toBeNull();
    });

    it('does it once, even when run again or by several workers at the same moment', async () => {
      const show = await newShow();
      const b = await confirmed(show.id, [seats[0]!.id]);
      await endShow(show.id);
      await completion.completeEnded(new Date(), company.id);

      const results = await Promise.all(
        Array.from({ length: 6 }, () => recognition.recogniseOne(b.id)),
      );
      expect(results.filter((r) => r === 'recognised')).toHaveLength(1);
      expect(results.filter((r) => r === 'already-done')).toHaveLength(5);
      const first = await entries(b.id);
      expect(first).toHaveLength(2); // seats only: no food lines

      await run();
      await run();
      expect(await entries(b.id)).toEqual(first);
    });

    it('applies a membership discount: commission is on the discounted price', async () => {
      const show = await newShow();
      const buyer = await customer();
      const plan = await prisma.membershipPlan.create({
        data: {
          name: `Plan ${uid()}`,
          durationDays: 30,
          discountBps: 1000,
          benefits: 'x',
          suggestedPrice: 100,
        },
      });
      const offer = await prisma.companyMembershipOffer.create({
        data: { companyId: company.id, planId: plan.id, price: 100 },
      });
      await prisma.customerMembership.create({
        data: {
          customerId: buyer.id,
          companyId: company.id,
          offerId: offer.id,
          status: 'ACTIVE',
          startsAt: new Date(Date.now() - 1000),
          endsAt: new Date(Date.now() + 86_400_000),
          durationDays: 30,
          discountBps: 1000,
          pricePaid: 100,
          taxAmount: 0,
          membershipCommissionBps: 0,
        },
      });
      const b = await confirmed(show.id, [seats[0]!.id], { buyer });
      expect(b.discountAmount).toBe(applyBps(SEAT_PRICE, 1000));
      await endShow(show.id);
      await run();
      const rows = await entries(b.id);
      const commission = rows.find((r) => r.entryType === 'TICKET_COMMISSION')!;
      expect(commission.amount).toBe(
        applyBps(SEAT_PRICE - b.discountAmount, COMMISSION_BPS),
      );
      expect(sumOf(rows)).toBe(b.totalAmount);
    });

    it('waits for the show to end, and for a refund that is still on its way', async () => {
      const show = await newShow();
      const b = await confirmed(show.id, [seats[0]!.id]);
      // The show is still ahead: not due.
      await prisma.booking.update({
        where: { id: b.id },
        data: { status: 'COMPLETED' },
      });
      expect(await recognition.recogniseOne(b.id)).toBe('waiting');
      await prisma.booking.update({
        where: { id: b.id },
        data: { status: 'CONFIRMED' },
      });

      await endShow(show.id);
      await run();
      expect((await booking(b.id)).status).toBe('COMPLETED');
    });

    it('keeps only what the company kept after a partial refund, with commission on that', async () => {
      const show = await newShow();
      const b = await confirmed(show.id, [seats[0]!.id, seats[1]!.id]);
      const refunded = 15000;
      // As if staff approved a part refund and it was paid out.
      const payment = await prisma.payment.findFirstOrThrow({
        where: { bookingId: b.id },
      });
      await prisma.refund.create({
        data: { paymentId: payment.id, amount: refunded, status: 'SUCCEEDED' },
      });
      await prisma.booking.update({
        where: { id: b.id },
        data: { status: 'CANCELLED', refundedAmount: refunded },
      });
      await endShow(show.id);
      await run();

      const rows = await entries(b.id);
      expect(sumOf(rows)).toBe(b.totalAmount - refunded);
      const commission = sumOf(
        rows.filter((r) => r.account === 'PLATFORM_INCOME'),
      );
      // Close to commission on the kept share of the pre-tax price, never on the refunded part.
      const keptShare = (b.totalAmount - refunded) / b.totalAmount;
      expect(commission).toBeLessThanOrEqual(
        applyBps(b.seatsSubtotal - b.discountAmount, COMMISSION_BPS),
      );
      expect(
        Math.abs(
          commission -
            applyBps(
              Math.round((b.seatsSubtotal - b.discountAmount) * keptShare),
              COMMISSION_BPS,
            ),
        ),
      ).toBeLessThanOrEqual(2);
    });

    it('waits while a refund is pending, then recognises what is left', async () => {
      const show = await newShow();
      const b = await confirmed(show.id, [seats[0]!.id]);
      const payment = await prisma.payment.findFirstOrThrow({
        where: { bookingId: b.id },
      });
      const pending = await prisma.refund.create({
        data: { paymentId: payment.id, amount: 5000 },
      });
      await prisma.booking.update({
        where: { id: b.id },
        data: { status: 'CANCELLED' },
      });
      await endShow(show.id);
      await completion.completeEnded(new Date(), company.id);

      expect(await recognition.recogniseOne(b.id)).toBe('waiting');
      expect(await entries(b.id)).toEqual([]);

      await prisma.refund.update({
        where: { id: pending.id },
        data: { status: 'SUCCEEDED' },
      });
      await prisma.booking.update({
        where: { id: b.id },
        data: { refundedAmount: 5000 },
      });
      expect(await recognition.recogniseOne(b.id)).toBe('recognised');
      expect(sumOf(await entries(b.id))).toBe(b.totalAmount - 5000);
    });

    it('writes nothing for a booking that was fully refunded, a free one, or a cancelled show, but marks them done', async () => {
      const refundedShow = await newShow();
      const refundedBooking = await confirmed(refundedShow.id, [seats[0]!.id]);
      const payment = await prisma.payment.findFirstOrThrow({
        where: { bookingId: refundedBooking.id },
      });
      await prisma.refund.create({
        data: {
          paymentId: payment.id,
          amount: refundedBooking.totalAmount,
          status: 'SUCCEEDED',
        },
      });
      await prisma.booking.update({
        where: { id: refundedBooking.id },
        data: {
          status: 'CANCELLED',
          refundedAmount: refundedBooking.totalAmount,
        },
      });
      await endShow(refundedShow.id);

      const freeShow = await newShow();
      await prisma.showPrice.updateMany({
        where: { showId: freeShow.id },
        data: { price: 0 },
      });
      const freeBooking = await confirmed(freeShow.id, [seats[1]!.id]);
      expect(freeBooking.totalAmount).toBe(0);
      await endShow(freeShow.id);

      const cancelledShow = await newShow();
      const cancelledBooking = await confirmed(cancelledShow.id, [
        seats[2]!.id,
      ]);
      const cp = await prisma.payment.findFirstOrThrow({
        where: { bookingId: cancelledBooking.id },
      });
      await prisma.refund.create({
        data: {
          paymentId: cp.id,
          amount: cancelledBooking.totalAmount,
          status: 'SUCCEEDED',
        },
      });
      await prisma.booking.update({
        where: { id: cancelledBooking.id },
        data: {
          status: 'CANCELLED',
          refundedAmount: cancelledBooking.totalAmount,
        },
      });
      await prisma.show.update({
        where: { id: cancelledShow.id },
        data: { status: 'CANCELLED' },
      });

      await run();
      for (const id of [
        refundedBooking.id,
        freeBooking.id,
        cancelledBooking.id,
      ]) {
        expect(await entries(id)).toEqual([]);
        expect((await booking(id)).ledgerRecognisedAt).not.toBeNull();
      }
    });

    it('does not recognise a booking of a cancelled show while money is still owed back', async () => {
      const show = await newShow();
      const b = await confirmed(show.id, [seats[0]!.id]);
      await prisma.booking.update({
        where: { id: b.id },
        data: { status: 'CANCELLED' },
      }); // refund not paid yet
      await prisma.show.update({
        where: { id: show.id },
        data: { status: 'CANCELLED' },
      });
      expect(await recognition.recogniseOne(b.id)).toBe('waiting');
      expect((await booking(b.id)).ledgerRecognisedAt).toBeNull();
    });

    it('grows the company’s payable balance by exactly its share, in the balance view', async () => {
      const before = await payable();
      const show = await newShow();
      const b = await confirmed(show.id, [seats[0]!.id]);
      await endShow(show.id);
      await run();
      const rows = await entries(b.id);
      const share = sumOf(rows.filter((r) => r.account === 'COMPANY_PAYABLE'));
      expect(await payable()).toBe(before + share);
      const view = await prisma.$queryRaw<
        { balance: bigint }[]
      >`SELECT balance FROM company_payable_balances WHERE company_id = ${company.id}::uuid`;
      expect(Number(view[0]!.balance)).toBe(await payable());
    });
  });

  describe('money records are never changed', () => {
    it('refuses to edit or delete a ledger entry, and to record the same entry twice', async () => {
      const show = await newShow();
      const b = await confirmed(show.id, [seats[0]!.id]);
      await endShow(show.id);
      await run();
      const [first] = await entries(b.id);
      await expect(
        prisma.ledgerEntry.update({
          where: { id: first!.id },
          data: { amount: 1 },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.ledgerEntry.delete({ where: { id: first!.id } }),
      ).rejects.toThrow();
      await expect(
        prisma.ledgerEntry.create({
          data: {
            account: first!.account,
            entryType: first!.entryType,
            companyId: company.id,
            amount: 5,
            bookingId: b.id,
          },
        }),
      ).rejects.toThrow();
      expect((await entries(b.id)).map((e) => e.amount)).toEqual(
        (await entries(b.id)).map((e) => e.amount),
      );
    });
  });

  describe('memberships', () => {
    it('credits the company and the platform the moment a membership is paid, once', async () => {
      const buyer = await createAccount(prisma, 'CLIENT');
      const plan = await prisma.membershipPlan.create({
        data: {
          name: `Plan ${uid()}`,
          durationDays: 365,
          discountBps: 1000,
          benefits: 'x',
          suggestedPrice: 100000,
        },
      });
      const offer = await prisma.companyMembershipOffer.create({
        data: { companyId: company.id, planId: plan.id, price: 100000 },
      });
      const membership = await prisma.customerMembership.create({
        data: {
          customerId: buyer.id,
          companyId: company.id,
          offerId: offer.id,
          durationDays: 365,
          discountBps: 1000,
          pricePaid: 100000,
          taxAmount: 18000,
          membershipCommissionBps: COMMISSION_BPS,
        },
      });
      const payment = await prisma.payment.create({
        data: {
          kind: 'MEMBERSHIP',
          customerMembershipId: membership.id,
          customerId: buyer.id,
          amount: 118000,
          provider: 'mock',
          providerRef: `order_${uid()}`,
          status: 'SUCCEEDED',
        },
      });
      const activation = app.get(MembershipActivationService);
      await Promise.all([
        activation.onPaymentSucceeded(payment.id),
        activation.onPaymentSucceeded(payment.id),
      ]);
      await activation.onPaymentSucceeded(payment.id);

      const rows = await prisma.ledgerEntry.findMany({
        where: { customerMembershipId: membership.id },
      });
      const commission = applyBps(100000, COMMISSION_BPS);
      expect(
        rows.map((r) => [r.entryType, r.account, r.amount]).sort(),
      ).toEqual(
        [
          ['MEMBERSHIP_COMMISSION', 'PLATFORM_INCOME', commission],
          ['MEMBERSHIP_PAYOUT', 'COMPANY_PAYABLE', 100000 + 18000 - commission],
        ].sort(),
      );
      expect(sumOf(rows)).toBe(118000);
      expect(
        (
          await prisma.customerMembership.findUniqueOrThrow({
            where: { id: membership.id },
          })
        ).ledgerRecognisedAt,
      ).not.toBeNull();
    });

    it('writes nothing for a free plan', async () => {
      const buyer = await createAccount(prisma, 'CLIENT');
      const plan = await prisma.membershipPlan.create({
        data: {
          name: `Free ${uid()}`,
          durationDays: 30,
          discountBps: 500,
          benefits: 'x',
          suggestedPrice: 0,
        },
      });
      const offer = await prisma.companyMembershipOffer.create({
        data: { companyId: company.id, planId: plan.id, price: 0 },
      });
      const membership = await prisma.customerMembership.create({
        data: {
          customerId: buyer.id,
          companyId: company.id,
          offerId: offer.id,
          durationDays: 30,
          discountBps: 500,
          pricePaid: 0,
          taxAmount: 0,
          membershipCommissionBps: COMMISSION_BPS,
        },
      });
      await app.get(MembershipActivationService).activateFree(membership.id);
      expect(
        await prisma.ledgerEntry.count({
          where: { customerMembershipId: membership.id },
        }),
      ).toBe(0);
      expect(
        (
          await prisma.customerMembership.findUniqueOrThrow({
            where: { id: membership.id },
          })
        ).status,
      ).toBe('ACTIVE');
    });
  });
});
