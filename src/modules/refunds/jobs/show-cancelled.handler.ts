import { Injectable, OnModuleInit } from '@nestjs/common';
import { OutboxHandlerRegistry } from '../../../infra/outbox/outbox-handler.registry.js';
import type {
  OutboxHandler,
  OutboxMessage,
} from '../../../infra/outbox/outbox.types.js';
import { SHOW_CANCELLED } from '../../shows/index.js';
import { ShowCancellationRefundService } from '../services/show-cancellation-refund.service.js';

/** A company cancelled a show: cancel and refund every booking for it. */
@Injectable()
export class ShowCancelledHandler implements OutboxHandler, OnModuleInit {
  readonly types = [SHOW_CANCELLED];

  constructor(
    private readonly registry: OutboxHandlerRegistry,
    private readonly refunds: ShowCancellationRefundService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async handle(message: OutboxMessage): Promise<void> {
    const { showId } = message.data;
    if (typeof showId === 'string') await this.refunds.refundShow(showId);
  }
}
