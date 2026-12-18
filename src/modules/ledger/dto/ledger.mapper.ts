import type { Prisma } from '../../../generated/prisma/client.js';
import type { LedgerEntryDto, SettlementDto } from './ledger.dto.js';

export const SETTLEMENT_INCLUDE = {
  company: { select: { id: true, name: true } },
  recorder: { select: { id: true, fullName: true } },
} satisfies Prisma.SettlementInclude;

export const ENTRY_INCLUDE = {
  company: { select: { id: true, name: true } },
} satisfies Prisma.LedgerEntryInclude;

type SettlementRow = Prisma.SettlementGetPayload<{
  include: typeof SETTLEMENT_INCLUDE;
}>;
type EntryRow = Prisma.LedgerEntryGetPayload<{
  include: typeof ENTRY_INCLUDE;
}>;

const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

export const toSettlementDto = (row: SettlementRow): SettlementDto => ({
  id: row.id,
  company: row.company,
  amount: row.amount,
  periodStart: dateOnly(row.periodStart),
  periodEnd: dateOnly(row.periodEnd),
  bankReference: row.bankReference,
  paidAt: row.paidAt,
  recordedBy: row.recorder,
  note: row.note,
  createdAt: row.createdAt,
});

export const toLedgerEntryDto = (row: EntryRow): LedgerEntryDto => ({
  id: row.id,
  account: row.account,
  entryType: row.entryType,
  amount: row.amount,
  company: row.company,
  bookingId: row.bookingId,
  customerMembershipId: row.customerMembershipId,
  settlementId: row.settlementId,
  memo: row.memo,
  createdAt: row.createdAt,
});
