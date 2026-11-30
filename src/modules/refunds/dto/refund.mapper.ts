import type { Prisma } from '../../../generated/prisma/client.js';
import type { AdminRefundRequestDto, RefundRequestDto } from './refund.dto.js';
import { refundable } from '../domain/refund-rules.js';

export const REFUND_REQUEST_INCLUDE = {
  requester: { select: { fullName: true } },
  booking: {
    include: {
      show: {
        select: {
          startsAt: true,
          movie: { select: { title: true } },
          screen: {
            select: {
              theater: {
                select: {
                  id: true,
                  name: true,
                  company: { select: { refundPolicy: true } },
                },
              },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.RefundRequestInclude;

export type RefundRequestRow = Prisma.RefundRequestGetPayload<{
  include: typeof REFUND_REQUEST_INCLUDE;
}>;

export const toRefundRequestDto = (
  row: RefundRequestRow,
): RefundRequestDto => ({
  id: row.id,
  status: row.status,
  reason: row.reason,
  approvedAmount: row.approvedAmount,
  decisionNote: row.decisionNote,
  decidedAt: row.decidedAt,
  createdAt: row.createdAt,
  booking: {
    id: row.booking.id,
    reference: row.booking.reference,
    movieTitle: row.booking.show.movie.title,
    theaterName: row.booking.show.screen.theater.name,
    startsAt: row.booking.show.startsAt,
    totalAmount: row.booking.totalAmount,
    paidAmount: row.booking.paidAmount,
    refundedAmount: row.booking.refundedAmount,
  },
  refundPolicy: row.booking.show.screen.theater.company.refundPolicy,
});

export const toAdminRefundRequestDto = (
  row: RefundRequestRow,
): AdminRefundRequestDto => ({
  ...toRefundRequestDto(row),
  customer: { fullName: row.requester.fullName },
  maxRefundable: refundable(row.booking.paidAmount, row.booking.refundedAmount),
});
