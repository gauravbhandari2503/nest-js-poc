import { Prisma } from '../../../generated/prisma/client.js';
import type { ReportPeriod } from '../domain/report-period.js';

export interface SalesScope {
  companyId?: string;
  /** Limit to these theaters (staff who are not the owner). */
  theaterIds?: readonly string[];
  theaterId?: string;
}

/**
 * The paid bookings of a period, one row each, with everything a report adds up. Used by
 * every sales report so they always agree.
 *
 * - The period is by the moment the booking was paid (`confirmed_at`), in India days.
 * - Free bookings (nothing paid) are left out.
 * - `earned_*` come from the ledger (shows that have ended); `pending_*` are worked out for
 *   confirmed bookings whose show has not ended yet, with the same rounding as the ledger
 *   (commission on the pre-tax parts, half up, ticket and food apart).
 */
export function salesCte(scope: SalesScope, period: ReportPeriod): Prisma.Sql {
  const filters: Prisma.Sql[] = [];
  if (scope.companyId)
    filters.push(Prisma.sql`AND b.company_id = ${scope.companyId}::uuid`);
  if (scope.theaterId)
    filters.push(Prisma.sql`AND t.id = ${scope.theaterId}::uuid`);
  if (scope.theaterIds) {
    filters.push(
      scope.theaterIds.length === 0
        ? Prisma.sql`AND FALSE`
        : Prisma.sql`AND t.id IN (${Prisma.join(scope.theaterIds.map((id) => Prisma.sql`${id}::uuid`))})`,
    );
  }
  return Prisma.sql`
    WITH base AS (
      SELECT
        b.id, b.company_id, c.name AS company_name,
        t.id AS theater_id, t.name AS theater_name,
        m.id AS movie_id, m.title AS movie_title,
        b.status, b.paid_amount, b.refunded_amount,
        (b.seats_subtotal - b.discount_amount) AS ticket_sales,
        b.food_subtotal AS food_sales,
        b.tax_amount, b.discount_amount,
        (b.confirmed_at + interval '330 minutes')::date AS day,
        CASE WHEN b.status IN ('CONFIRMED', 'COMPLETED')
          THEN (SELECT count(*) FROM booking_seats bs
                WHERE bs.booking_id = b.id AND bs.status IN ('HELD', 'SOLD'))
          ELSE 0 END AS seats,
        COALESCE((SELECT SUM(le.amount) FROM ledger_entries le
                  WHERE le.booking_id = b.id AND le.account = 'PLATFORM_INCOME'), 0) AS earned_commission,
        COALESCE((SELECT SUM(le.amount) FROM ledger_entries le
                  WHERE le.booking_id = b.id AND le.account = 'COMPANY_PAYABLE'), 0) AS earned_share,
        CASE WHEN b.status = 'CONFIRMED'
          THEN ((2::bigint * (b.seats_subtotal - b.discount_amount) * b.commission_bps + 10000) / 20000)
             + ((2::bigint * b.food_subtotal * b.commission_bps + 10000) / 20000)
          ELSE 0 END AS pending_commission
      FROM bookings b
      JOIN shows s ON s.id = b.show_id
      JOIN screens sc ON sc.id = s.screen_id
      JOIN theaters t ON t.id = sc.theater_id
      JOIN movies m ON m.id = s.movie_id
      JOIN companies c ON c.id = b.company_id
      WHERE b.paid_amount > 0
        AND b.status IN ('CONFIRMED', 'COMPLETED', 'CANCELLED')
        AND b.confirmed_at >= ${period.start}
        AND b.confirmed_at < ${period.end}
        ${filters.length > 0 ? Prisma.join(filters, ' ') : Prisma.empty}
    ),
    scoped AS (
      SELECT base.*,
        CASE WHEN status = 'CONFIRMED'
          THEN paid_amount - refunded_amount - pending_commission ELSE 0 END AS pending_share
      FROM base
    )`;
}

/** The sums every report row carries. */
export const MEASURES = Prisma.sql`
  count(*)::bigint AS bookings,
  COALESCE(SUM(seats), 0)::bigint AS seats,
  COALESCE(SUM(paid_amount), 0)::bigint AS gross,
  COALESCE(SUM(refunded_amount), 0)::bigint AS refunded,
  COALESCE(SUM(ticket_sales), 0)::bigint AS ticket_sales,
  COALESCE(SUM(food_sales), 0)::bigint AS food_sales,
  COALESCE(SUM(tax_amount), 0)::bigint AS tax,
  COALESCE(SUM(discount_amount), 0)::bigint AS discounts,
  COALESCE(SUM(earned_commission), 0)::bigint AS earned_commission,
  COALESCE(SUM(pending_commission), 0)::bigint AS pending_commission,
  COALESCE(SUM(earned_share), 0)::bigint AS earned_share,
  COALESCE(SUM(pending_share), 0)::bigint AS pending_share`;

export interface MeasureRow {
  bookings: bigint;
  seats: bigint;
  gross: bigint;
  refunded: bigint;
  ticket_sales: bigint;
  food_sales: bigint;
  tax: bigint;
  discounts: bigint;
  earned_commission: bigint;
  pending_commission: bigint;
  earned_share: bigint;
  pending_share: bigint;
}

const n = (value: bigint | number | null | undefined): number =>
  Number(value ?? 0);

export const bucketOf = (row: MeasureRow) => ({
  bookings: n(row.bookings),
  seatsSold: n(row.seats),
  grossSales: n(row.gross),
  refunded: n(row.refunded),
  netSales: n(row.gross) - n(row.refunded),
});

export const totalsOf = (row: MeasureRow) => ({
  ...bucketOf(row),
  ticketSales: n(row.ticket_sales),
  foodSales: n(row.food_sales),
  taxCollected: n(row.tax),
  discountsGiven: n(row.discounts),
});

export const commissionOf = (row: MeasureRow) => ({
  commissionEarned: n(row.earned_commission),
  commissionPending: n(row.pending_commission),
  companyShare: n(row.earned_share) + n(row.pending_share),
});

export { n as toNumber };
