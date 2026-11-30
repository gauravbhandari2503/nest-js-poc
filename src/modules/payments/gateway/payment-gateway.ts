export interface GatewayOrderInput {
  /** Paise. */
  amount: number;
  currency: 'INR';
  /** Our own reference (the booking reference), so support can find the order at the gateway. */
  receipt: string;
}

export interface GatewayOrder {
  /** The gateway's id for the order; webhooks name it. Stored as `payments.provider_ref`. */
  providerRef: string;
}

export interface GatewayRefundInput {
  /** The gateway's order id of the payment being refunded (`payments.provider_ref`). */
  orderId: string;
  /** Paise: the whole payment or part of it. */
  amount: number;
  /**
   * Our refund id. The gateway treats a repeat with the same key as the same refund, so a
   * retry after a crash or timeout can never pay the customer twice.
   */
  idempotencyKey: string;
}

export interface GatewayRefund {
  providerRef: string;
}

/** A gateway notification, reduced to what we act on. */
export interface GatewayEvent {
  /** Unique per delivery at the gateway; the inbox's dedupe key. */
  eventId: string;
  type: 'payment.succeeded' | 'payment.failed';
  /** The gateway's order id (`payments.provider_ref`). */
  providerRef: string;
  /** Paise. */
  amount: number;
  reason?: string;
}

export interface WebhookInput {
  rawBody: Buffer | string | undefined;
  /** Lower-cased header names. */
  headers: Record<string, string | undefined>;
}

/**
 * The only thing business code knows about a payment provider. Razorpay, Stripe or the mock
 * are subclasses; nothing else changes. Money only ever moves on a verified signature,
 * never on what the browser says.
 */
export abstract class PaymentGateway {
  /** Stored as `payments.provider`; also the `:provider` of the webhook URL. */
  abstract readonly name: string;

  /** Throws if the gateway cannot be reached; the caller maps that to 502. */
  abstract createOrder(input: GatewayOrderInput): Promise<GatewayOrder>;

  /** Sends money back. Throws if the gateway refuses or cannot be reached; callers retry. */
  abstract refund(input: GatewayRefundInput): Promise<GatewayRefund>;

  /**
   * Checks a webhook's signature over the raw bytes and turns it into an event. Throws a
   * `DomainError` (401) for a bad signature. Returns null for a genuine event we do not act on.
   */
  abstract parseWebhook(input: WebhookInput): GatewayEvent | null;

  /**
   * The signature the browser hands back when checkout finishes. True only if it was made
   * with our secret for exactly this order and payment.
   */
  abstract verifyCheckout(input: {
    orderId: string;
    paymentId: string;
    signature: string;
  }): boolean;

  /** What the frontend needs to open the gateway's checkout. Never includes a secret. */
  abstract publicConfig(): { provider: string; keyId: string | null };
}
