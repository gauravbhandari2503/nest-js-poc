import { Injectable, OnModuleInit } from '@nestjs/common';
import { OutboxHandlerRegistry } from '../../../infra/outbox/outbox-handler.registry.js';
import type {
  OutboxHandler,
  OutboxMessage,
} from '../../../infra/outbox/outbox.types.js';
import { PAYMENT_FAILED, PAYMENT_SUCCEEDED } from '../../payments/index.js';
import { BookingConfirmationService } from '../services/booking-confirmation.service.js';

/** Turns a settled payment into a confirmed (or released) booking. */
@Injectable()
export class PaymentOutcomeHandler implements OutboxHandler, OnModuleInit {
  readonly types = [PAYMENT_SUCCEEDED, PAYMENT_FAILED];

  constructor(
    private readonly registry: OutboxHandlerRegistry,
    private readonly confirmation: BookingConfirmationService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async handle(message: OutboxMessage): Promise<void> {
    const { paymentId } = message.data;
    if (typeof paymentId !== 'string') return;
    if (message.type === PAYMENT_SUCCEEDED) {
      await this.confirmation.onPaymentSucceeded(paymentId);
    } else {
      await this.confirmation.onPaymentFailed(paymentId);
    }
  }
}
