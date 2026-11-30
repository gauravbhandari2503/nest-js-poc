/** A refund row exists and money should be sent back (payload: `refundId`). */
export const REFUND_CREATED = 'refund.created';
/** The gateway confirmed the refund (payload: `refundId`). Triggers the customer's email. */
export const REFUND_SUCCEEDED = 'refund.succeeded';
/** Staff decided a customer's request (payload: `requestId`). Triggers the customer's email. */
export const REFUND_REQUEST_DECIDED = 'refund_request.decided';
/** A cancelled show's booking was cancelled and refunded (payload: `bookingId`). */
export const BOOKING_SHOW_CANCELLED = 'booking.show_cancelled';
