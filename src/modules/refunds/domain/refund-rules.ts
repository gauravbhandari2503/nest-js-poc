import type { RefundRequestStatus } from '../../../generated/prisma/client.js';

const NEXT: Record<RefundRequestStatus, readonly RefundRequestStatus[]> = {
  REQUESTED: ['APPROVED', 'REJECTED'],
  APPROVED: ['REFUNDED'],
  REJECTED: [],
  REFUNDED: [],
};

/** Requested -> Approved or Rejected -> (Approved) Refunded. Nothing else is allowed. */
export const canTransition = (
  from: RefundRequestStatus,
  to: RefundRequestStatus,
): boolean => NEXT[from].includes(to);

/** Paise that can still be refunded on a booking: what was paid, less what already went back. */
export const refundable = (
  paidAmount: number,
  refundedAmount: number,
): number => Math.max(0, paidAmount - refundedAmount);

/** The last moment a customer can ask for a refund: `cutoffHours` before the show starts. */
export const refundDeadline = (showStartsAt: Date, cutoffHours: number): Date =>
  new Date(showStartsAt.getTime() - cutoffHours * 3_600_000);

export interface RefundEligibilityInput {
  bookingStatus: string;
  ticketStatus: string | null;
  paidAmount: number;
  showStartsAt: Date;
  cutoffHours: number;
  now: Date;
}

/**
 * Why a customer cannot ask for a refund on this booking, or null if they can. The answer
 * is the message shown to them. A request must come in at least `cutoffHours` before the
 * show starts. (Staff may still decide a request that was made in time until the show
 * ends; after that no refund is possible, which keeps recognised commission from ever
 * being reversed.)
 */
export function refundBlocker(input: RefundEligibilityInput): string | null {
  if (input.bookingStatus !== 'CONFIRMED') {
    return 'Only a paid, confirmed booking can be refunded';
  }
  if (input.paidAmount <= 0) return 'Nothing was paid for this booking';
  if (input.now > refundDeadline(input.showStartsAt, input.cutoffHours)) {
    return `Refunds can only be requested up to ${input.cutoffHours} hours before the show starts`;
  }
  if (input.ticketStatus === 'USED') {
    return 'This ticket has already been used at the gate';
  }
  return null;
}

/** The amount staff may approve: at least 1 paise and no more than what is still refundable. */
export function approvalAmountProblem(
  amount: number,
  paidAmount: number,
  refundedAmount: number,
): 'too-small' | 'exceeds-paid' | null {
  if (!Number.isInteger(amount) || amount < 1) return 'too-small';
  return amount > refundable(paidAmount, refundedAmount)
    ? 'exceeds-paid'
    : null;
}
