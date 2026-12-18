import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { MembershipsModule } from '../memberships/index.js';
import { PaymentsModule } from '../payments/index.js';
import { PricingModule } from '../pricing/index.js';
import { AdminBookingsController } from './controllers/admin-bookings.controller.js';
import { AdminTicketsController } from './controllers/admin-tickets.controller.js';
import { ClientTicketsController } from './controllers/client-tickets.controller.js';
import { PlatformBookingsController } from './controllers/platform-bookings.controller.js';
import { ClientBookingsController } from './controllers/client-bookings.controller.js';
import { PublicSeatMapController } from './controllers/public-seat-map.controller.js';
import { BookingExpiryProcessor } from './queues/booking-expiry.processor.js';
import {
  BOOKING_EXPIRY_QUEUE,
  BookingExpiryScheduler,
} from './queues/booking-expiry.scheduler.js';
import { ClientBookingQueries } from './queries/client-booking.queries.js';
import { ClientTicketQueries } from './queries/client-ticket.queries.js';
import { StaffBookingQueries } from './queries/staff-booking.queries.js';
import { SeatMapQueries } from './queries/seat-map.queries.js';
import { SeatClaimRepository } from './repositories/seat-claim.repository.js';
import { BookingCancellationService } from './services/booking-cancellation.service.js';
import { BookingCheckoutService } from './services/booking-checkout.service.js';
import { BookingConfirmationService } from './services/booking-confirmation.service.js';
import { InvoiceService } from './services/invoice.service.js';
import { QrSigner } from './services/qr-signer.js';
import { TicketService } from './services/ticket.service.js';
import { TicketVerificationService } from './services/ticket-verification.service.js';
import { BookingExpiryService } from './services/booking-expiry.service.js';

@Module({
  imports: [
    PricingModule,
    PaymentsModule,
    MembershipsModule,
    BullModule.registerQueue({ name: BOOKING_EXPIRY_QUEUE }),
  ],
  controllers: [
    ClientBookingsController,
    ClientTicketsController,
    PublicSeatMapController,
    AdminBookingsController,
    AdminTicketsController,
    PlatformBookingsController,
  ],
  providers: [
    BookingCheckoutService,
    BookingCancellationService,
    BookingExpiryService,
    BookingExpiryScheduler,
    BookingExpiryProcessor,
    SeatClaimRepository,
    ClientBookingQueries,
    SeatMapQueries,
    ClientTicketQueries,
    StaffBookingQueries,
    BookingConfirmationService,
    TicketService,
    InvoiceService,
    QrSigner,
    TicketVerificationService,
  ],
})
export class BookingModule {}
