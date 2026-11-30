import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';

type Db = Pick<Prisma.TransactionClient, 'booking' | 'bookingSeat'>;

/** Sweeps are bounded so one run never holds a long transaction. */
const SWEEP_BATCH = 500;

/**
 * Lets go of holds nobody paid for. This is housekeeping: a seat whose hold ran out is
 * already claimable by someone else (checkout releases what it collides with), so a late
 * sweeper only delays the booking's status, never a sale.
 */
@Injectable()
export class BookingExpiryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Marks the given pending bookings expired if (and only if) their deadline has passed,
   * and releases their held seats. A booking that was paid in the meantime is no longer
   * PENDING, so neither it nor its seats are touched. Returns how many expired.
   */
  async expireBookings(
    db: Db,
    bookingIds: readonly string[],
    now: Date,
  ): Promise<number> {
    if (bookingIds.length === 0) return 0;
    const { count } = await db.booking.updateMany({
      where: {
        id: { in: [...bookingIds] },
        status: 'PENDING',
        heldUntil: { lte: now },
      },
      data: { status: 'EXPIRED' },
    });
    await db.bookingSeat.updateMany({
      where: {
        status: 'HELD',
        booking: { id: { in: [...bookingIds] }, status: 'EXPIRED' },
      },
      data: { status: 'RELEASED' },
    });
    return count;
  }

  /**
   * Lets go of a booking that will not be paid (the gateway was unreachable): expired now,
   * seats released, whatever the deadline. A booking no longer `PENDING` is left alone.
   */
  async release(db: Db, bookingId: string, reason: string): Promise<void> {
    const { count } = await db.booking.updateMany({
      where: { id: bookingId, status: 'PENDING' },
      data: { status: 'EXPIRED', cancelReason: reason },
    });
    if (count === 0) return;
    await db.bookingSeat.updateMany({
      where: { bookingId, status: 'HELD' },
      data: { status: 'RELEASED' },
    });
  }

  /** The per-minute sweep: expires every overdue pending booking, a batch at a time. */
  async sweep(now = new Date()): Promise<number> {
    let total = 0;
    for (;;) {
      const stale = await this.prisma.booking.findMany({
        where: { status: 'PENDING', heldUntil: { lte: now } },
        select: { id: true },
        take: SWEEP_BATCH,
      });
      if (stale.length === 0) return total;
      const done = await this.prisma.$transaction((tx) =>
        this.expireBookings(
          tx,
          stale.map((b) => b.id),
          now,
        ),
      );
      total += done;
      if (stale.length < SWEEP_BATCH || done === 0) return total;
    }
  }

  /** The delayed job for one booking, scheduled when the hold was made. */
  async expireOne(bookingId: string, now = new Date()): Promise<number> {
    return this.prisma.$transaction((tx) =>
      this.expireBookings(tx, [bookingId], now),
    );
  }
}
