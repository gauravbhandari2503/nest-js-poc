import { Injectable, OnModuleInit } from '@nestjs/common';
import { OutboxHandlerRegistry } from '../../../infra/outbox/outbox-handler.registry.js';
import type {
  OutboxHandler,
  OutboxMessage,
} from '../../../infra/outbox/outbox.types.js';
import { BOOKING_CONFIRMATION_FAILED } from '../../booking/index.js';
import { REFUND_CREATED } from '../constants/refund-events.js';
import { RefundExecutionService } from '../services/refund-execution.service.js';

/**
 * Pays refunds back. Two things create a pending refund: staff approving a request or a
 * show being cancelled (`refund.created`), and a payment that arrived too late to confirm
 * its booking (`booking.confirmation_failed`, which names the payment).
 */
@Injectable()
export class RefundExecutionHandler implements OutboxHandler, OnModuleInit {
  readonly types = [REFUND_CREATED, BOOKING_CONFIRMATION_FAILED];

  constructor(
    private readonly registry: OutboxHandlerRegistry,
    private readonly execution: RefundExecutionService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async handle(message: OutboxMessage): Promise<void> {
    const { refundId, paymentId } = message.data;
    if (message.type === REFUND_CREATED && typeof refundId === 'string') {
      await this.execution.execute(refundId);
    } else if (typeof paymentId === 'string') {
      await this.execution.executeForPayment(paymentId);
    }
  }
}
