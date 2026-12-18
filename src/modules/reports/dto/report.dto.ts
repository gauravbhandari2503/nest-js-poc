import { IsOptional, IsUUID, Matches } from 'class-validator';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const MESSAGE = 'must be a date like 2026-11-30';

export class SalesReportQueryDto {
  /** First India day, `YYYY-MM-DD`. Default: 29 days before `to`. */
  @IsOptional()
  @Matches(DATE_ONLY, { message: MESSAGE })
  from?: string;

  /** Last India day, included. Default: today. At most 366 days from `from`. */
  @IsOptional()
  @Matches(DATE_ONLY, { message: MESSAGE })
  to?: string;
}

export class AdminSalesReportQueryDto extends SalesReportQueryDto {
  /** Only this theater of the company. */
  @IsOptional()
  @IsUUID()
  theaterId?: string;
}

export class PlatformSalesReportQueryDto extends SalesReportQueryDto {
  /** Only this company. Default: all of them. */
  @IsOptional()
  @IsUUID()
  companyId?: string;
}

/** What was sold, all in paise. `netSales` is what was paid less what was refunded. */
export class SalesBucketDto {
  /** Paid bookings sold in the period (confirmed, completed or later cancelled). */
  bookings: number;
  /** Seats still booked: those of cancelled bookings are not counted. */
  seatsSold: number;
  /** Everything customers paid. */
  grossSales: number;
  refunded: number;
  netSales: number;
}

export class SalesTotalsDto extends SalesBucketDto {
  /** Seats after any membership discount, before tax. */
  ticketSales: number;
  /** Food before tax. */
  foodSales: number;
  /** Tax collected on tickets and food (passed on to the company). */
  taxCollected: number;
  /** Membership discounts given on seats. */
  discountsGiven: number;
}

export class SalesPeriodDto {
  /** First India day, `YYYY-MM-DD`. */
  from: string;
  /** Last India day, included. */
  to: string;
}

export class SalesByDayDto extends SalesBucketDto {
  /** The India day a booking was paid on, `YYYY-MM-DD`. */
  date: string;
}

export class SalesByTheaterDto extends SalesBucketDto {
  theater: { id: string; name: string };
}

export class SalesByMovieDto extends SalesBucketDto {
  movie: { id: string; title: string };
}

/** The company's own sales report. Never shows the platform's commission. */
export class AdminSalesReportDto {
  period: SalesPeriodDto;
  /** Set when the report was limited to one theater. */
  theaterId: string | null;
  totals: SalesTotalsDto;
  byDay: SalesByDayDto[];
  byTheater: SalesByTheaterDto[];
  byMovie: SalesByMovieDto[];
}

/** What the platform earns and what companies are owed, in paise. */
export class CommissionDto {
  /** Commission on shows that have ended: already platform income. */
  commissionEarned: number;
  /** Commission expected on paid bookings whose show has not ended yet. */
  commissionPending: number;
  /** The company's share (earned and expected), tax included. */
  companyShare: number;
}

export class PlatformTotalsDto extends SalesTotalsDto implements CommissionDto {
  commissionEarned: number;
  commissionPending: number;
  companyShare: number;
}

export class PlatformByCompanyDto
  extends SalesBucketDto
  implements CommissionDto
{
  company: { id: string; name: string };
  commissionEarned: number;
  commissionPending: number;
  companyShare: number;
}

export class MembershipSalesDto {
  /** Memberships that became active in the period. */
  sold: number;
  /** Their prices before tax. */
  sales: number;
  taxCollected: number;
  /** The platform's commission on them (income as soon as they were paid). */
  commission: number;
}

export class PlatformSalesReportDto {
  period: SalesPeriodDto;
  companyId: string | null;
  totals: PlatformTotalsDto;
  byDay: SalesByDayDto[];
  byCompany: PlatformByCompanyDto[];
  memberships: MembershipSalesDto;
}

export class DashboardDto {
  /** Everything the platform has earned: commission, membership commission, registration fees. */
  platformIncome: number;
  /** Paid by customers for shows that have not ended: held by the platform, not earned yet. */
  pendingNotYetEarned: number;
  /** What companies are owed right now, less payouts already made. */
  payableToCompanies: number;
  companies: { total: number; active: number; suspended: number };
  customers: number;
  bookings: {
    confirmed: number;
    completed: number;
    cancelled: number;
    /** Paid today (India time). */
    paidToday: number;
  };
  /** Paid by customers today (India time), in paise. */
  salesToday: number;
  /** Memberships active right now. */
  activeMemberships: number;
}
