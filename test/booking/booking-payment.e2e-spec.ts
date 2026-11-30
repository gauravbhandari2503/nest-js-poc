import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { runSeed } from '../../prisma/seed/run.js';
import { applyBps } from '../../src/common/utils/money/index.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { OutboxHandlerRegistry } from '../../src/infra/outbox/outbox-handler.registry.js';
import { BookingMailHandler } from '../../src/modules/booking/jobs/booking-mail.handler.js';
import { PaymentOutcomeHandler } from '../../src/modules/booking/jobs/payment-outcome.handler.js';
import { BookingConfirmationService } from '../../src/modules/booking/services/booking-confirmation.service.js';
import { BookingExpiryService } from '../../src/modules/booking/services/booking-expiry.service.js';
import { MockPaymentGateway } from '../../src/modules/payments/gateway/mock-payment-gateway.js';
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

const FAR = new Date('2093-06-10T10:00:00.000Z');
const PRICE = 20000;

describe('booking: payment, confirmation, tickets (HTTP)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let mail: CapturedMail;
  let http: ReturnType<typeof request>;
  let gateway: MockPaymentGateway;
  let company: { id: string };
  let theater: { id: string };
  let screen: { id: string };
  let seats: { id: string }[];
  let movie: { id: string };
  let gold: { id: string };
  let owner: { token: string };
  let showSeq = 0;

  const login = async (email: string): Promise<string> =>
    (await http.post('/v1/auth/login').send({ email, password: PASSWORD })).body
      .data.accessToken;
  const customer = async () => {
    const user = await createAccount(prisma, 'CLIENT');
    return { id: user.id, email: user.email, token: await login(user.email) };
  };
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const book = (
    token: string,
    showId: string,
    seatIds: string[],
    key: string = randomUUID(),
  ) =>
    http
      .post('/v1/client/bookings')
      .set(auth(token))
      .set('Idempotency-Key', key)
      .send({ showId, seatIds });
  const get = (token: string, path: string) => http.get(path).set(auth(token));
  const newShow = async (price = PRICE) => {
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
      data: { showId: show.id, seatCategoryId: gold.id, price },
    });
    return show;
  };

  /** A webhook as the gateway would send it. */
  const webhook = (
    event: ReturnType<MockPaymentGateway['signedEvent']>,
    provider = 'mock',
  ) =>
    http
      .post(`/v1/webhooks/payments/${provider}`)
      .set('content-type', 'application/json')
      .set('x-signature', event.signature)
      .set('x-timestamp', event.timestamp)
      .send(event.rawBody);
  const pay = (
    booking: { payment: { orderId: string; amount: number } },
    outcome: 'success' | 'failure' = 'success',
    eventId?: string,
  ) =>
    webhook(
      gateway.signedEvent({
        providerRef: booking.payment.orderId,
        amount: booking.payment.amount,
        outcome,
        eventId,
      }),
    );

  /** Runs the outbox consumers for these ids, the way the worker would. */
  const registry = () => new OutboxHandlerRegistry();
  const drain = async (ids: string[]) => {
    const reg = registry();
    const confirmation = app.get(BookingConfirmationService);
    const handlers = [
      new PaymentOutcomeHandler(reg, confirmation),
      new BookingMailHandler(reg, prisma as never, mail),
    ];
    for (let round = 0; round < 5; round++) {
      const events = await prisma.outboxEvent.findMany({
        where: { aggregateId: { in: ids }, processedAt: null },
        orderBy: { id: 'asc' },
      });
      if (events.length === 0) return;
      for (const event of events) {
        const payload = event.payload as { data?: Record<string, unknown> };
        for (const h of handlers.filter((h) => h.types.includes(event.type))) {
          await h.handle({
            id: event.id,
            type: event.type,
            aggregateId: event.aggregateId,
            data: payload.data ?? {},
            attempts: 0,
          });
        }
        await prisma.outboxEvent.update({
          where: { id: event.id },
          data: { processedAt: new Date() },
        });
      }
    }
  };
  /** Books, pays and processes everything: a confirmed booking. */
  const confirmed = async (
    buyer: { token: string },
    showId: string,
    seatIds: string[],
  ) => {
    const made = await book(buyer.token, showId, seatIds).expect(201);
    const b = made.body.data;
    await pay(b).expect(200);
    await drain([b.payment.id, b.id]);
    return b as {
      id: string;
      reference: string;
      payment: { id: string; orderId: string; amount: number };
    };
  };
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
    ({ app, mail } = await createApp());
    await app.listen(0);
    http = request(app.getHttpServer());
    gateway = app.get(MockPaymentGateway);

    const admin = await createAccount(prisma, 'SUPER_ADMIN');
    company = await createCompany(prisma, admin.id);
    const city = await prisma.city.create({
      data: { name: `City ${uid()}`, state: 'Test State' },
    });
    theater = await prisma.theater.create({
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
    owner = {
      token: await login(
        (
          await createAccount(prisma, 'STAFF', {
            companyId: company.id,
            isOwner: true,
          })
        ).email,
      ),
    };
  });

  afterAll(async () => {
    // Leave no pending events behind: the test database is shared, and the outbox tests
    // claim batches of whatever is pending.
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

  describe('paying', () => {
    it('hands the client the gateway order with the booking', async () => {
      const show = await newShow();
      const buyer = await customer();
      const res = await book(buyer.token, show.id, [seats[0]!.id]).expect(201);
      const b = res.body.data;
      expect(b.payment).toMatchObject({
        provider: 'mock',
        amount: b.totalAmount,
        currency: 'INR',
        status: 'INITIATED',
      });
      expect(b.payment.orderId).toMatch(/^order_/);
      const row = await prisma.payment.findUniqueOrThrow({
        where: { id: b.payment.id },
      });
      expect(row).toMatchObject({
        kind: 'BOOKING',
        bookingId: b.id,
        customerId: buyer.id,
        providerRef: b.payment.orderId,
      });
    });

    it('confirms the booking, sells the seats, issues ticket and invoice, and emails', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = await confirmed(buyer, show.id, [seats[0]!.id, seats[1]!.id]);

      const after = await get(buyer.token, `/v1/client/bookings/${b.id}`);
      expect(after.body.data.status).toBe('CONFIRMED');
      expect(after.body.data.payment.status).toBe('SUCCEEDED');

      const row = await prisma.booking.findUniqueOrThrow({
        where: { id: b.id },
        include: { seats: true, ticket: true, invoices: true },
      });
      expect(row.paidAmount).toBe(row.totalAmount);
      expect(row.confirmedAt).not.toBeNull();
      expect(row.seats.map((s) => s.status)).toEqual(['SOLD', 'SOLD']);
      expect(row.ticket?.status).toBe('ISSUED');
      expect(row.invoices).toHaveLength(1);
      expect(row.invoices[0]!.number).toBe(
        `INV-${b.reference.replace('BMT-', '')}`,
      );

      const sent = mail.sent.filter((m) => m.to === buyer.email);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.subject).toContain(b.reference);
      expect(sent[0]!.text).toContain('A1, A2');
    });

    it('lists the payment in the customer history, and only theirs', async () => {
      const show = await newShow();
      const buyer = await customer();
      const other = await customer();
      const b = await confirmed(buyer, show.id, [seats[0]!.id]);
      const list = await get(buyer.token, '/v1/client/payments').expect(200);
      expect(list.body.data.items).toEqual([
        expect.objectContaining({
          id: b.payment.id,
          bookingId: b.id,
          status: 'SUCCEEDED',
        }),
      ]);
      expect(
        (await get(other.token, '/v1/client/payments')).body.data.items,
      ).toEqual([]);
    });

    it('can be driven from the dev endpoint, for the owner of the payment only', async () => {
      const show = await newShow();
      const buyer = await customer();
      const other = await customer();
      const made = (
        await book(buyer.token, show.id, [seats[0]!.id]).expect(201)
      ).body.data;
      await http
        .post(`/v1/client/payments/${made.payment.id}/mock-outcome`)
        .set(auth(other.token))
        .send({ outcome: 'success' })
        .expect(404);
      await http
        .post(`/v1/client/payments/${made.payment.id}/mock-outcome`)
        .set(auth(buyer.token))
        .send({ outcome: 'maybe' })
        .expect(422);
      await http
        .post(`/v1/client/payments/${made.payment.id}/mock-outcome`)
        .set(auth(buyer.token))
        .send({ outcome: 'success' })
        .expect(200);
      await drain([made.payment.id, made.id]);
      expect(
        (await get(buyer.token, `/v1/client/bookings/${made.id}`)).body.data
          .status,
      ).toBe('CONFIRMED');
    });

    it('confirms a free booking at once, with no payment', async () => {
      const show = await newShow(0);
      const buyer = await customer();
      const res = await book(buyer.token, show.id, [seats[0]!.id]).expect(201);
      expect(res.body.data.payment).toBeNull();
      const row = await prisma.booking.findUniqueOrThrow({
        where: { id: res.body.data.id },
        include: { ticket: true },
      });
      expect(row.status).toBe('CONFIRMED');
      expect(row.ticket).not.toBeNull();
    });
  });

  describe('checkout verification (what the browser hands back)', () => {
    const verify = (
      token: string,
      paymentId: string,
      body: Record<string, string>,
    ) =>
      http
        .post(`/v1/client/payments/${paymentId}/verification`)
        .set(auth(token))
        .send(body);
    const proof = (
      b: { payment: { orderId: string } },
      gatewayPaymentId = `pay_${uid()}`,
    ) => ({
      orderId: b.payment.orderId,
      paymentId: gatewayPaymentId,
      signature: gateway.checkoutSignature(b.payment.orderId, gatewayPaymentId),
    });

    it('settles the payment and confirms the booking, with no webhook', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      await verify(buyer.token, b.payment.id, proof(b)).expect(200);
      await drain([b.payment.id, b.id]);
      expect(
        (await get(buyer.token, `/v1/client/bookings/${b.id}`)).body.data
          .status,
      ).toBe('CONFIRMED');
    });

    it('is harmless to repeat, and to combine with the webhook', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      await Promise.all([
        verify(buyer.token, b.payment.id, proof(b)).expect(200),
        verify(buyer.token, b.payment.id, proof(b)).expect(200),
        pay(b).expect(200),
      ]);
      await drain([b.payment.id, b.id]);
      expect(await prisma.ticket.count({ where: { bookingId: b.id } })).toBe(1);
      expect(await prisma.invoice.count({ where: { bookingId: b.id } })).toBe(
        1,
      );
    });

    it('rejects a wrong signature, another order id and an empty body, and changes nothing', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      const bad = await verify(buyer.token, b.payment.id, {
        ...proof(b),
        signature: 'ab'.repeat(32),
      }).expect(422);
      expect(bad.body.errors[0].field).toBe('signature');
      await verify(buyer.token, b.payment.id, {
        ...proof(b),
        orderId: 'order_other',
      }).expect(422);
      await verify(buyer.token, b.payment.id, {}).expect(422);
      expect(
        (
          await prisma.payment.findUniqueOrThrow({
            where: { id: b.payment.id },
          })
        ).status,
      ).toBe('INITIATED');
    });

    it('is a 404 for someone else’s payment, and needs a login', async () => {
      const show = await newShow();
      const buyer = await customer();
      const other = await customer();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      await verify(other.token, b.payment.id, proof(b)).expect(404);
      await http
        .post(`/v1/client/payments/${b.payment.id}/verification`)
        .send(proof(b))
        .expect(401);
    });
  });

  it('tells the frontend which gateway is live, never a secret', async () => {
    const res = await http.get('/v1/public/payment-config').expect(200);
    expect(res.body.data).toEqual({ provider: 'mock', keyId: null });
  });

  describe('the webhook', () => {
    it('does nothing the second time the same event arrives', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      const eventId = `evt_${uid()}`;
      await pay(b, 'success', eventId).expect(200);
      await pay(b, 'success', eventId).expect(200);

      expect(
        await prisma.paymentWebhookEvent.count({
          where: { provider: 'mock', eventId },
        }),
      ).toBe(1);
      expect(
        await prisma.outboxEvent.count({
          where: { aggregateId: b.payment.id, type: 'payment.succeeded' },
        }),
      ).toBe(1);

      // And a handler that runs twice (at-least-once delivery) still makes one ticket.
      await drain([b.payment.id, b.id]);
      const confirmation = app.get(BookingConfirmationService);
      await confirmation.onPaymentSucceeded(b.payment.id);
      expect(await prisma.ticket.count({ where: { bookingId: b.id } })).toBe(1);
      expect(await prisma.invoice.count({ where: { bookingId: b.id } })).toBe(
        1,
      );
    });

    it('survives many simultaneous deliveries of one event', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      const eventId = `evt_${uid()}`;
      const results = await Promise.all(
        Array.from({ length: 8 }, () => pay(b, 'success', eventId)),
      );
      expect(results.every((r) => r.status === 200)).toBe(true);
      expect(
        await prisma.outboxEvent.count({
          where: { aggregateId: b.payment.id, type: 'payment.succeeded' },
        }),
      ).toBe(1);
    });

    it('rejects a bad signature, a changed body, a stale timestamp and an unknown provider', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      const good = gateway.signedEvent({
        providerRef: b.payment.orderId,
        amount: b.payment.amount,
        outcome: 'success',
      });

      await webhook({ ...good, signature: 'ab'.repeat(32) }).expect(401);
      await webhook({
        ...good,
        rawBody: good.rawBody.replace('payment.succeeded', 'payment.failed'),
      }).expect(401);
      await webhook(
        gateway.signedEvent({
          providerRef: b.payment.orderId,
          amount: b.payment.amount,
          outcome: 'success',
          now: new Date(Date.now() - 10 * 60_000),
        }),
      ).expect(401);
      await webhook(good, 'stripe').expect(404);
      await http
        .post('/v1/webhooks/payments/mock')
        .set('content-type', 'application/json')
        .send(good.rawBody)
        .expect(401);

      expect(
        (
          await prisma.payment.findUniqueOrThrow({
            where: { id: b.payment.id },
          })
        ).status,
      ).toBe('INITIATED');
      await webhook(good).expect(200); // the genuine one still works
    });

    it('ignores an unknown order, and never confirms on a different amount', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      await webhook(
        gateway.signedEvent({
          providerRef: 'order_does_not_exist',
          amount: 100,
          outcome: 'success',
        }),
      ).expect(200);
      await webhook(
        gateway.signedEvent({
          providerRef: b.payment.orderId,
          amount: b.payment.amount - 1,
          outcome: 'success',
        }),
      ).expect(200);
      expect(
        (
          await prisma.payment.findUniqueOrThrow({
            where: { id: b.payment.id },
          })
        ).status,
      ).toBe('INITIATED');
    });
  });

  describe('when payment fails or arrives late', () => {
    it('releases the seats when the payment fails', async () => {
      const show = await newShow();
      const buyer = await customer();
      const other = await customer();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      await pay(b, 'failure').expect(200);
      await drain([b.payment.id, b.id]);

      const after = await get(buyer.token, `/v1/client/bookings/${b.id}`);
      expect(after.body.data.status).toBe('EXPIRED');
      expect(after.body.data.payment.status).toBe('FAILED');
      await book(other.token, show.id, [seats[0]!.id]).expect(201);
      await book(buyer.token, show.id, [seats[1]!.id]).expect(201);
    });

    it('still honours a success that arrives after a failure, if the seats are free', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      await pay(b, 'failure').expect(200);
      await drain([b.payment.id, b.id]);
      await pay(b, 'success').expect(200);
      await drain([b.payment.id, b.id]);

      const row = await prisma.booking.findUniqueOrThrow({
        where: { id: b.id },
        include: { ticket: true },
      });
      expect(row.status).toBe('CONFIRMED');
      expect(row.ticket).not.toBeNull();
      expect(
        await prisma.bookingSeat.count({
          where: { showId: show.id, status: 'SOLD' },
        }),
      ).toBe(1);
    });

    it('a failure never undoes a success', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = await confirmed(buyer, show.id, [seats[0]!.id]);
      await pay(b, 'failure').expect(200);
      await drain([b.payment.id, b.id]);
      expect(
        (await prisma.booking.findUniqueOrThrow({ where: { id: b.id } }))
          .status,
      ).toBe('CONFIRMED');
    });

    it('confirms a payment that arrives after the hold ran out, when the seats are still free', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      await age(b.id);
      await app.get(BookingExpiryService).sweep();
      expect(
        (await prisma.booking.findUniqueOrThrow({ where: { id: b.id } }))
          .status,
      ).toBe('EXPIRED');

      await pay(b).expect(200);
      await drain([b.payment.id, b.id]);
      expect(
        (await prisma.booking.findUniqueOrThrow({ where: { id: b.id } }))
          .status,
      ).toBe('CONFIRMED');
      expect(
        await prisma.bookingSeat.count({
          where: { showId: show.id, status: 'SOLD' },
        }),
      ).toBe(1);
    });

    it('refunds in full, and tells the customer, when the seat was sold to someone else meanwhile', async () => {
      const show = await newShow();
      const late = await customer();
      const winner = await customer();
      const b = (await book(late.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      await age(b.id);
      const taken = await confirmed(winner, show.id, [seats[0]!.id]);

      await pay(b).expect(200);
      await drain([b.payment.id, b.id]);

      expect(
        (await prisma.booking.findUniqueOrThrow({ where: { id: b.id } }))
          .status,
      ).not.toBe('CONFIRMED');
      expect(await prisma.ticket.count({ where: { bookingId: b.id } })).toBe(0);
      const refunds = await prisma.refund.findMany({
        where: { paymentId: b.payment.id },
      });
      expect(refunds).toEqual([
        expect.objectContaining({
          amount: b.payment.amount,
          status: 'PENDING',
        }),
      ]);
      expect(
        mail.sent.some(
          (m) =>
            m.to === late.email &&
            m.subject.includes('could not complete') &&
            m.subject.includes(b.reference),
        ),
      ).toBe(true);
      // The winner's seat is untouched.
      expect(
        (await prisma.booking.findUniqueOrThrow({ where: { id: taken.id } }))
          .status,
      ).toBe('CONFIRMED');

      // A second delivery owes nothing more.
      await app
        .get(BookingConfirmationService)
        .onPaymentSucceeded(b.payment.id);
      expect(
        await prisma.refund.count({ where: { paymentId: b.payment.id } }),
      ).toBe(1);
    });
  });

  describe('ticket and invoice', () => {
    it('gives the customer the signed ticket and invoice, and nobody else', async () => {
      const show = await newShow();
      const buyer = await customer();
      const other = await customer();
      const b = await confirmed(buyer, show.id, [seats[0]!.id, seats[1]!.id]);

      const ticket = await get(
        buyer.token,
        `/v1/client/bookings/${b.id}/ticket`,
      ).expect(200);
      expect(ticket.body.data).toMatchObject({
        status: 'ISSUED',
        bookingId: b.id,
        booking: { reference: b.reference, seats: ['A1', 'A2'] },
      });
      expect(ticket.body.data.qrPayload).toMatch(/^BMT1\./);

      const invoice = await get(
        buyer.token,
        `/v1/client/bookings/${b.id}/invoice`,
      ).expect(200);
      expect(invoice.body.data.number).toBe(
        `INV-${b.reference.replace('BMT-', '')}`,
      );
      expect(invoice.body.data.lines).toHaveLength(2);
      expect(invoice.body.data.company.name).toBeTruthy();

      await get(other.token, `/v1/client/bookings/${b.id}/ticket`).expect(404);
      await get(other.token, `/v1/client/bookings/${b.id}/invoice`).expect(404);
    });

    it('has no ticket before the booking is paid', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      await get(buyer.token, `/v1/client/bookings/${b.id}/ticket`).expect(404);
      await get(buyer.token, `/v1/client/bookings/${b.id}/invoice`).expect(404);
    });
  });

  describe('scanning at the gate', () => {
    const scan = (token: string, qrPayload: string, extra = {}) =>
      http
        .post('/v1/admin/tickets/verify')
        .set(auth(token))
        .send({ qrPayload, ...extra });
    const qrOf = async (buyer: { token: string }, b: { id: string }) =>
      (await get(buyer.token, `/v1/client/bookings/${b.id}/ticket`)).body.data
        .qrPayload as string;

    it('admits a ticket once and records who scanned it', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = await confirmed(buyer, show.id, [seats[0]!.id]);
      const qr = await qrOf(buyer, b);

      const first = await scan(owner.token, qr, {
        employeeId: 'gate-7',
      }).expect(200);
      expect(first.body.data).toMatchObject({
        valid: true,
        usedByEmployeeId: 'gate-7',
        booking: { reference: b.reference, seats: ['A1'] },
      });
      const second = await scan(owner.token, qr).expect(409);
      expect(second.body.code).toBe('TICKET_ALREADY_USED');
      expect(second.body.errors.usedByEmployeeId).toBe('gate-7');
      expect(
        (await get(buyer.token, `/v1/client/bookings/${b.id}/ticket`)).body.data
          .status,
      ).toBe('USED');
    });

    it('lets exactly one of several simultaneous scans in', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = await confirmed(buyer, show.id, [seats[0]!.id]);
      const qr = await qrOf(buyer, b);
      const results = await Promise.all(
        Array.from({ length: 6 }, () => scan(owner.token, qr)),
      );
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      for (const r of results.filter((r) => r.status !== 200)) {
        expect(r.status).toBe(409);
        expect(r.body.code).toBe('TICKET_ALREADY_USED');
      }
    });

    it('defaults the scanner to the logged-in staff member', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = await confirmed(buyer, show.id, [seats[0]!.id]);
      const staff = await prisma.companyStaff.findFirstOrThrow({
        where: { companyId: company.id, isOwner: true },
      });
      const res = await scan(owner.token, await qrOf(buyer, b)).expect(200);
      expect(res.body.data.usedByEmployeeId).toBe(staff.employeeId);
    });

    it('refuses forged, edited, foreign and unpaid tickets', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = await confirmed(buyer, show.id, [seats[0]!.id]);
      const qr = await qrOf(buyer, b);

      for (const bad of [
        'garbage-garbage',
        `${qr}x`,
        qr.replace(/.$/, qr.endsWith('A') ? 'B' : 'A'),
      ]) {
        const res = await scan(owner.token, bad).expect(422);
        expect(res.body.code).toBe('TICKET_INVALID');
      }

      const admin = await createAccount(prisma, 'SUPER_ADMIN');
      const rival = await createCompany(prisma, admin.id);
      const rivalOwner = await login(
        (
          await createAccount(prisma, 'STAFF', {
            companyId: rival.id,
            isOwner: true,
          })
        ).email,
      );
      expect((await scan(rivalOwner, qr).expect(422)).body.code).toBe(
        'TICKET_INVALID',
      );

      await prisma.booking.update({
        where: { id: b.id },
        data: { status: 'CANCELLED' },
      });
      expect((await scan(owner.token, qr).expect(422)).body.code).toBe(
        'TICKET_INVALID',
      );
    });

    it('needs the ticket.verify permission, and a theater the staff member is assigned to', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = await confirmed(buyer, show.id, [seats[0]!.id]);
      const qr = await qrOf(buyer, b);

      await scan(buyer.token, qr).expect(403);

      const staff = await createAccount(prisma, 'STAFF', {
        companyId: company.id,
        roleName: 'MAINTENANCE_STAFF',
      });
      const token = await login(staff.email);
      // Not assigned to the theater yet: the ticket is not theirs to scan.
      expect((await scan(token, qr).expect(422)).body.code).toBe(
        'TICKET_INVALID',
      );
      const member = await prisma.companyStaff.findFirstOrThrow({
        where: { userId: staff.id },
      });
      await prisma.staffTheater.create({
        data: { staffId: member.id, theaterId: theater.id },
      });
      await scan(token, qr).expect(200);
    });
  });

  describe('booking lists for staff and the platform', () => {
    it('shows company staff their bookings without commission, and no one else’s', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = await confirmed(buyer, show.id, [seats[0]!.id]);
      const pending = (
        await book((await customer()).token, show.id, [seats[1]!.id]).expect(
          201,
        )
      ).body.data;

      const list = await get(owner.token, '/v1/admin/bookings').expect(200);
      const ids = list.body.data.items.map((i: { id: string }) => i.id);
      expect(ids).toContain(b.id);
      expect(ids).not.toContain(pending.id); // unpaid: only when asked for
      const mine = list.body.data.items.find(
        (i: { id: string }) => i.id === b.id,
      );
      expect(mine).toMatchObject({
        status: 'CONFIRMED',
        seats: ['A1'],
        customer: { fullName: 'Test User' },
      });
      expect(JSON.stringify(mine)).not.toMatch(/commission/i);
      expect(mine.customer.email).toBeUndefined();

      const unpaid = await get(
        owner.token,
        '/v1/admin/bookings?status=PENDING',
      );
      expect(unpaid.body.data.items.map((i: { id: string }) => i.id)).toContain(
        pending.id,
      );

      const admin = await createAccount(prisma, 'SUPER_ADMIN');
      const rival = await createCompany(prisma, admin.id);
      const rivalToken = await login(
        (
          await createAccount(prisma, 'STAFF', {
            companyId: rival.id,
            isOwner: true,
          })
        ).email,
      );
      await get(rivalToken, `/v1/admin/bookings/${b.id}`).expect(404);
      const theirs = await get(rivalToken, '/v1/admin/bookings').expect(200);
      expect(theirs.body.data.items).toEqual([]);
      await get(owner.token, `/v1/admin/bookings/${b.id}`).expect(200);
    });

    it('limits other staff to their own theaters', async () => {
      const show = await newShow();
      const b = await confirmed(await customer(), show.id, [seats[0]!.id]);
      const staff = await createAccount(prisma, 'STAFF', {
        companyId: company.id,
        roleName: 'MAINTENANCE_STAFF',
      });
      const token = await login(staff.email);
      expect(
        (await get(token, '/v1/admin/bookings').expect(200)).body.data.items,
      ).toEqual([]);
      await get(token, `/v1/admin/bookings/${b.id}`).expect(404);
    });

    it('shows the super admin every company’s bookings with the commission earned', async () => {
      const show = await newShow();
      const b = await confirmed(await customer(), show.id, [
        seats[0]!.id,
        seats[1]!.id,
      ]);
      const admin = await createAccount(prisma, 'SUPER_ADMIN');
      const token = await login(admin.email);

      const res = await get(
        token,
        `/v1/platform/bookings?companyId=${company.id}`,
      ).expect(200);
      const row = res.body.data.items.find(
        (i: { id: string }) => i.id === b.id,
      );
      const db = await prisma.booking.findUniqueOrThrow({
        where: { id: b.id },
      });
      expect(row).toMatchObject({
        commissionBps: 1000,
        commissionAmount: applyBps(db.seatsSubtotal - db.discountAmount, 1000),
        commissionRecognised: false,
        company: { id: company.id },
        customer: { email: expect.any(String) },
      });
      expect(row.commissionAmount).toBe(applyBps(2 * PRICE, 1000));
      await get(token, `/v1/platform/bookings/${b.id}`).expect(200);

      // Company staff and customers cannot use the platform route.
      await get(owner.token, '/v1/platform/bookings').expect(403);
    });
  });
});
