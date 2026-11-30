import { Injectable, Logger } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { OutboxService } from '../../../infra/outbox/outbox.service.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import {
  PAYMENT_FAILED,
  PAYMENT_SUCCEEDED,
} from '../constants/payment-events.js';
import {
  type GatewayEvent,
  PaymentGateway,
} from '../gateway/payment-gateway.js';

export interface WebhookResult {
  /** True when this event id was seen before: nothing was changed. */
  duplicate: boolean;
}

/**
 * The inbox for gateway events. The order of work is the whole point:
 *
 * 1. verify the signature over the raw bytes (before parsing anything);
 * 2. in one transaction, record the event id (`UNIQUE (provider, event_id)`), change the
 *    payment, and write the outbox event. A redelivery finds the id taken and does nothing;
 * 3. answer 200. Confirming the booking happens afterwards, from the outbox.
 */
@Injectable()
export class PaymentWebhookService {
  private readonly logger = new Logger(PaymentWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly gateway: PaymentGateway,
  ) {}

  /** A webhook from the gateway: verified and parsed by the gateway adapter, then stored. */
  async ingest(input: {
    provider: string;
    rawBody: Buffer | string | undefined;
    headers: Record<string, string | undefined>;
  }): Promise<WebhookResult> {
    if (input.provider !== this.gateway.name) {
      throw new DomainError(ErrorCode.NotFound, 'Unknown payment provider');
    }
    const event = this.gateway.parseWebhook({
      rawBody: input.rawBody,
      headers: input.headers,
    });
    if (!event) return { duplicate: false }; // genuine, but not something we act on
    return this.store(event);
  }

  /**
   * The browser's proof that checkout finished: the gateway's signature over this order and
   * payment, made with our secret, so only the gateway can have produced it. It settles the
   * payment through the same inbox as a webhook (own event id, same state guards), which
   * lets the booking confirm without waiting for the webhook. Someone else's payment is a 404.
   */
  async verifyCheckout(
    customerId: string,
    paymentId: string,
    proof: { orderId: string; paymentId: string; signature: string },
  ): Promise<WebhookResult> {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, customerId, provider: this.gateway.name },
    });
    if (!payment)
      throw new DomainError(ErrorCode.NotFound, 'Payment not found');

    const genuine =
      proof.orderId === payment.providerRef &&
      this.gateway.verifyCheckout(proof);
    if (!genuine) {
      throw new DomainError(
        ErrorCode.ValidationFailed,
        'Request validation failed',
        {
          errors: [
            { field: 'signature', message: 'does not match this payment' },
          ],
        },
      );
    }
    return this.store({
      eventId: `checkout_${proof.paymentId}`,
      type: 'payment.succeeded',
      providerRef: payment.providerRef,
      // The order was created for exactly this amount, and the gateway cannot take another.
      amount: payment.amount,
    });
  }

  /**
   * In one transaction: record the event id (`UNIQUE (provider, event_id)`), change the
   * payment, write the outbox event. A redelivery finds the id taken and does nothing.
   * Confirming the booking happens afterwards, from the outbox.
   */
  private store(event: GatewayEvent): Promise<WebhookResult> {
    const provider = this.gateway.name;
    return this.prisma.$transaction(async (tx) => {
      const stored = await tx.paymentWebhookEvent.createMany({
        data: [
          {
            provider,
            eventId: event.eventId,
            type: event.type,
            payload: event as unknown as Prisma.InputJsonValue,
          },
        ],
        skipDuplicates: true,
      });
      if (stored.count === 0) return { duplicate: true };

      await this.apply(tx, provider, event);
      await tx.paymentWebhookEvent.update({
        where: { provider_eventId: { provider, eventId: event.eventId } },
        data: { processedAt: new Date() },
      });
      return { duplicate: false };
    });
  }

  private async apply(
    tx: Prisma.TransactionClient,
    provider: string,
    event: GatewayEvent,
  ): Promise<void> {
    const payment = await tx.payment.findUnique({
      where: {
        provider_providerRef: { provider, providerRef: event.providerRef },
      },
    });
    if (!payment) {
      this.logger.warn(`Webhook ${event.eventId} names an unknown order`);
      return;
    }

    if (event.type === PAYMENT_SUCCEEDED) {
      if (event.amount !== payment.amount) {
        // Never confirm on an amount we did not ask for. Left for a human.
        this.logger.error(
          `Payment ${payment.id}: gateway reports ${event.amount}, expected ${payment.amount}`,
        );
        return;
      }
      // A late success after a recorded failure still counts: the money was taken.
      const { count } = await tx.payment.updateMany({
        where: { id: payment.id, status: { in: ['INITIATED', 'FAILED'] } },
        data: { status: 'SUCCEEDED', failureReason: null },
      });
      if (count === 0) return;
      await this.outbox.add(tx, {
        type: PAYMENT_SUCCEEDED,
        aggregateId: payment.id,
        data: { paymentId: payment.id },
      });
      return;
    }

    const { count } = await tx.payment.updateMany({
      where: { id: payment.id, status: 'INITIATED' },
      data: {
        status: 'FAILED',
        failureReason: event.reason ?? 'Payment failed',
      },
    });
    if (count === 0) return; // already settled: a failure never undoes a success
    await this.outbox.add(tx, {
      type: PAYMENT_FAILED,
      aggregateId: payment.id,
      data: { paymentId: payment.id },
    });
  }
}
