import { createHmac, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Env } from '../../../config/env.validation.js';
import {
  checkWebhookSignature,
  safeEqualHex,
  signWebhook,
} from '../domain/webhook-signature.js';
import {
  type GatewayEvent,
  type GatewayOrder,
  type GatewayOrderInput,
  type GatewayRefund,
  type GatewayRefundInput,
  PaymentGateway,
  type WebhookInput,
} from './payment-gateway.js';

export type MockOutcome = 'success' | 'failure';

export interface WebhookRequest {
  rawBody: string;
  signature: string;
  timestamp: string;
}

const eventSchema = z.object({
  eventId: z.string().min(1).max(200),
  type: z.enum(['payment.succeeded', 'payment.failed']),
  providerRef: z.string().min(1).max(200),
  amount: z.number().int().nonnegative(),
  reason: z.string().max(500).optional(),
});

/**
 * A stand-in gateway for development and tests. It makes up order ids and can build the
 * same kind of signed webhook a real one sends, so the whole pay-and-confirm path is
 * exercised without a provider account.
 */
@Injectable()
export class MockPaymentGateway extends PaymentGateway {
  readonly name = 'mock';
  private readonly secret: string;

  constructor(config: ConfigService<Env, true>) {
    super();
    this.secret = config.get('PAYMENT_WEBHOOK_SECRET', { infer: true });
  }

  createOrder(_input: GatewayOrderInput): Promise<GatewayOrder> {
    return Promise.resolve({
      providerRef: `order_${randomBytes(9).toString('base64url')}`,
    });
  }

  /** Always succeeds, with a stable id per idempotency key (like a real gateway). */
  refund(input: GatewayRefundInput): Promise<GatewayRefund> {
    return Promise.resolve({ providerRef: `rfnd_${input.idempotencyKey}` });
  }

  parseWebhook(input: WebhookInput): GatewayEvent | null {
    const check = input.rawBody
      ? checkWebhookSignature({
          secret: this.secret,
          signature: input.headers['x-signature'],
          timestamp: input.headers['x-timestamp'],
          rawBody: input.rawBody,
        })
      : 'bad-signature';
    if (check !== 'ok') {
      throw new DomainError(
        ErrorCode.Unauthenticated,
        check === 'stale'
          ? 'Webhook timestamp is outside the allowed window'
          : 'Invalid webhook signature',
      );
    }
    let body: unknown;
    try {
      body = JSON.parse(input.rawBody!.toString('utf8'));
    } catch {
      body = null;
    }
    const parsed = eventSchema.safeParse(body);
    if (!parsed.success) {
      throw new DomainError(
        ErrorCode.ValidationFailed,
        'Webhook payload is not valid',
      );
    }
    return parsed.data;
  }

  verifyCheckout(input: {
    orderId: string;
    paymentId: string;
    signature: string;
  }): boolean {
    return safeEqualHex(
      this.checkoutSignature(input.orderId, input.paymentId),
      input.signature,
    );
  }

  /** What the "gateway" would hand the browser after a successful payment. */
  checkoutSignature(orderId: string, paymentId: string): string {
    return createHmac('sha256', this.secret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');
  }

  publicConfig() {
    return { provider: this.name, keyId: null };
  }

  /** The webhook the gateway would send when the customer finishes paying (or fails to). */
  signedEvent(input: {
    providerRef: string;
    amount: number;
    outcome: MockOutcome;
    /** Same id on a repeat makes the "gateway" redeliver the same event. */
    eventId?: string;
    now?: Date;
  }): WebhookRequest {
    const rawBody = JSON.stringify({
      eventId: input.eventId ?? `evt_${randomBytes(9).toString('base64url')}`,
      type:
        input.outcome === 'success' ? 'payment.succeeded' : 'payment.failed',
      providerRef: input.providerRef,
      amount: input.amount,
      ...(input.outcome === 'failure' ? { reason: 'Payment declined' } : {}),
    });
    const timestamp = Math.floor((input.now ?? new Date()).getTime() / 1000);
    return {
      rawBody,
      timestamp: String(timestamp),
      signature: signWebhook(this.secret, timestamp, rawBody),
    };
  }
}
