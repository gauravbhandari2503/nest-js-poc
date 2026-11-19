import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';

export const BOOKING_EXPIRY_QUEUE = 'booking-expiry';
export const SWEEP_JOB = 'sweep';
export const EXPIRE_JOB = 'expire';
const SWEEP_EVERY_MS = 60_000;

/**
 * Hands hold expiry to the queue: one delayed job per booking (fires when the hold ends)
 * and a sweep every minute that catches anything the delayed job missed (Redis restarted,
 * job lost). Neither is needed for correctness; see `BookingExpiryService`.
 */
@Injectable()
export class BookingExpiryScheduler implements OnModuleInit {
  private readonly logger = new Logger(BookingExpiryScheduler.name);

  constructor(
    @InjectQueue(BOOKING_EXPIRY_QUEUE) private readonly queue: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.queue.upsertJobScheduler(
        'booking-expiry-sweep',
        { every: SWEEP_EVERY_MS },
        { name: SWEEP_JOB, opts: { removeOnComplete: true, removeOnFail: 50 } },
      );
    } catch (error) {
      this.logger.error(`Could not schedule the hold sweep: ${String(error)}`);
    }
  }

  /** Best effort: a failure here is logged and the sweep covers it. */
  async scheduleExpiry(bookingId: string, heldUntil: Date): Promise<void> {
    try {
      await this.queue.add(
        EXPIRE_JOB,
        { bookingId },
        {
          jobId: `expire-${bookingId}`,
          delay: Math.max(0, heldUntil.getTime() - Date.now()) + 1_000,
          removeOnComplete: true,
          removeOnFail: 50,
        },
      );
    } catch (error) {
      this.logger.warn(
        `Could not schedule expiry of booking ${bookingId}: ${String(error)}`,
      );
    }
  }
}
