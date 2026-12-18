import { Injectable, OnModuleInit } from '@nestjs/common';
import { OutboxHandlerRegistry } from '../../../infra/outbox/outbox-handler.registry.js';
import type {
  OutboxHandler,
  OutboxMessage,
} from '../../../infra/outbox/outbox.types.js';
import { PAYMENT_FAILED, PAYMENT_SUCCEEDED } from '../../payments/index.js';
import { MembershipActivationService } from '../services/membership-activation.service.js';

/** Turns a settled membership payment into an active (or failed) membership. Bookings' payments are left to `booking`. */
@Injectable()
export class MembershipPaymentHandler implements OutboxHandler, OnModuleInit {
  readonly types = [PAYMENT_SUCCEEDED, PAYMENT_FAILED];

  constructor(
    private readonly registry: OutboxHandlerRegistry,
    private readonly activation: MembershipActivationService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async handle(message: OutboxMessage): Promise<void> {
    const { paymentId } = message.data;
    if (typeof paymentId !== 'string') return;
    if (message.type === PAYMENT_SUCCEEDED) {
      await this.activation.onPaymentSucceeded(paymentId);
    } else {
      await this.activation.onPaymentFailed(paymentId);
    }
  }
}
