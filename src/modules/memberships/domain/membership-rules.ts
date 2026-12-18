export type MembershipStatusValue = 'PENDING' | 'ACTIVE' | 'FAILED';
/** What a customer sees: an active membership past its end date reads as expired. */
export type MembershipView = MembershipStatusValue | 'EXPIRED';

/** A membership payment that has not settled within this long is given up on (a later success still counts). */
export const PENDING_WINDOW_MINUTES = 30;

import { applyBps } from '../../../common/utils/money/index.js';

const DAY_MS = 86_400_000;

/** When a membership that starts at `startsAt` ends: `durationDays` later. */
export const membershipEnd = (startsAt: Date, durationDays: number): Date =>
  new Date(startsAt.getTime() + durationDays * DAY_MS);

interface MembershipTimes {
  status: MembershipStatusValue;
  startsAt: Date | null;
  endsAt: Date | null;
}

/** True while the membership gives its discount: paid, started and not yet ended. */
export const isInForce = (m: MembershipTimes, now: Date): boolean =>
  m.status === 'ACTIVE' &&
  m.startsAt !== null &&
  m.endsAt !== null &&
  m.startsAt <= now &&
  now < m.endsAt;

export const membershipView = (
  m: MembershipTimes,
  now: Date,
): MembershipView =>
  m.status === 'ACTIVE' && m.endsAt !== null && now >= m.endsAt
    ? 'EXPIRED'
    : m.status;

/** An unpaid purchase still counts as "in progress" for this long. */
export const isPurchaseInProgress = (
  m: { status: MembershipStatusValue; createdAt: Date },
  now: Date,
): boolean =>
  m.status === 'PENDING' &&
  now.getTime() - m.createdAt.getTime() < PENDING_WINDOW_MINUTES * 60_000;

/** `INV-M-` plus the last 10 characters of the membership id: unique, and the same on a replay. */
export const membershipInvoiceNumber = (membershipId: string): string =>
  `INV-M-${membershipId.replace(/-/g, '').slice(-10).toUpperCase()}`;

export interface MembershipLedgerLine {
  account: 'COMPANY_PAYABLE' | 'PLATFORM_INCOME';
  entryType: 'MEMBERSHIP_PAYOUT' | 'MEMBERSHIP_COMMISSION';
  amount: number;
}

/**
 * Who gets what from a membership sale, once it is paid. The platform keeps its commission on
 * the price (not on the tax); the company is owed the rest, tax included. The lines add up
 * to `price + tax`, and a line of zero is left out.
 */
export function membershipLedgerLines(
  price: number,
  tax: number,
  commissionBps: number,
): MembershipLedgerLine[] {
  const commission = applyBps(price, commissionBps);
  const lines: MembershipLedgerLine[] = [
    {
      account: 'COMPANY_PAYABLE',
      entryType: 'MEMBERSHIP_PAYOUT',
      amount: price + tax - commission,
    },
    {
      account: 'PLATFORM_INCOME',
      entryType: 'MEMBERSHIP_COMMISSION',
      amount: commission,
    },
  ];
  return lines.filter((line) => line.amount !== 0);
}
