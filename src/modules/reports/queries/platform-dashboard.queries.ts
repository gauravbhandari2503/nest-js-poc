import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { istDay } from '../domain/report-period.js';
import type { DashboardDto } from '../dto/report.dto.js';

/** The super admin's front page. Every figure has one definition, written next to it. */
@Injectable()
export class PlatformDashboardQueries {
  constructor(private readonly prisma: PrismaService) {}

  async get(now = new Date()): Promise<DashboardDto> {
    const today = new Date(`${istDay(now)}T00:00:00.000Z`);
    const todayStart = new Date(today.getTime() - 330 * 60_000);
    const todayEnd = new Date(todayStart.getTime() + 86_400_000);
    const paidToday: Prisma.BookingWhereInput = {
      paidAmount: { gt: 0 },
      status: { in: ['CONFIRMED', 'COMPLETED', 'CANCELLED'] },
      confirmedAt: { gte: todayStart, lt: todayEnd },
    };

    const [
      income,
      payable,
      pending,
      companies,
      customers,
      byStatus,
      todaySales,
      activeMemberships,
    ] = await Promise.all([
      // Platform income: every PLATFORM_INCOME entry (commissions and registration fees).
      this.prisma.ledgerEntry.aggregate({
        where: { account: 'PLATFORM_INCOME' },
        _sum: { amount: true },
      }),
      // Payable: owed to companies right now, payouts already taken off.
      this.prisma.ledgerEntry.aggregate({
        where: { account: 'COMPANY_PAYABLE' },
        _sum: { amount: true },
      }),
      // Pending: what customers paid for shows that have not ended, less refunds.
      this.prisma.booking.aggregate({
        where: { status: 'CONFIRMED' },
        _sum: { paidAmount: true, refundedAmount: true },
      }),
      this.prisma.company.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.user.count({ where: { kind: 'CLIENT', status: 'ACTIVE' } }),
      this.prisma.booking.groupBy({
        by: ['status'],
        where: { status: { in: ['CONFIRMED', 'COMPLETED', 'CANCELLED'] } },
        _count: { _all: true },
      }),
      this.prisma.booking.aggregate({
        where: paidToday,
        _sum: { paidAmount: true },
        _count: { _all: true },
      }),
      this.prisma.customerMembership.count({
        where: {
          status: 'ACTIVE',
          startsAt: { lte: now },
          endsAt: { gt: now },
        },
      }),
    ]);

    const companyCount = (status: string) =>
      companies.find((c) => c.status === status)?._count._all ?? 0;
    const bookingCount = (status: string) =>
      byStatus.find((b) => b.status === status)?._count._all ?? 0;

    return {
      platformIncome: income._sum.amount ?? 0,
      pendingNotYetEarned:
        (pending._sum.paidAmount ?? 0) - (pending._sum.refundedAmount ?? 0),
      payableToCompanies: payable._sum.amount ?? 0,
      companies: {
        total: companyCount('ACTIVE') + companyCount('SUSPENDED'),
        active: companyCount('ACTIVE'),
        suspended: companyCount('SUSPENDED'),
      },
      customers,
      bookings: {
        confirmed: bookingCount('CONFIRMED'),
        completed: bookingCount('COMPLETED'),
        cancelled: bookingCount('CANCELLED'),
        paidToday: todaySales._count._all,
      },
      salesToday: todaySales._sum.paidAmount ?? 0,
      activeMemberships,
    };
  }
}
