/** The booking is paid and confirmed; its ticket exists. Triggers the confirmation email. */
export const BOOKING_CONFIRMED = 'booking.confirmed';
/**
 * A payment arrived that could not confirm its booking (seats gone, show closed). A full
 * refund is owed and the customer is told. The refund itself is executed by the refunds
 * milestone from the `refunds` row this leaves in `PENDING`.
 */
export const BOOKING_CONFIRMATION_FAILED = 'booking.confirmation_failed';
