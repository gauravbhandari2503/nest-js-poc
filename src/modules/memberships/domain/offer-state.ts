/**
 * Where a company stands with a plan it opted into:
 * - `ACTIVE`: on sale to customers.
 * - `INACTIVE`: the owner switched it off. No new sales; existing members keep their
 *   benefits. The owner can switch it back on at any time.
 * - `TERMINATED`: the super admin approved an opt-out request. The only way out of a plan.
 */
export type OfferState = 'ACTIVE' | 'INACTIVE' | 'TERMINATED';

export function offerState(offer: {
  isActive: boolean;
  terminatedAt: Date | null;
}): OfferState {
  if (offer.terminatedAt) return 'TERMINATED';
  return offer.isActive ? 'ACTIVE' : 'INACTIVE';
}

/** A company may ask to leave a plan only while it is opted in (active or switched off). */
export const canRequestOptOut = (state: OfferState): boolean =>
  state !== 'TERMINATED';
