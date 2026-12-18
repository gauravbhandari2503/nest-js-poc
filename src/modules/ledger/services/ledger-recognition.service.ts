import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { recognitionLines } from '../domain/recognition.js';

const BATCH = 200;

export type RecognitionResult = 'recognised' | 'waiting' | 'already-done';

/**
 * Turns finished bookings into ledger entries: the company's share becomes payable to it and
 * the platform's commission becomes platform income. Nothing is earned until the show has
 * ended, so a refund before then simply reduces what is kept, and commission is never
 * reversed afterwards.
 *
 * One transaction per booking, under a row lock. The entries and the `ledger_recognised_at`
 * stamp are written together, and the database refuses a second entry of the same type for
 * a booking, so running this twice (or two workers at once) cannot double-count.
 */
@Injectable()
export class LedgerRecognitionService {
  private readonly logger = new Logger(LedgerRecognitionService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Recognises every booking that is due. Returns how many were written. `companyId` limits
   * the run to one company (for tests that share a database; the worker never passes it).
   */
  async recogniseDue(companyId?: string): Promise<number> {
    let done = 0;
    let after: string | undefined;
    for (;;) {
      const batch = await this.prisma.booking.findMany({
        where: {
          ledgerRecognisedAt: null,
          ...(companyId ? { companyId } : {}),
          status: { in: ['COMPLETED', 'CANCELLED'] },
          show: { status: { in: ['COMPLETED', 'CANCELLED'] } },
          ...(after ? { id: { gt: after } } : {}),
        },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: BATCH,
      });
      if (batch.length === 0) return done;
      for (const { id } of batch) {
        try {
          if ((await this.recogniseOne(id)) === 'recognised') done += 1;
        } catch (error) {
          // One bad booking must not stop the rest; it is retried on the next run.
          this.logger.error(
            `Could not recognise booking ${id}: ${String(error)}`,
          );
        }
      }
      after = batch.at(-1)!.id;
      if (batch.length < BATCH) return done;
    }
  }

  async recogniseOne(bookingId: string): Promise<RecognitionResult> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
      const booking = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: {
          show: { select: { status: true } },
          foodLines: { select: { taxAmount: true } },
        },
      });
      if (booking.ledgerRecognisedAt) return 'already-done';

      const retained = booking.paidAmount - booking.refundedAmount;
      const showDone = booking.show.status === 'COMPLETED';
      const showCancelledAndSettled =
        booking.show.status === 'CANCELLED' && retained === 0;
      const eligible =
        (booking.status === 'COMPLETED' && showDone) ||
        (booking.status === 'CANCELLED' &&
          (showDone || showCancelledAndSettled));
      if (!eligible) return 'waiting';

      // A refund still on its way changes what the company keeps: wait for it.
      const onTheWay = await tx.refund.count({
        where: { status: 'PENDING', payment: { bookingId } },
      });
      if (onTheWay > 0) return 'waiting';

      const foodTax = booking.foodLines.reduce((n, l) => n + l.taxAmount, 0);
      const lines = recognitionLines(
        {
          ticketBase: booking.seatsSubtotal - booking.discountAmount,
          ticketTax: booking.taxAmount - foodTax,
          foodBase: booking.foodSubtotal,
          foodTax,
        },
        retained,
        booking.commissionBps,
      );
      if (lines.length > 0) {
        await tx.ledgerEntry.createMany({
          data: lines.map((line) => ({
            account: line.account,
            entryType: line.entryType,
            companyId: booking.companyId,
            amount: line.amount,
            bookingId,
          })),
        });
      }
      // Stamped last, in the same transaction: either all of it happened or none.
      await tx.booking.update({
        where: { id: bookingId },
        data: { ledgerRecognisedAt: new Date() },
      });
      return 'recognised';
    });
  }
}
