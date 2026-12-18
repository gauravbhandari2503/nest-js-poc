import type { Prisma } from '../../../generated/prisma/client.js';
import { membershipView } from '../domain/membership-rules.js';
import type { CustomerMembershipDto } from './customer-membership.dto.js';

export const MEMBERSHIP_INCLUDE = {
  company: { select: { id: true, name: true } },
  offer: { select: { plan: { select: { name: true, benefits: true } } } },
  payments: { orderBy: { createdAt: 'desc' }, take: 1 },
} satisfies Prisma.CustomerMembershipInclude;

export type MembershipRow = Prisma.CustomerMembershipGetPayload<{
  include: typeof MEMBERSHIP_INCLUDE;
}>;

export const toCustomerMembershipDto = (
  row: MembershipRow,
  now: Date,
): CustomerMembershipDto => {
  const payment = row.payments[0];
  return {
    id: row.id,
    status: membershipView(row, now),
    company: row.company,
    plan: { name: row.offer.plan.name, benefits: row.offer.plan.benefits },
    discountBps: row.discountBps,
    durationDays: row.durationDays,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    pricePaid: row.pricePaid,
    taxAmount: row.taxAmount,
    payment: payment
      ? {
          id: payment.id,
          provider: payment.provider,
          orderId: payment.providerRef,
          amount: payment.amount,
          currency: payment.currency,
          status: payment.status,
        }
      : null,
    createdAt: row.createdAt,
  };
};
