import { Module } from '@nestjs/common';
import { BookingMailHandler } from './jobs/booking-mail.handler.js';
import { PaymentOutcomeHandler } from './jobs/payment-outcome.handler.js';
import { SeatClaimRepository } from './repositories/seat-claim.repository.js';
import { BookingConfirmationService } from './services/booking-confirmation.service.js';
import { InvoiceService } from './services/invoice.service.js';
import { QrSigner } from './services/qr-signer.js';
import { TicketService } from './services/ticket.service.js';

/** Imported by `WorkerModule`: confirms bookings when payments settle, and sends their emails. */
@Module({
  providers: [
    PaymentOutcomeHandler,
    BookingMailHandler,
    BookingConfirmationService,
    SeatClaimRepository,
    TicketService,
    InvoiceService,
    QrSigner,
  ],
})
export class BookingJobsModule {}
