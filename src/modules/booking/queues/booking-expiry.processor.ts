import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { BookingExpiryService } from '../services/booking-expiry.service.js';
import {
  BOOKING_EXPIRY_QUEUE,
  EXPIRE_JOB,
} from './booking-expiry.scheduler.js';

@Processor(BOOKING_EXPIRY_QUEUE)
export class BookingExpiryProcessor extends WorkerHost {
  constructor(private readonly expiry: BookingExpiryService) {
    super();
  }

  async process(job: Job<{ bookingId?: string }>): Promise<number> {
    if (job.name === EXPIRE_JOB && job.data.bookingId) {
      return this.expiry.expireOne(job.data.bookingId);
    }
    return this.expiry.sweep();
  }
}
