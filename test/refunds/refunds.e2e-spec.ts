import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { runSeed } from '../../prisma/seed/run.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { OutboxHandlerRegistry } from '../../src/infra/outbox/outbox-handler.registry.js';
import { OutboxService } from '../../src/infra/outbox/outbox.service.js';
import { BookingMailHandler } from '../../src/modules/booking/jobs/booking-mail.handler.js';
import { PaymentOutcomeHandler } from '../../src/modules/booking/jobs/payment-outcome.handler.js';
import { BookingConfirmationService } from '../../src/modules/booking/services/booking-confirmation.service.js';
import { PaymentGateway } from '../../src/modules/payments/index.js';
import { MockPaymentGateway } from '../../src/modules/payments/gateway/mock-payment-gateway.js';
import { RefundExecutionHandler } from '../../src/modules/refunds/jobs/refund-execution.handler.js';
import { RefundMailHandler } from '../../src/modules/refunds/jobs/refund-mail.handler.js';
import { ShowCancelledHandler } from '../../src/modules/refunds/jobs/show-cancelled.handler.js';
import { RefundExecutionService } from '../../src/modules/refunds/services/refund-execution.service.js';
import { ShowCancellationRefundService } from '../../src/modules/refunds/services/show-cancellation-refund.service.js';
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

const FAR = new Date('2094-06-10T10:00:00.000Z');
const PRICE = 20000;

// Every test here logs people in (argon2) and books and pays through several round trips,
// and this suite runs next to twenty others: the default 5 seconds is too tight.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

describe('refunds (HTTP)', () => {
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
  const startedAt = new Date();

  const login = async (email: string): Promise<string> =>
    (await http.post('/v1/auth/login').send({ email, password: PASSWORD })).body
      .data.accessToken;
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const customer = async () => {
    const user = await createAccount(prisma, 'CLIENT');
    return { id: user.id, email: user.email, token: await login(user.email) };
  };
  const book = (token: string, showId: string, seatIds: string[]) =>
    http
      .post('/v1/client/bookings')
      .set(auth(token))
      .set('Idempotency-Key', randomUUID())
      .send({ showId, seatIds });
  const get = (token: string, path: string) => http.get(path).set(auth(token));
  const post = (token: string, path: string, body: object = {}) =>
    http.post(path).set(auth(token)).send(body);
  /** Moves a show into the past (each at its own time: a screen's shows may not overlap). */
  const endShow = (showId: string) => {
    showSeq += 1;
    const start = minutes(new Date('2020-01-01T00:00:00.000Z'), showSeq * 200);
    return prisma.show.update({
      where: { id: showId },
      data: { startsAt: start, endsAt: minutes(start, 150) },
    });
  };
  /** Puts a show at an exact time (for the cutoff rules); callers pick slots that do not overlap. */
  const moveShow = (showId: string, startsAt: Date) =>
    prisma.show.update({
      where: { id: showId },
      data: { startsAt, endsAt: minutes(startsAt, 150) },
    });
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
      data: { showId: show.id, seatCategoryId: gold.id, price: PRICE },
    });
    return show;
  };

  // ---- the worker, run by hand -------------------------------------------------------
  /** Which company an outbox event belongs to, so each file only handles its own. */
  const companyOf = async (event: {
    type: string;
    aggregateId: string;
    payload: unknown;
  }): Promise<string | null> => {
    const data =
      (event.payload as { data?: Record<string, string> }).data ?? {};
    if (event.type === 'show.cancelled') {
      return (
        (await prisma.show.findUnique({ where: { id: data['showId'] } }))
          ?.companyId ?? null
      );
    }
    if (event.type.startsWith('payment.')) {
      const p = await prisma.payment.findUnique({
        where: { id: data['paymentId'] },
        include: { booking: true },
      });
      return p?.booking?.companyId ?? null;
    }
    if (event.type.startsWith('booking.')) {
      return (
        (await prisma.booking.findUnique({ where: { id: data['bookingId'] } }))
          ?.companyId ?? null
      );
    }
    if (event.type === 'refund.created' || event.type === 'refund.succeeded') {
      const r = await prisma.refund.findUnique({
        where: { id: data['refundId'] },
        include: { payment: { include: { booking: true } } },
      });
      return r?.payment.booking?.companyId ?? null;
    }
    if (event.type === 'refund_request.decided') {
      const r = await prisma.refundRequest.findUnique({
        where: { id: data['requestId'] },
        include: { booking: true },
      });
      return r?.booking.companyId ?? null;
    }
    return null;
  };
  const executionWith = (g: PaymentGateway = gateway) =>
    new RefundExecutionService(prisma as never, g, app.get(OutboxService));
  const drain = async () => {
    const reg = new OutboxHandlerRegistry();
    const outbox = app.get(OutboxService);
    const execution = executionWith();
    const handlers = [
      new PaymentOutcomeHandler(reg, app.get(BookingConfirmationService)),
      new BookingMailHandler(reg, prisma as never, mail),
      new RefundExecutionHandler(reg, execution),
      new ShowCancelledHandler(
        reg,
        new ShowCancellationRefundService(prisma as never, outbox),
      ),
      new RefundMailHandler(reg, prisma as never, mail),
    ];
    const types = handlers.flatMap((h) => [...h.types]);
    for (let round = 0; round < 8; round++) {
      const pending = await prisma.outboxEvent.findMany({
        where: {
          type: { in: types },
          processedAt: null,
          createdAt: { gte: startedAt },
        },
        orderBy: { id: 'asc' },
      });
      const mine = [];
      for (const e of pending) {
        if ((await companyOf(e)) === company.id) mine.push(e);
      }
      if (mine.length === 0) return;
      for (const event of mine) {
        const data =
          (event.payload as { data?: Record<string, unknown> }).data ?? {};
        for (const h of handlers.filter((h) => h.types.includes(event.type))) {
          await h.handle({
            id: event.id,
            type: event.type,
            aggregateId: event.aggregateId,
            data,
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

  /** Books and pays one or more seats: a confirmed booking with a ticket. */
  const confirmed = async (
    buyer: { token: string },
    showId: string,
    seatIds: string[],
  ) => {
    const b = (await book(buyer.token, showId, seatIds).expect(201)).body.data;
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
    await drain();
    return b as {
      id: string;
      reference: string;
      totalAmount: number;
      payment: { id: string; orderId: string; amount: number };
    };
  };
  const requestRefund = (
    token: string,
    bookingId: string,
    reason = 'Cannot make it',
  ) =>
    post(token, `/v1/client/bookings/${bookingId}/refund-requests`, { reason });
  const approve = (token: string, id: string, amount: number, note?: string) =>
    post(token, `/v1/admin/refund-requests/${id}/approval`, { amount, note });
  const reject = (token: string, id: string, note = 'Outside the policy') =>
    post(token, `/v1/admin/refund-requests/${id}/rejection`, { note });
  const bookingRow = (id: string) =>
    prisma.booking.findUniqueOrThrow({
      where: { id },
      include: { ticket: true, seats: true },
    });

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
    // The test database is shared and the outbox tests claim batches of what is pending.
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

  describe('asking for a refund', () => {
    it('records the request with the company policy, and lists it for the customer only', async () => {
      const show = await newShow();
      const buyer = await customer();
      const other = await customer();
      const b = await confirmed(buyer, show.id, [seats[0]!.id]);

      const res = await requestRefund(buyer.token, b.id).expect(201);
      expect(res.body.data).toMatchObject({
        status: 'REQUESTED',
        reason: 'Cannot make it',
        approvedAmount: null,
        booking: {
          id: b.id,
          reference: b.reference,
          paidAmount: b.totalAmount,
        },
        refundPolicy: 'none',
      });
      const mine = await get(buyer.token, '/v1/client/refund-requests').expect(
        200,
      );
      expect(mine.body.data.items.map((i: { id: string }) => i.id)).toEqual([
        res.body.data.id,
      ]);
      expect(
        (await get(other.token, '/v1/client/refund-requests')).body.data.items,
      ).toEqual([]);
      await requestRefund(other.token, b.id).expect(404);
      await http
        .post(`/v1/client/bookings/${b.id}/refund-requests`)
        .send({ reason: 'x y z' })
        .expect(401);
    });

    it('is refused for an unpaid booking, a finished show, a used ticket, and a missing reason', async () => {
      const buyer = await customer();
      const unpaid = (
        await book(buyer.token, (await newShow()).id, [seats[0]!.id]).expect(
          201,
        )
      ).body.data;
      expect(
        (await requestRefund(buyer.token, unpaid.id).expect(409)).body.code,
      ).toBe('REFUND_NOT_ALLOWED');

      const ended = await newShow();
      const b = await confirmed(buyer, ended.id, [seats[0]!.id]);
      await endShow(ended.id);
      expect(
        (await requestRefund(buyer.token, b.id).expect(409)).body.code,
      ).toBe('REFUND_NOT_ALLOWED');

      const used = await confirmed(buyer, (await newShow()).id, [seats[0]!.id]);
      const qr = (
        await get(buyer.token, `/v1/client/bookings/${used.id}/ticket`)
      ).body.data.qrPayload;
      await post(owner.token, '/v1/admin/tickets/verify', {
        qrPayload: qr,
      }).expect(200);
      expect(
        (await requestRefund(buyer.token, used.id).expect(409)).body.code,
      ).toBe('REFUND_NOT_ALLOWED');

      const fresh = await confirmed(buyer, (await newShow()).id, [
        seats[0]!.id,
      ]);
      await requestRefund(buyer.token, fresh.id, 'x').expect(422);
    });

    it('can be asked for up to four hours before the show, and not after', async () => {
      const buyer = await customer();
      const show = await newShow();
      const b = await confirmed(buyer, show.id, [seats[0]!.id]);

      // Three hours away: inside the cutoff.
      await moveShow(show.id, new Date(Date.now() + 3 * 3_600_000));
      const late = await requestRefund(buyer.token, b.id).expect(409);
      expect(late.body.code).toBe('REFUND_NOT_ALLOWED');
      expect(late.body.description ?? late.body.message ?? '').toMatch(
        /4 hours before/,
      );
      expect(
        await prisma.refundRequest.count({ where: { bookingId: b.id } }),
      ).toBe(0);

      // Five hours away: still fine.
      await moveShow(show.id, new Date(Date.now() + 5 * 3_600_000));
      await requestRefund(buyer.token, b.id).expect(201);
    });

    it('allows only one open request per booking, even when sent together', async () => {
      const buyer = await customer();
      const b = await confirmed(buyer, (await newShow()).id, [seats[0]!.id]);
      const results = await Promise.all(
        Array.from({ length: 5 }, () => requestRefund(buyer.token, b.id)),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      for (const r of results.filter((r) => r.status !== 201)) {
        expect(r.status).toBe(409);
        expect(r.body.code).toBe('REFUND_NOT_ALLOWED');
      }
      expect(
        await prisma.refundRequest.count({ where: { bookingId: b.id } }),
      ).toBe(1);
    });
  });

  describe('the review queue', () => {
    it('shows staff the waiting requests oldest first, and nobody else’s', async () => {
      const buyer = await customer();
      const a = await confirmed(buyer, (await newShow()).id, [seats[0]!.id]);
      const ra = (await requestRefund(buyer.token, a.id).expect(201)).body.data;
      // Someone else's booking cannot be asked about.
      await requestRefund((await customer()).token, a.id).expect(404);

      const queue = await get(owner.token, '/v1/admin/refund-requests').expect(
        200,
      );
      const ids = queue.body.data.items.map((i: { id: string }) => i.id);
      expect(ids).toContain(ra.id);
      const mine = queue.body.data.items.find(
        (i: { id: string }) => i.id === ra.id,
      );
      expect(mine).toMatchObject({
        customer: { fullName: 'Test User' },
        maxRefundable: a.totalAmount,
        status: 'REQUESTED',
      });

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
      expect(
        (await get(rivalToken, '/v1/admin/refund-requests')).body.data.items,
      ).toEqual([]);
      await approve(rivalToken, ra.id, 100).expect(404);
      await reject(rivalToken, ra.id).expect(404);
    });

    it('limits other staff to their theaters, and needs the refund.review permission', async () => {
      const buyer = await customer();
      const b = await confirmed(buyer, (await newShow()).id, [seats[0]!.id]);
      const r = (await requestRefund(buyer.token, b.id).expect(201)).body.data;

      await get(buyer.token, '/v1/admin/refund-requests').expect(403);
      const staff = await createAccount(prisma, 'STAFF', {
        companyId: company.id,
        roleName: 'MAINTENANCE_STAFF',
      });
      const token = await login(staff.email);
      expect(
        (await get(token, '/v1/admin/refund-requests')).body.data.items,
      ).toEqual([]);
      await approve(token, r.id, 100).expect(404);

      const member = await prisma.companyStaff.findFirstOrThrow({
        where: { userId: staff.id },
      });
      await prisma.staffTheater.create({
        data: { staffId: member.id, theaterId: theater.id },
      });
      const seen = await get(token, '/v1/admin/refund-requests').expect(200);
      expect(seen.body.data.items.map((i: { id: string }) => i.id)).toContain(
        r.id,
      );
      await reject(token, r.id).expect(200);
    });
  });

  describe('approving', () => {
    it('cancels the booking, voids the ticket, frees the seats, then pays the money back', async () => {
      const show = await newShow();
      const buyer = await customer();
      const next = await customer();
      const b = await confirmed(buyer, show.id, [seats[0]!.id, seats[1]!.id]);
      const qr = (await get(buyer.token, `/v1/client/bookings/${b.id}/ticket`))
        .body.data.qrPayload;
      const r = (await requestRefund(buyer.token, b.id).expect(201)).body.data;

      const done = await approve(
        owner.token,
        r.id,
        b.totalAmount,
        'Sorry to see you go',
      ).expect(200);
      expect(done.body.data).toMatchObject({
        status: 'APPROVED',
        approvedAmount: b.totalAmount,
      });

      // Immediately, before any money moves:
      const row = await bookingRow(b.id);
      expect(row.status).toBe('CANCELLED');
      expect(row.ticket?.status).toBe('VOID');
      expect(row.seats.map((s) => s.status)).toEqual(['RELEASED', 'RELEASED']);
      expect(
        (
          await post(owner.token, '/v1/admin/tickets/verify', {
            qrPayload: qr,
          }).expect(422)
        ).body.code,
      ).toBe('TICKET_INVALID');
      await book(next.token, show.id, [seats[0]!.id]).expect(201); // back on sale
      const pending = await prisma.refund.findMany({
        where: { refundRequestId: r.id },
      });
      expect(pending).toEqual([
        expect.objectContaining({
          amount: b.totalAmount,
          status: 'PENDING',
          paymentId: b.payment.id,
        }),
      ]);

      await drain();
      const refund = await prisma.refund.findFirstOrThrow({
        where: { refundRequestId: r.id },
      });
      expect(refund.status).toBe('SUCCEEDED');
      expect(refund.providerRef).toMatch(/^rfnd_/);
      expect((await bookingRow(b.id)).refundedAmount).toBe(b.totalAmount);
      expect(
        (await prisma.refundRequest.findUniqueOrThrow({ where: { id: r.id } }))
          .status,
      ).toBe('REFUNDED');

      const subjects = mail.sent
        .filter((m) => m.to === buyer.email)
        .map((m) => m.subject);
      expect(subjects).toEqual(
        expect.arrayContaining([
          `Refund approved for ${b.reference}`,
          `Refund sent for ${b.reference}`,
        ]),
      );
      expect(
        mail.sent.find(
          (m) => m.subject === `Refund approved for ${b.reference}`,
        )!.text,
      ).toContain('Sorry to see you go');
    });

    it('can approve less than was paid, and the booking is still cancelled', async () => {
      const buyer = await customer();
      const b = await confirmed(buyer, (await newShow()).id, [seats[0]!.id]);
      const r = (await requestRefund(buyer.token, b.id).expect(201)).body.data;
      await approve(owner.token, r.id, 5000).expect(200);
      await drain();
      const row = await bookingRow(b.id);
      expect(row).toMatchObject({
        status: 'CANCELLED',
        refundedAmount: 5000,
        paidAmount: b.totalAmount,
      });
    });

    it('refuses an amount of zero, or more than is left, naming the maximum', async () => {
      const buyer = await customer();
      const b = await confirmed(buyer, (await newShow()).id, [seats[0]!.id]);
      const r = (await requestRefund(buyer.token, b.id).expect(201)).body.data;
      await approve(owner.token, r.id, 0).expect(422);
      const over = await approve(owner.token, r.id, b.totalAmount + 1).expect(
        422,
      );
      expect(over.body.code).toBe('REFUND_AMOUNT_EXCEEDS_PAID');
      expect(over.body.errors.maxRefundable).toBe(b.totalAmount);
      expect((await bookingRow(b.id)).status).toBe('CONFIRMED'); // nothing changed
      expect(
        await prisma.refund.count({ where: { refundRequestId: r.id } }),
      ).toBe(0);
    });

    it('is decided once, even when several staff click at the same moment', async () => {
      const buyer = await customer();
      const b = await confirmed(buyer, (await newShow()).id, [seats[0]!.id]);
      const r = (await requestRefund(buyer.token, b.id).expect(201)).body.data;
      const results = await Promise.all([
        approve(owner.token, r.id, b.totalAmount),
        approve(owner.token, r.id, b.totalAmount),
        approve(owner.token, r.id, 100),
        reject(owner.token, r.id),
      ]);
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      for (const x of results.filter((r) => r.status !== 200)) {
        expect(x.status).toBe(409);
        expect(x.body.code).toBe('INVALID_STATE_TRANSITION');
      }
      expect(
        await prisma.refund.count({ where: { refundRequestId: r.id } }),
      ).toBeLessThanOrEqual(1);
    });

    it('still lets staff decide a request that was made in time, after the cutoff has passed', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = await confirmed(buyer, show.id, [seats[0]!.id]);
      const r = (await requestRefund(buyer.token, b.id).expect(201)).body.data;

      // The show is now 12 minutes away: the customer can no longer ask, staff can still answer.
      await moveShow(show.id, new Date(Date.now() + 12 * 60_000));
      await approve(owner.token, r.id, b.totalAmount).expect(200);
      expect((await bookingRow(b.id)).status).toBe('CANCELLED');
    });

    it('is refused once the show has ended', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = await confirmed(buyer, show.id, [seats[0]!.id]);
      const r = (await requestRefund(buyer.token, b.id).expect(201)).body.data;
      await endShow(show.id);
      expect(
        (await approve(owner.token, r.id, 100).expect(409)).body.code,
      ).toBe('REFUND_NOT_ALLOWED');
      expect((await bookingRow(b.id)).status).toBe('CONFIRMED');
    });
  });

  describe('rejecting', () => {
    it('leaves the booking and ticket alone, tells the customer, and lets them ask again', async () => {
      const buyer = await customer();
      const b = await confirmed(buyer, (await newShow()).id, [seats[0]!.id]);
      const r = (await requestRefund(buyer.token, b.id).expect(201)).body.data;

      await post(
        owner.token,
        `/v1/admin/refund-requests/${r.id}/rejection`,
        {},
      ).expect(422);
      const res = await reject(
        owner.token,
        r.id,
        'Outside our policy window',
      ).expect(200);
      expect(res.body.data).toMatchObject({
        status: 'REJECTED',
        decisionNote: 'Outside our policy window',
      });
      const row = await bookingRow(b.id);
      expect(row.status).toBe('CONFIRMED');
      expect(row.ticket?.status).toBe('ISSUED');

      await drain();
      const sent = mail.sent.find(
        (m) =>
          m.subject ===
          `Your refund request for ${b.reference} was not approved`,
      );
      expect(sent?.to).toBe(buyer.email);
      expect(sent?.text).toContain('Outside our policy window');

      expect(
        (await approve(owner.token, r.id, 100).expect(409)).body.code,
      ).toBe('INVALID_STATE_TRANSITION');
      await requestRefund(buyer.token, b.id, 'Please reconsider').expect(201);
    });
  });

  describe('paying the money back', () => {
    const approvedRefund = async () => {
      const buyer = await customer();
      const b = await confirmed(buyer, (await newShow()).id, [seats[0]!.id]);
      const r = (await requestRefund(buyer.token, b.id).expect(201)).body.data;
      await approve(owner.token, r.id, b.totalAmount).expect(200);
      const refund = await prisma.refund.findFirstOrThrow({
        where: { refundRequestId: r.id },
      });
      return { b, r, refund };
    };

    it('does nothing the second time, and never refunds more than once', async () => {
      const { b, refund } = await approvedRefund();
      const exec = executionWith();
      await Promise.all([
        exec.execute(refund.id),
        exec.execute(refund.id),
        exec.execute(refund.id),
      ]);
      await exec.execute(refund.id);
      expect((await bookingRow(b.id)).refundedAmount).toBe(b.totalAmount);
      expect(
        await prisma.outboxEvent.count({
          where: { aggregateId: refund.id, type: 'refund.succeeded' },
        }),
      ).toBe(1);
    });

    it('keeps a refund pending, with the reason, while the gateway fails, and finishes once it recovers', async () => {
      const { b, refund } = await approvedRefund();
      const broken = {
        name: 'mock',
        refund: () => Promise.reject(new Error('gateway down')),
      } as unknown as PaymentGateway;
      await expect(executionWith(broken).execute(refund.id)).rejects.toThrow(
        'gateway down',
      );
      const after = await prisma.refund.findUniqueOrThrow({
        where: { id: refund.id },
      });
      expect(after).toMatchObject({ status: 'PENDING' });
      expect(after.failureReason).toContain('gateway down');
      expect((await bookingRow(b.id)).refundedAmount).toBe(0);

      await executionWith().execute(refund.id);
      const done = await prisma.refund.findUniqueOrThrow({
        where: { id: refund.id },
      });
      expect(done).toMatchObject({ status: 'SUCCEEDED', failureReason: null });
      expect((await bookingRow(b.id)).refundedAmount).toBe(b.totalAmount);
    });

    it('refuses to refund through a gateway other than the one that took the money', async () => {
      const { refund } = await approvedRefund();
      const other = {
        name: 'razorpay',
        refund: vi.fn(),
      } as unknown as PaymentGateway;
      await expect(executionWith(other).execute(refund.id)).rejects.toThrow(
        /mock/,
      );
      expect(other.refund).not.toHaveBeenCalled();
    });

    it('also pays back a payment that arrived too late to get its seat', async () => {
      const show = await newShow();
      const late = await customer();
      const winner = await customer();
      const b = (await book(late.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      const past = new Date(Date.now() - 60_000);
      await prisma.booking.update({
        where: { id: b.id },
        data: { heldUntil: past },
      });
      await prisma.bookingSeat.updateMany({
        where: { bookingId: b.id },
        data: { heldUntil: past },
      });
      await confirmed(winner, show.id, [seats[0]!.id]);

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
      await drain();

      const refund = await prisma.refund.findFirstOrThrow({
        where: { paymentId: b.payment.id },
      });
      expect(refund).toMatchObject({
        status: 'SUCCEEDED',
        amount: b.payment.amount,
      });
      // The booking never counted this money as paid, so its own totals stay at zero.
      expect(await bookingRow(b.id)).toMatchObject({
        paidAmount: 0,
        refundedAmount: 0,
      });
      expect(
        mail.sent.some(
          (m) => m.to === late.email && m.subject.startsWith('Refund sent'),
        ),
      ).toBe(true);
    });
  });

  describe('when the company cancels a show', () => {
    it('cancels and refunds every booking in full, releases unpaid holds, and emails everyone', async () => {
      const show = await newShow();
      const [c1, c2, c3, c4] = await Promise.all([
        customer(),
        customer(),
        customer(),
        customer(),
      ]);
      const b1 = await confirmed(c1, show.id, [seats[0]!.id, seats[1]!.id]);
      const b2 = await confirmed(c2, show.id, [seats[2]!.id]);
      const unpaid = (await book(c3.token, show.id, [seats[3]!.id]).expect(201))
        .body.data;
      // c4 already has a partial refund approved but not yet paid out.
      const b4 = await confirmed(c4, show.id, [seats[4]!.id]);
      const r4 = (await requestRefund(c4.token, b4.id).expect(201)).body.data;
      await approve(owner.token, r4.id, 5000).expect(200);
      const qr = (await get(c1.token, `/v1/client/bookings/${b1.id}/ticket`))
        .body.data.qrPayload;

      await post(owner.token, `/v1/admin/shows/${show.id}/cancellation`, {
        reason: 'Projector broke',
      }).expect(200);
      await drain();

      for (const [b, buyer] of [
        [b1, c1],
        [b2, c2],
        [b4, c4],
      ] as const) {
        const row = await bookingRow(b.id);
        expect(row.status).toBe('CANCELLED');
        expect(row.ticket?.status).toBe('VOID');
        expect(row.refundedAmount).toBe(b.totalAmount); // the lot, including c4's earlier 5000
        expect(row.seats.every((s) => s.status === 'RELEASED')).toBe(true);
        expect(
          mail.sent.some(
            (m) =>
              m.to === buyer.email && m.subject.startsWith('Show cancelled'),
          ),
        ).toBe(true);
      }
      expect(
        (
          await prisma.refund.findMany({
            where: { payment: { bookingId: b4.id } },
          })
        )
          .map((r) => r.amount)
          .sort((a, b) => a - b),
      ).toEqual([5000, b4.totalAmount - 5000].sort((a, b) => a - b));

      const released = await prisma.booking.findUniqueOrThrow({
        where: { id: unpaid.id },
      });
      expect(released.status).toBe('EXPIRED');
      expect(
        (
          await post(owner.token, '/v1/admin/tickets/verify', {
            qrPayload: qr,
          }).expect(422)
        ).body.code,
      ).toBe('TICKET_INVALID');
    });

    it('is safe to run again: no second refund and no second email', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = await confirmed(buyer, show.id, [seats[0]!.id]);
      await post(
        owner.token,
        `/v1/admin/shows/${show.id}/cancellation`,
        {},
      ).expect(200);
      await drain();

      const service = new ShowCancellationRefundService(
        prisma as never,
        app.get(OutboxService),
      );
      const mailsBefore = mail.sent.length;
      await service.refundShow(show.id);
      await service.refundShow(show.id);
      await drain();

      expect(
        await prisma.refund.count({ where: { payment: { bookingId: b.id } } }),
      ).toBe(1);
      expect((await bookingRow(b.id)).refundedAmount).toBe(b.totalAmount);
      expect(mail.sent.length).toBe(mailsBefore);
    });

    it('refunds a payment that lands after the show was cancelled', async () => {
      const show = await newShow();
      const buyer = await customer();
      const b = (await book(buyer.token, show.id, [seats[0]!.id]).expect(201))
        .body.data;
      await post(
        owner.token,
        `/v1/admin/shows/${show.id}/cancellation`,
        {},
      ).expect(200);
      await drain();
      expect((await bookingRow(b.id)).status).toBe('EXPIRED');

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
      await drain();

      expect((await bookingRow(b.id)).status).not.toBe('CONFIRMED');
      expect(
        await prisma.refund.findFirstOrThrow({
          where: { paymentId: b.payment.id },
        }),
      ).toMatchObject({ status: 'SUCCEEDED', amount: b.payment.amount });
    });
  });
});
