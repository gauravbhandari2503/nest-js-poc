import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { runSeed } from '../../prisma/seed/run.js';
import { applyBps } from '../../src/common/utils/money/index.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { LedgerRecognitionService } from '../../src/modules/ledger/services/ledger-recognition.service.js';
import { MembershipActivationService } from '../../src/modules/memberships/services/membership-activation.service.js';
import { createAccount, createApp, PASSWORD } from '../auth/helpers.js';
import {
  createCompany,
  createMovie,
  createShow,
  createTestPrisma,
  minutes,
  uid,
} from '../db/helpers.js';

const COMMISSION_BPS = 1250;

describe('reports and the dashboard (HTTP)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let recognition: LedgerRecognitionService;
  let adminId: string;
  let admin: string;
  let customerToken: string;
  let customerId: string;
  let showSeq = 0;

  const login = async (email: string): Promise<string> =>
    (await http.post('/v1/auth/login').send({ email, password: PASSWORD })).body
      .data.accessToken;
  const get = (token: string, url: string) =>
    http.get(url).set({ Authorization: `Bearer ${token}` });

  interface World {
    company: { id: string; name: string };
    owner: string;
    t1: { id: string; name: string };
    t2: { id: string; name: string };
    s1: { id: string }; // theater 1
    s2: { id: string }; // theater 2
    m1: { id: string; title: string };
    m2: { id: string; title: string };
    seat: number;
    /** The commission rate bookings of this company are made with. */
    bps: number;
  }
  /** A company with two theaters, two movies and a show of each kind. Shows start in the far future. */
  const world = async (bps = COMMISSION_BPS): Promise<World> => {
    const company = await createCompany(prisma, adminId);
    await prisma.company.update({
      where: { id: company.id },
      data: { salesCommissionBps: bps },
    });
    const city = await prisma.city.create({
      data: { name: `City ${uid()}`, state: 'Test State' },
    });
    const theater = (name: string) =>
      prisma.theater.create({
        data: {
          companyId: company.id,
          cityId: city.id,
          name: `${name} ${uid()}`,
          address: 'x',
          pincode: '400001',
        },
      });
    const [t1, t2] = [await theater('Alpha'), await theater('Beta')];
    const screen = (theaterId: string) =>
      prisma.screen.create({
        data: { companyId: company.id, theaterId, name: 'S' },
      });
    const [sc1, sc2] = [await screen(t1.id), await screen(t2.id)];
    const category = await prisma.seatCategory.create({
      data: { companyId: company.id, name: 'Gold' },
    });
    for (const sc of [sc1, sc2]) {
      for (let n = 1; n <= 12; n++) {
        await prisma.seat.create({
          data: {
            companyId: company.id,
            screenId: sc.id,
            seatCategoryId: category.id,
            rowLabel: 'A',
            seatNumber: n,
            colIndex: n,
          },
        });
      }
    }
    const m1 = await prisma.movie.update({
      where: { id: (await createMovie(prisma)).id },
      data: { title: `Aurora ${uid()}` },
    });
    const m2 = await prisma.movie.update({
      where: { id: (await createMovie(prisma)).id },
      data: { title: `Borealis ${uid()}` },
    });
    const mkShow = async (screenRow: { id: string }, movieId: string) => {
      showSeq += 1;
      const at = minutes(new Date('2099-01-01T10:00:00.000Z'), showSeq * 200);
      return createShow(
        prisma,
        { company, screen: screenRow },
        movieId,
        at,
        minutes(at, 150),
      );
    };
    const owner = await login(
      (
        await createAccount(prisma, 'STAFF', {
          companyId: company.id,
          isOwner: true,
        })
      ).email,
    );
    return {
      company,
      owner,
      t1,
      t2,
      s1: await mkShow(sc1, m1.id),
      s2: await mkShow(sc2, m2.id),
      m1,
      m2,
      seat: 0,
      bps,
    };
  };

  interface BookingSpec {
    show: { id: string };
    seats: number;
    seatsSubtotal: number;
    discount?: number;
    food?: number;
    tax: number;
    status: 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';
    confirmedAt: Date;
    refunded?: number;
    paid?: number;
  }
  /** A booking made straight in the database, with exactly the amounts a test wants. */
  const booking = async (w: World, spec: BookingSpec) => {
    const discount = spec.discount ?? 0;
    const food = spec.food ?? 0;
    const total = spec.seatsSubtotal - discount + food + spec.tax;
    const row = await prisma.booking.create({
      data: {
        reference: `BMT-${uid()}`,
        companyId: w.company.id,
        showId: spec.show.id,
        customerId,
        status: spec.status,
        heldUntil: new Date(Date.now() + 600_000),
        commissionBps: w.bps,
        seatsSubtotal: spec.seatsSubtotal,
        discountAmount: discount,
        foodSubtotal: food,
        taxAmount: spec.tax,
        totalAmount: total,
        paidAmount: spec.paid ?? total,
        refundedAmount: spec.refunded ?? 0,
        confirmedAt: spec.confirmedAt,
      },
    });
    const category = await prisma.seatCategory.findFirstOrThrow({
      where: { companyId: w.company.id },
    });
    const seats = await prisma.seat.findMany({
      where: { screen: { shows: { some: { id: spec.show.id } } } },
      orderBy: { seatNumber: 'asc' },
      skip: w.seat,
      take: spec.seats,
    });
    w.seat += spec.seats;
    for (const seat of seats) {
      await prisma.bookingSeat.create({
        data: {
          bookingId: row.id,
          showId: spec.show.id,
          seatId: seat.id,
          seatCategoryId: category.id,
          status: spec.status === 'CANCELLED' ? 'RELEASED' : 'SOLD',
          heldUntil: new Date(),
          unitPrice: 1,
          taxRateBps: 0,
          taxAmount: 0,
        },
      });
    }
    return row;
  };
  /** Ends the show and writes the ledger, as the worker would. */
  const finish = async (w: World, show: { id: string }) => {
    const start = new Date('2022-01-01T00:00:00.000Z');
    const at = minutes(start, ++showSeq * 200);
    await prisma.show.update({
      where: { id: show.id },
      data: { startsAt: at, endsAt: minutes(at, 150), status: 'COMPLETED' },
    });
    await prisma.booking.updateMany({
      where: { showId: show.id, status: 'CONFIRMED' },
      data: { status: 'COMPLETED', completedAt: new Date() },
    });
    await recognition.recogniseDue(w.company.id);
  };

  // India days used below. Nov 10 in India runs from 2026-11-09T18:30Z to 2026-11-10T18:30Z.
  const D10_LAST = new Date('2026-11-10T18:29:59.000Z'); // 23:59:59 on the 10th, India
  const D11_FIRST = new Date('2026-11-10T18:30:00.000Z'); // 00:00:00 on the 11th, India
  const D10_NOON = new Date('2026-11-10T06:30:00.000Z');
  const BEFORE = new Date('2026-11-09T18:29:59.000Z'); // the 9th, India

  beforeAll(async () => {
    prisma = createTestPrisma();
    await runSeed(prisma, {
      adminEmail: process.env['SEED_ADMIN_EMAIL']!,
      adminPassword: process.env['SEED_ADMIN_PASSWORD']!,
    });
    ({ app } = await createApp());
    await app.listen(0);
    http = request(app.getHttpServer());
    recognition = new LedgerRecognitionService(prisma as never);

    const superAdmin = await createAccount(prisma, 'SUPER_ADMIN');
    adminId = superAdmin.id;
    admin = await login(superAdmin.email);
    const customer = await createAccount(prisma, 'CLIENT');
    customerId = customer.id;
    customerToken = await login(customer.email);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe("a company's sales report", () => {
    let w: World;
    let other: World;
    const PERIOD = 'from=2026-11-10&to=2026-11-11';
    // b1 CONFIRMED (show ahead), 2 seats: 40000 - 4000 discount + 10000 food + 6980 tax = 52980
    // b2 COMPLETED (show over), 1 seat: 20000 + 3600 tax = 23600
    // b3 CANCELLED, fully refunded: 20000 + 3600 = 23600 paid and refunded
    // b4 CANCELLED, 5000 refunded: 20000 + 3600 = 23600 paid
    let report: {
      totals: Record<string, number>;
      byDay: { date: string }[];
      byTheater: unknown[];
      byMovie: unknown[];
      period: unknown;
      theaterId: unknown;
    };

    beforeAll(async () => {
      w = await world();
      other = await world();
      await booking(w, {
        show: w.s1,
        seats: 2,
        seatsSubtotal: 40000,
        discount: 4000,
        food: 10000,
        tax: 6980,
        status: 'CONFIRMED',
        confirmedAt: D10_LAST,
      });
      const b2 = await booking(w, {
        show: w.s2,
        seats: 1,
        seatsSubtotal: 20000,
        tax: 3600,
        status: 'COMPLETED',
        confirmedAt: D11_FIRST,
      });
      await booking(w, {
        show: w.s2,
        seats: 1,
        seatsSubtotal: 20000,
        tax: 3600,
        status: 'CANCELLED',
        confirmedAt: D10_NOON,
        refunded: 23600,
      });
      const b4 = await booking(w, {
        show: w.s2,
        seats: 1,
        seatsSubtotal: 20000,
        tax: 3600,
        status: 'CANCELLED',
        confirmedAt: D10_NOON,
        refunded: 5000,
      });
      await booking(w, {
        show: w.s1,
        seats: 1,
        seatsSubtotal: 20000,
        tax: 3600,
        status: 'CONFIRMED',
        confirmedAt: D10_NOON,
        paid: 0,
      }); // nothing paid: not a sale
      await booking(w, {
        show: w.s1,
        seats: 1,
        seatsSubtotal: 99999,
        tax: 0,
        status: 'CONFIRMED',
        confirmedAt: BEFORE,
      }); // the 9th: outside
      await booking(other, {
        show: other.s1,
        seats: 1,
        seatsSubtotal: 77777,
        tax: 0,
        status: 'CONFIRMED',
        confirmedAt: D10_NOON,
      }); // another company
      void b2;
      void b4;
      await finish(w, w.s2); // show 2 ends: b2 and b4 are recognised in the ledger
      report = (
        await get(w.owner, `/v1/admin/reports/sales?${PERIOD}`).expect(200)
      ).body.data;
    });

    it('adds up what was sold in the period, to the paise', () => {
      expect(report.period).toEqual({ from: '2026-11-10', to: '2026-11-11' });
      expect(report.theaterId).toBeNull();
      expect(report.totals).toEqual({
        bookings: 4, // b1, b2, b3, b4: the free one and the one from the 9th are out
        seatsSold: 3, // b1's 2 and b2's 1: cancelled bookings' seats are not counted
        grossSales: 52980 + 23600 + 23600 + 23600,
        refunded: 23600 + 5000,
        netSales: 52980 + 23600 + 23600 + 23600 - (23600 + 5000),
        ticketSales: 36000 + 20000 + 20000 + 20000, // seats after discount, before tax
        foodSales: 10000,
        taxCollected: 6980 + 3600 * 3,
        discountsGiven: 4000,
      });
    });

    it('splits by India day, with 23:59:59 on one day and midnight on the next', () => {
      expect(report.byDay).toEqual(
        [
          {
            date: '2026-11-10',
            bookings: 3,
            seatsSold: 2,
            grossSales: 52980 + 23600 + 23600,
            refunded: 23600 + 5000,
            netSales: 52980 + 47200 - 28600,
          },
          {
            date: '2026-11-11',
            bookings: 1,
            seatsSold: 1,
            grossSales: 23600,
            refunded: 0,
            netSales: 23600,
          },
        ].map((d) => ({ ...d })),
      );
    });

    it('splits by theater and by movie, biggest first, and every split adds up to the totals', () => {
      const sum = (rows: Record<string, number>[], key: string) =>
        rows.reduce((n, r) => n + (r[key] ?? 0), 0);
      const byTheater = report.byTheater as {
        theater: { id: string; name: string };
        grossSales: number;
        bookings: number;
      }[];
      const byMovie = report.byMovie as {
        movie: { id: string; title: string };
        grossSales: number;
        bookings: number;
      }[];
      expect(byTheater.map((t) => t.theater.id)).toEqual([w.t2.id, w.t1.id]); // 70800 then 52980
      expect(byTheater[0]).toMatchObject({
        theater: { name: w.t2.name },
        bookings: 3,
        grossSales: 70800,
      });
      expect(byMovie.map((m) => m.movie.id)).toEqual([w.m2.id, w.m1.id]);
      for (const rows of [byTheater, byMovie, report.byDay]) {
        expect(sum(rows as never, 'grossSales')).toBe(
          report.totals['grossSales'],
        );
        expect(sum(rows as never, 'bookings')).toBe(report.totals['bookings']);
      }
    });

    it('can be limited to one theater', async () => {
      const res = (
        await get(
          w.owner,
          `/v1/admin/reports/sales?${PERIOD}&theaterId=${w.t1.id}`,
        ).expect(200)
      ).body.data;
      expect(res.theaterId).toBe(w.t1.id);
      expect(res.totals).toMatchObject({
        bookings: 1,
        grossSales: 52980,
        seatsSold: 2,
      });
      expect(res.byTheater).toHaveLength(1);
    });

    it('never shows commission or the company share', () => {
      expect(JSON.stringify(report)).not.toMatch(/commission|share|income/i);
    });

    it('sees only its own company', async () => {
      const mine = (
        await get(other.owner, `/v1/admin/reports/sales?${PERIOD}`).expect(200)
      ).body.data;
      expect(mine.totals).toMatchObject({ bookings: 1, grossSales: 77777 });
      await get(
        other.owner,
        `/v1/admin/reports/sales?${PERIOD}&theaterId=${w.t1.id}`,
      ).expect(404);
      await get(
        w.owner,
        `/v1/admin/reports/sales?${PERIOD}&theaterId=${randomUUID()}`,
      ).expect(404);
    });

    it('is empty, not an error, for a period with no sales', async () => {
      const res = (
        await get(
          w.owner,
          '/v1/admin/reports/sales?from=2020-01-01&to=2020-01-31',
        ).expect(200)
      ).body.data;
      expect(res.totals).toEqual({
        bookings: 0,
        seatsSold: 0,
        grossSales: 0,
        refunded: 0,
        netSales: 0,
        ticketSales: 0,
        foodSales: 0,
        taxCollected: 0,
        discountsGiven: 0,
      });
      expect(res.byDay).toEqual([]);
      expect(res.byTheater).toEqual([]);
    });

    it('defaults to the last 30 days ending today, and checks the dates', async () => {
      const res = (await get(w.owner, '/v1/admin/reports/sales').expect(200))
        .body.data;
      const days =
        (new Date(`${res.period.to}T00:00:00Z`).getTime() -
          new Date(`${res.period.from}T00:00:00Z`).getTime()) /
        86_400_000;
      expect(days).toBe(29);
      for (const bad of [
        'from=2026-02-30',
        'from=nope',
        'to=2026-13-01',
        'from=2026-11-10&to=2026-11-09',
        'from=2024-01-01&to=2026-01-01',
        'theaterId=nope',
      ]) {
        const r = await get(w.owner, `/v1/admin/reports/sales?${bad}`).expect(
          422,
        );
        expect(r.body.code).toBe('VALIDATION_FAILED');
      }
    });

    it('needs the report.read permission, so maintenance staff and customers cannot see it', async () => {
      const staff = await login(
        (
          await createAccount(prisma, 'STAFF', {
            companyId: w.company.id,
            roleName: 'MAINTENANCE_STAFF',
          })
        ).email,
      );
      await get(staff, `/v1/admin/reports/sales?${PERIOD}`).expect(403);
      await get(customerToken, `/v1/admin/reports/sales?${PERIOD}`).expect(403);
      await http.get(`/v1/admin/reports/sales?${PERIOD}`).expect(401);
      const viaAdmin = await http
        .get(`/v1/admin/reports/sales?${PERIOD}`)
        .set({ Authorization: `Bearer ${admin}`, 'X-Company-Id': w.company.id })
        .expect(200);
      expect(viaAdmin.body.data.totals.bookings).toBe(4);
    });
  });

  describe('the platform sales report', () => {
    let w: World;
    let other: World;
    const PERIOD = 'from=2026-11-10&to=2026-11-11';
    type Row = {
      company: { id: string };
      grossSales: number;
      commissionEarned: number;
      commissionPending: number;
      companyShare: number;
    };
    let report: {
      totals: Record<string, number>;
      byCompany: Row[];
      byDay: unknown[];
      memberships: Record<string, number>;
    };
    const paidOf = (parts: {
      seats: number;
      discount?: number;
      food?: number;
      tax: number;
    }) => parts.seats - (parts.discount ?? 0) + (parts.food ?? 0) + parts.tax;

    beforeAll(async () => {
      w = await world();
      other = await world(0); // a company that takes no commission
      // Confirmed, show ahead: nothing earned yet, commission and share are expected.
      await booking(w, {
        show: w.s1,
        seats: 2,
        seatsSubtotal: 40000,
        discount: 4000,
        food: 10000,
        tax: 6980,
        status: 'CONFIRMED',
        confirmedAt: D10_NOON,
      });
      // Show over: recognised in the ledger.
      await booking(w, {
        show: w.s2,
        seats: 1,
        seatsSubtotal: 20000,
        tax: 3600,
        status: 'COMPLETED',
        confirmedAt: D10_NOON,
      });
      await booking(other, {
        show: other.s1,
        seats: 1,
        seatsSubtotal: 30000,
        tax: 5400,
        status: 'COMPLETED',
        confirmedAt: D11_FIRST,
      });
      await finish(w, w.s2);
      await finish(other, other.s1);
      report = (
        await get(
          admin,
          `/v1/platform/reports/sales?companyId=${w.company.id}&${PERIOD}`,
        ).expect(200)
      ).body.data;
    });

    it('adds the commission earned on finished shows, the commission expected on the rest, and the company share', () => {
      const expectedPending =
        applyBps(36000, COMMISSION_BPS) + applyBps(10000, COMMISSION_BPS); // ticket and food apart
      const earned = applyBps(20000, COMMISSION_BPS);
      const pendingPaid = paidOf({
        seats: 40000,
        discount: 4000,
        food: 10000,
        tax: 6980,
      });
      expect(report.totals).toMatchObject({
        bookings: 2,
        grossSales: pendingPaid + 23600,
        commissionEarned: earned,
        commissionPending: expectedPending,
        // Share: what the ledger owes for the finished show, plus the rest of the pending booking.
        companyShare: 23600 - earned + (pendingPaid - expectedPending),
      });
    });

    it('agrees with the ledger: commission earned is exactly what the ledger booked as platform income', async () => {
      const rows = await prisma.ledgerEntry.aggregate({
        where: {
          companyId: w.company.id,
          account: 'PLATFORM_INCOME',
          booking: {
            confirmedAt: {
              gte: new Date('2026-11-09T18:30:00Z'),
              lt: new Date('2026-11-11T18:30:00Z'),
            },
          },
        },
        _sum: { amount: true },
      });
      expect(report.totals['commissionEarned']).toBe(rows._sum.amount);
    });

    it('splits by company, and a company that takes no commission earns the platform nothing', async () => {
      const all = (
        await get(admin, `/v1/platform/reports/sales?${PERIOD}`).expect(200)
      ).body.data as typeof report;
      const mine = all.byCompany.find((c) => c.company.id === w.company.id)!;
      const theirs = all.byCompany.find(
        (c) => c.company.id === other.company.id,
      )!;
      expect(mine.commissionEarned).toBe(report.totals['commissionEarned']);
      expect(theirs).toMatchObject({
        grossSales: 35400,
        commissionEarned: 0,
        commissionPending: 0,
        companyShare: 35400,
      });
      // Every split adds up to the total, whoever else shares the database.
      expect(all.byCompany.reduce((n, c) => n + c.grossSales, 0)).toBe(
        all.totals['grossSales'],
      );
      expect(all.byCompany.reduce((n, c) => n + c.commissionEarned, 0)).toBe(
        all.totals['commissionEarned'],
      );
      expect(all.byCompany.reduce((n, c) => n + c.companyShare, 0)).toBe(
        all.totals['companyShare'],
      );
      expect(report.byCompany).toHaveLength(1);
    });

    it('every paise is the company’s or the platform’s: share plus commission equals what was paid', () => {
      const {
        grossSales,
        refunded,
        commissionEarned,
        commissionPending,
        companyShare,
      } = report.totals as Record<string, number>;
      expect(companyShare + commissionEarned + commissionPending).toBe(
        grossSales - (refunded ?? 0),
      );
    });

    it('counts memberships by the day they became active, with their commission', async () => {
      const buyer = await createAccount(prisma, 'CLIENT');
      const plan = await prisma.membershipPlan.create({
        data: {
          name: `Plan ${uid()}`,
          durationDays: 365,
          discountBps: 1000,
          benefits: 'x',
          suggestedPrice: 1,
        },
      });
      const offer = await prisma.companyMembershipOffer.create({
        data: { companyId: w.company.id, planId: plan.id, price: 100000 },
      });
      const m = await prisma.customerMembership.create({
        data: {
          customerId: buyer.id,
          companyId: w.company.id,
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
          customerMembershipId: m.id,
          customerId: buyer.id,
          amount: 118000,
          provider: 'mock',
          providerRef: `order_${uid()}`,
          status: 'SUCCEEDED',
        },
      });
      await app.get(MembershipActivationService).onPaymentSucceeded(payment.id);

      const today = new Date(Date.now() + 330 * 60_000)
        .toISOString()
        .slice(0, 10);
      const res = (
        await get(
          admin,
          `/v1/platform/reports/sales?companyId=${w.company.id}&from=${today}&to=${today}`,
        ).expect(200)
      ).body.data;
      expect(res.memberships).toEqual({
        sold: 1,
        sales: 100000,
        taxCollected: 18000,
        commission: applyBps(100000, COMMISSION_BPS),
      });
      // Not in the earlier period.
      expect(report.memberships).toEqual({
        sold: 0,
        sales: 0,
        taxCollected: 0,
        commission: 0,
      });
    });

    it('answers 404 for an unknown company, checks the period, and is only for the super admin', async () => {
      await get(
        admin,
        `/v1/platform/reports/sales?companyId=${randomUUID()}`,
      ).expect(404);
      await get(
        admin,
        '/v1/platform/reports/sales?from=2026-11-10&to=2026-11-01',
      ).expect(422);
      await get(admin, '/v1/platform/reports/sales?companyId=nope').expect(422);
      await get(w.owner, '/v1/platform/reports/sales').expect(403);
      await get(customerToken, '/v1/platform/reports/sales').expect(403);
      await http.get('/v1/platform/reports/sales').expect(401);
    });
  });

  describe('the dashboard', () => {
    it('has every figure, as whole numbers', async () => {
      const d = (await get(admin, '/v1/platform/dashboard').expect(200)).body
        .data;
      for (const key of [
        'platformIncome',
        'pendingNotYetEarned',
        'payableToCompanies',
        'customers',
        'salesToday',
        'activeMemberships',
      ]) {
        expect(Number.isInteger(d[key])).toBe(true);
      }
      expect(d.companies.total).toBe(
        d.companies.active + d.companies.suspended,
      );
      for (const key of ['confirmed', 'completed', 'cancelled', 'paidToday']) {
        expect(Number.isInteger(d.bookings[key])).toBe(true);
        expect(d.bookings[key]).toBeGreaterThanOrEqual(0);
      }
    });

    it('moves when money moves: income, companies and today’s sales', async () => {
      const before = (await get(admin, '/v1/platform/dashboard').expect(200))
        .body.data;
      const w = await world();
      await prisma.ledgerEntry.create({
        data: {
          account: 'PLATFORM_INCOME',
          entryType: 'ADJUSTMENT',
          companyId: w.company.id,
          amount: 777,
          memo: 'dashboard test',
          createdBy: adminId,
        },
      });
      await booking(w, {
        show: w.s1,
        seats: 1,
        seatsSubtotal: 20000,
        tax: 3600,
        status: 'CONFIRMED',
        confirmedAt: new Date(),
      });
      const after = (await get(admin, '/v1/platform/dashboard').expect(200))
        .body.data;

      // Other tests share this database, so only figures that never go down can be compared:
      // income, companies and what was paid today. (The count of confirmed bookings and the
      // pending total do go down as other tests finish shows; they are checked per company in
      // the balance tests.)
      expect(
        after.platformIncome - before.platformIncome,
      ).toBeGreaterThanOrEqual(777);
      expect(
        after.companies.total - before.companies.total,
      ).toBeGreaterThanOrEqual(1);
      expect(
        after.bookings.paidToday - before.bookings.paidToday,
      ).toBeGreaterThanOrEqual(1);
      expect(after.salesToday - before.salesToday).toBeGreaterThanOrEqual(
        23600,
      );
    });

    it('counts a suspended company apart, and the three counts always add up', async () => {
      const w = await world();
      await prisma.company.update({
        where: { id: w.company.id },
        data: { status: 'SUSPENDED' },
      });
      const d = (await get(admin, '/v1/platform/dashboard').expect(200)).body
        .data;
      // Other tests create companies at the same time, so only what must hold whatever they do.
      expect(d.companies.suspended).toBeGreaterThanOrEqual(1);
      expect(d.companies.total).toBe(
        d.companies.active + d.companies.suspended,
      );
    });

    it('is only for the super admin', async () => {
      const w = await world();
      await get(w.owner, '/v1/platform/dashboard').expect(403);
      await get(customerToken, '/v1/platform/dashboard').expect(403);
      await http.get('/v1/platform/dashboard').expect(401);
    });
  });
});
