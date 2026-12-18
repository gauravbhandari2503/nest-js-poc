import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MESSAGE = 'must be a date like 2026-11-30';

/** Money limits: Rs 10 crore in paise. Far above anything real, low enough to catch a typo. */
export const MAX_MONEY_PAISE = 10_000_000_000;

export const LEDGER_ACCOUNTS = ['COMPANY_PAYABLE', 'PLATFORM_INCOME'] as const;
export const LEDGER_ENTRY_TYPES = [
  'TICKET_PAYOUT',
  'TICKET_COMMISSION',
  'FOOD_PAYOUT',
  'FOOD_COMMISSION',
  'MEMBERSHIP_PAYOUT',
  'MEMBERSHIP_COMMISSION',
  'REGISTRATION_FEE',
  'SETTLEMENT',
  'ADJUSTMENT',
] as const;
export type LedgerAccountValue = (typeof LEDGER_ACCOUNTS)[number];
export type LedgerEntryTypeValue = (typeof LEDGER_ENTRY_TYPES)[number];

export class RecordSettlementDto {
  @IsUUID()
  companyId: string;

  /** Paise paid out: at least 1, at most the company's payable balance. */
  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_PAISE)
  amount: number;

  /** The first day this payout covers, `YYYY-MM-DD`. */
  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  periodStart: string;

  /** The last day this payout covers; not before `periodStart`. */
  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  periodEnd: string;

  /** The bank's reference for the transfer. Each reference can be recorded once. */
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  bankReference: string;

  /** When the money was sent (ISO 8601, not in the future). Defaults to now. */
  @IsOptional()
  @IsISO8601()
  paidAt?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class CreateAdjustmentDto {
  @IsUUID()
  companyId: string;

  @IsIn(LEDGER_ACCOUNTS)
  account: LedgerAccountValue;

  /** Signed paise: positive adds to the account, negative takes away. Not zero. */
  @IsInt()
  @Min(-MAX_MONEY_PAISE)
  @Max(MAX_MONEY_PAISE)
  amount: number;

  /** Why. Kept forever next to the entry. */
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  memo: string;
}

export class ListSettlementsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  companyId?: string;
}

export class ListLedgerEntriesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @IsOptional()
  @IsIn(LEDGER_ACCOUNTS)
  account?: LedgerAccountValue;

  @IsOptional()
  @IsIn(LEDGER_ENTRY_TYPES)
  entryType?: LedgerEntryTypeValue;

  @IsOptional()
  @IsUUID()
  bookingId?: string;

  /** Entries made at or after this moment (ISO 8601). */
  @IsOptional()
  @IsISO8601()
  from?: string;

  /** Entries made before this moment (ISO 8601). */
  @IsOptional()
  @IsISO8601()
  to?: string;
}

/** What a company is owed, and what is still held for it. All amounts are paise. */
export class CompanyBalanceDto {
  company: { id: string; name: string };
  /** Owed to the company right now: its share of finished shows and memberships, less payouts. */
  payable: number;
  /** Paid by customers for shows that have not ended yet. Not earned, so not yet payable. */
  pendingNotYetEarned: number;
  /** What the platform has earned from this company: commission and registration fee. */
  platformIncome: number;
  /** Everything paid out so far. */
  settledTotal: number;
  lastSettlementAt: Date | null;
}

/** The same balance for the company itself: what it is owed and has been paid, never the platform's commission. */
export class CompanyPayoutBalanceDto {
  /** Owed to the company right now. */
  payable: number;
  /** Paid by customers for shows that have not ended yet: not earned, so not yet payable. */
  pendingNotYetEarned: number;
  /** Everything the platform has paid out so far. */
  settledTotal: number;
  lastSettlementAt: Date | null;
}

export class SettlementDto {
  id: string;
  company: { id: string; name: string };
  amount: number;
  /** `YYYY-MM-DD`. */
  periodStart: string;
  periodEnd: string;
  bankReference: string;
  paidAt: Date;
  recordedBy: { id: string; fullName: string };
  note: string | null;
  createdAt: Date;
}

export class LedgerEntryDto {
  id: string;
  account: LedgerAccountValue;
  entryType: LedgerEntryTypeValue;
  /** Signed paise. */
  amount: number;
  company: { id: string; name: string };
  bookingId: string | null;
  customerMembershipId: string | null;
  settlementId: string | null;
  memo: string | null;
  createdAt: Date;
}
