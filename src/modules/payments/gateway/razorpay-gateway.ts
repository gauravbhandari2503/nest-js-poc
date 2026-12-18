import { createHmac } from 'node:crypto';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Env } from '../../../config/env.validation.js';
import { safeEqualHex } from '../domain/webhook-signature.js';
import {
  type GatewayEvent,
  type GatewayOrder,
  type GatewayOrderInput,
  type GatewayRefund,
  type GatewayRefundInput,
  PaymentGateway,
  type WebhookInput,
} from './payment-gateway.js';

const API = 'https://api.razorpay.com/v1';
const ORDERS_URL = `${API}/orders`;
const TIMEOUT_MS = 10_000;

interface PaymentEntity {
  id?: string;
  order_id?: string;
  amount?: number;
  error_description?: string;
}
interface RazorpayWebhook {
  event?: string;
  payload?: {
    payment?: { entity?: PaymentEntity };
    order?: { entity?: { id?: string; amount?: number } };
  };
}

/**
 * Razorpay Standard Checkout. Orders are created with the REST API (no SDK needed); the
 * browser pays in Razorpay's modal and hands back a signature we verify with the key
 * secret; Razorpay also calls our webhook, which we verify with the webhook secret. Either
 * proof alone is enough to settle the payment, and both end in the same idempotent step.
 */
@Injectable()
export class RazorpayGateway
  extends PaymentGateway
  implements OnApplicationBootstrap
{
  readonly name = 'razorpay';
  private readonly logger = new Logger(RazorpayGateway.name);
  private readonly keyId: string | undefined;
  private readonly keySecret: string | undefined;
  private readonly webhookSecret: string | undefined;
  private readonly selected: boolean;

  constructor(config: ConfigService<Env, true>) {
    super();
    this.selected =
      config.get('PAYMENT_PROVIDER', { infer: true }) === 'razorpay';
    this.keyId = config.get('RAZORPAY_KEY_ID', { infer: true });
    this.keySecret = config.get('RAZORPAY_KEY_SECRET', { infer: true });
    this.webhookSecret = config.get('RAZORPAY_WEBHOOK_SECRET', { infer: true });
  }

  /**
   * When Razorpay is the configured provider, checks the keys once at startup and says so in
   * the log if they are refused. Without it, rotated or mistyped keys only show up as a
   * generic "payment provider unavailable" the first time someone books. Never stops the app.
   */
  onApplicationBootstrap(): void {
    // In the background: Razorpay takes about six seconds to refuse bad keys, and the app
    // should not wait for that to start.
    if (this.selected) void this.checkKeys();
  }

  /** The key check itself; public so tests can wait for it. */
  async checkKeys(): Promise<void> {
    if (!this.keyId || !this.keySecret) {
      this.logger.error(
        'PAYMENT_PROVIDER=razorpay but RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are not set: bookings will fail with 502',
      );
      return;
    }
    try {
      const response = await fetch(`${ORDERS_URL}?count=1`, {
        headers: { authorization: this.authorization() },
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 401) {
        this.logger.error(
          `Razorpay REJECTED the configured keys (${this.keyId}): 401 Authentication failed. ` +
            'Bookings will fail with 502 PAYMENT_PROVIDER_UNAVAILABLE until RAZORPAY_KEY_ID and ' +
            'RAZORPAY_KEY_SECRET are replaced with current keys from the Razorpay dashboard.',
        );
      } else if (!response.ok) {
        this.logger.warn(
          `Razorpay answered ${response.status} to the startup key check`,
        );
      } else {
        this.logger.log(`Razorpay keys accepted (${this.keyId})`);
      }
    } catch (error) {
      this.logger.warn(
        `Could not reach Razorpay to check the keys: ${String(error)}`,
      );
    }
  }

  async createOrder(input: GatewayOrderInput): Promise<GatewayOrder> {
    if (!this.keyId || !this.keySecret) {
      throw new Error('Razorpay keys are not configured');
    }
    const response = await fetch(ORDERS_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`,
      },
      // Razorpay's receipt is at most 40 characters.
      body: JSON.stringify({
        amount: input.amount,
        currency: input.currency,
        receipt: input.receipt.slice(0, 40),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      // The body names the problem (bad key, amount under 100 paise...); keep it in the log only.
      this.logger.error(
        `Razorpay order failed: ${response.status} ${await response.text()}`,
      );
      throw new Error(`Razorpay answered ${response.status}`);
    }
    const order = (await response.json()) as { id?: string };
    if (!order.id) throw new Error('Razorpay returned no order id');
    return { providerRef: order.id };
  }

  /**
   * Refunds work on a Razorpay payment id, which we do not store (only the order id), so
   * the captured payment is looked up from the order first. `X-Refund-Idempotency` makes a
   * retry of the same refund harmless.
   */
  async refund(input: GatewayRefundInput): Promise<GatewayRefund> {
    const paymentsOfOrder = await this.call<{
      items?: { id: string; status: string }[];
    }>(`${ORDERS_URL}/${encodeURIComponent(input.orderId)}/payments`);
    const captured = paymentsOfOrder.items?.find(
      (p) => p.status === 'captured',
    );
    if (!captured) {
      throw new Error(
        `Order ${input.orderId} has no captured payment to refund`,
      );
    }
    const refund = await this.call<{ id?: string }>(
      `${API}/payments/${captured.id}/refund`,
      {
        method: 'POST',
        headers: { 'x-refund-idempotency': input.idempotencyKey },
        body: JSON.stringify({
          amount: input.amount,
          speed: 'normal',
          receipt: input.idempotencyKey.slice(0, 40),
        }),
      },
    );
    if (!refund.id) throw new Error('Razorpay returned no refund id');
    return { providerRef: refund.id };
  }

  /** One authenticated call; the reply body stays in the log, never in the thrown message. */
  private async call<T>(
    url: string,
    init: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
    } = {},
  ): Promise<T> {
    if (!this.keyId || !this.keySecret) {
      throw new Error('Razorpay keys are not configured');
    }
    const response = await fetch(url, {
      method: init.method ?? 'GET',
      headers: {
        'content-type': 'application/json',
        authorization: this.authorization(),
        ...init.headers,
      },
      body: init.body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      this.logger.error(
        `Razorpay ${init.method ?? 'GET'} ${url.replace(API, '')} failed: ${response.status} ${await response.text()}`,
      );
      throw new Error(`Razorpay answered ${response.status}`);
    }
    return (await response.json()) as T;
  }

  private authorization(): string {
    return `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`;
  }

  parseWebhook(input: WebhookInput): GatewayEvent | null {
    const signature = input.headers['x-razorpay-signature'];
    if (
      !this.webhookSecret ||
      !input.rawBody ||
      !signature ||
      !safeEqualHex(
        createHmac('sha256', this.webhookSecret)
          .update(input.rawBody)
          .digest('hex'),
        signature,
      )
    ) {
      throw new DomainError(
        ErrorCode.Unauthenticated,
        'Invalid webhook signature',
      );
    }
    const eventId = input.headers['x-razorpay-event-id'];
    if (!eventId) {
      throw new DomainError(
        ErrorCode.ValidationFailed,
        'Webhook is missing its event id',
      );
    }

    let body: RazorpayWebhook;
    try {
      body = JSON.parse(input.rawBody.toString('utf8')) as RazorpayWebhook;
    } catch {
      throw new DomainError(
        ErrorCode.ValidationFailed,
        'Webhook payload is not valid',
      );
    }
    const payment = body.payload?.payment?.entity;
    const providerRef = payment?.order_id ?? body.payload?.order?.entity?.id;
    const amount = payment?.amount ?? body.payload?.order?.entity?.amount;

    switch (body.event) {
      // `order.paid` and `payment.captured` both arrive for one payment; the second is a no-op.
      case 'payment.captured':
      case 'order.paid':
        return providerRef && Number.isInteger(amount)
          ? { eventId, type: 'payment.succeeded', providerRef, amount: amount! }
          : null;
      case 'payment.failed':
        return providerRef && Number.isInteger(amount)
          ? {
              eventId,
              type: 'payment.failed',
              providerRef,
              amount: amount!,
              reason: payment?.error_description?.slice(0, 500),
            }
          : null;
      default:
        return null; // authorized, refund.* ...: genuine, but nothing for us to do
    }
  }

  verifyCheckout(input: {
    orderId: string;
    paymentId: string;
    signature: string;
  }): boolean {
    if (!this.keySecret) return false;
    return safeEqualHex(
      createHmac('sha256', this.keySecret)
        .update(`${input.orderId}|${input.paymentId}`)
        .digest('hex'),
      input.signature,
    );
  }

  publicConfig() {
    return { provider: this.name, keyId: this.keyId ?? null };
  }
}
