import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client.js';

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;

export interface SeatToClaim {
  seatId: string;
  seatCategoryId: string;
  unitPrice: number;
  discountAmount: number;
  taxRateBps: number;
  taxAmount: number;
}

/**
 * The one place that decides who gets a seat. The partial unique index
 * `booking_seats_one_active_per_show_seat` allows one HELD or SOLD row per (show, seat), so
 * `INSERT ... ON CONFLICT DO NOTHING` is the lock: of any number of concurrent claims on a
 * seat exactly one inserts, and the others see it missing from `RETURNING`. When a claim
 * is waiting on another transaction's uncommitted insert, Postgres holds it until that
 * transaction ends and then re-checks, so a loser never double-books.
 */
@Injectable()
export class SeatClaimRepository {
  /**
   * Tries to hold every seat for the booking. Returns the seats that could not be had.
   * Seats go in id order so two bookings that overlap lock them in the same order and
   * cannot deadlock each other.
   */
  async claim(
    db: Db,
    input: {
      bookingId: string;
      showId: string;
      heldUntil: Date;
      seats: readonly SeatToClaim[];
      /** `SOLD` re-claims seats for a booking that is being confirmed after its hold ran out. */
      status?: 'HELD' | 'SOLD';
    },
  ): Promise<string[]> {
    const seats = [...input.seats].sort((a, b) =>
      a.seatId < b.seatId ? -1 : 1,
    );
    const col = <T>(pick: (seat: SeatToClaim) => T) => seats.map(pick);

    const won = await db.$queryRaw<{ seat_id: string }[]>(Prisma.sql`
      INSERT INTO booking_seats
        (id, booking_id, show_id, seat_id, seat_category_id, status, held_until,
         unit_price, discount_amount, tax_rate_bps, tax_amount, updated_at)
      SELECT
        t.id, ${input.bookingId}::uuid, ${input.showId}::uuid, t.seat_id, t.category_id,
        ${input.status ?? 'HELD'}::seat_hold_status, ${input.heldUntil},
        t.unit_price, t.discount, t.tax_rate_bps, t.tax, now()
      FROM unnest(
        ${col(() => randomUUID())}::uuid[],
        ${col((s) => s.seatId)}::uuid[],
        ${col((s) => s.seatCategoryId)}::uuid[],
        ${col((s) => s.unitPrice)}::int[],
        ${col((s) => s.discountAmount)}::int[],
        ${col((s) => s.taxRateBps)}::int[],
        ${col((s) => s.taxAmount)}::int[]
      ) AS t(id, seat_id, category_id, unit_price, discount, tax_rate_bps, tax)
      ON CONFLICT (show_id, seat_id) WHERE status IN ('HELD', 'SOLD') DO NOTHING
      RETURNING seat_id
    `);
    const wonIds = new Set(won.map((row) => row.seat_id));
    return seats.map((s) => s.seatId).filter((id) => !wonIds.has(id));
  }
}
