import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { PricingModule } from '../pricing/index.js';
import { ClientBookingsController } from './controllers/client-bookings.controller.js';
import { PublicSeatMapController } from './controllers/public-seat-map.controller.js';
import { BookingExpiryProcessor } from './queues/booking-expiry.processor.js';
import {
  BOOKING_EXPIRY_QUEUE,
  BookingExpiryScheduler,
} from './queues/booking-expiry.scheduler.js';
import { ClientBookingQueries } from './queries/client-booking.queries.js';
import { SeatMapQueries } from './queries/seat-map.queries.js';
import { SeatClaimRepository } from './repositories/seat-claim.repository.js';
import { BookingCancellationService } from './services/booking-cancellation.service.js';
import { BookingCheckoutService } from './services/booking-checkout.service.js';
import { BookingExpiryService } from './services/booking-expiry.service.js';

@Module({
  imports: [
    PricingModule,
    BullModule.registerQueue({ name: BOOKING_EXPIRY_QUEUE }),
  ],
  controllers: [ClientBookingsController, PublicSeatMapController],
  providers: [
    BookingCheckoutService,
    BookingCancellationService,
    BookingExpiryService,
    BookingExpiryScheduler,
    BookingExpiryProcessor,
    SeatClaimRepository,
    ClientBookingQueries,
    SeatMapQueries,
  ],
})
export class BookingModule {}
