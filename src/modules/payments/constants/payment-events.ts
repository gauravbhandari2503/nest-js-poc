/** Outbox events `payments` emits. It does not know who listens: `booking` subscribes. */
export const PAYMENT_SUCCEEDED = 'payment.succeeded';
export const PAYMENT_FAILED = 'payment.failed';
