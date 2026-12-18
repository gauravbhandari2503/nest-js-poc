# 17 · Super admin: money (balances, payouts, corrections, reports, dashboard)

All under `/v1/platform`, **super admin only**. Amounts are integer **paise**. Nothing here ever edits a past figure: money records are append-only, and a mistake is fixed with a new correction entry.

## How the money works (so the screens make sense)
- Customers pay the platform. **Nothing is earned until the show ends.** Until then the money is *pending*.
- When a show ends, each paid booking turns into ledger entries: the company's share becomes **payable** to it, and the platform's **commission** becomes platform income. Commission is on the pre-tax ticket and food amounts (after any membership discount), at the rate the booking was made with, never on tax and never on money that was refunded.
- A membership sale is earned **at once** when paid (no show to wait for): commission to the platform, the rest (tax included) payable to the company.
- The registration fee is platform income when it is recorded.
- The super admin pays each company by bank transfer and records it as a **payout** (settlement); that reduces what is payable.
- This happens by itself within about a minute of a show ending; nothing to click.

## A company's balance · `GET /v1/platform/companies/:companyId/balance`
```ts
interface CompanyBalance {
  company: { id: string; name: string };
  payable: number;               // owed to the company right now, payouts already taken off
  pendingNotYetEarned: number;   // paid for shows that have not ended: not payable yet
  platformIncome: number;        // what the platform has earned from this company (commission, fees)
  settledTotal: number;          // everything paid out so far
  lastSettlementAt: string | null;
}
```
`404` for an unknown company.

## Payouts (settlements)

```ts
interface Settlement {
  id: string; company: { id: string; name: string };
  amount: number;
  periodStart: string; periodEnd: string;      // YYYY-MM-DD: the days this payout covers
  bankReference: string;                       // the bank's reference; each one can be recorded once
  paidAt: string;
  recordedBy: { id: string; fullName: string };
  note: string | null; createdAt: string;
}
```

### Record a payout · `POST /v1/platform/settlements`
Headers: **`Idempotency-Key`** (new UUID per attempt, reused on a retry). Body:
```json
{ "companyId": "uuid", "amount": 60000, "periodStart": "2026-11-01", "periodEnd": "2026-11-30",
  "bankReference": "UTR123456", "paidAt": "2026-11-28T09:30:00.000Z", "note": "November payout" }
```
`amount` 1 up to the company's `payable`; `periodEnd` not before `periodStart`; `paidAt` optional (default now, never in the future); `note` optional. → **201** `Settlement`. The company's balance drops by `amount` in the same moment.

| Error | Meaning |
| --- | --- |
| `422 SETTLEMENT_EXCEEDS_BALANCE` | More than the company is owed. `errors.balance` is what it is owed: show it. Two people paying at once cannot both succeed |
| `409 SETTLEMENT_EXISTS` | That bank reference was already recorded (for any company) |
| `422 VALIDATION_FAILED` | Bad amount or dates, missing reference, missing `Idempotency-Key` |
| `404` | Unknown company |

Works for a suspended company too.

### List payouts · `GET /v1/platform/settlements?companyId=`
Newest first, cursor paged. `companyId` optional.

## Corrections · `POST /v1/platform/ledger-adjustments`
For fixing a mistake: a **new entry** with a reason, never an edit. Headers: `Idempotency-Key`. Body:
```json
{ "companyId": "uuid", "account": "COMPANY_PAYABLE", "amount": -2500, "memo": "Duplicate payout found on audit" }
```
`account`: `COMPANY_PAYABLE` (what the company is owed) or `PLATFORM_INCOME`. `amount` is **signed** paise, not zero (positive adds, negative takes away). `memo` 3 to 500 characters, kept forever. → **201** `LedgerEntry`. `404` unknown company, `422` for a missing reason or a zero amount.

## The ledger · `GET /v1/platform/ledger-entries`
Every entry, newest first, cursor paged. Query: `companyId?`, `account?` (`COMPANY_PAYABLE` | `PLATFORM_INCOME`), `entryType?`, `bookingId?`, `from?`, `to?` (ISO 8601 moments).
```ts
interface LedgerEntry {
  id: string; account: 'COMPANY_PAYABLE' | 'PLATFORM_INCOME';
  entryType: 'TICKET_PAYOUT' | 'TICKET_COMMISSION' | 'FOOD_PAYOUT' | 'FOOD_COMMISSION' | 'MEMBERSHIP_PAYOUT'
           | 'MEMBERSHIP_COMMISSION' | 'REGISTRATION_FEE' | 'SETTLEMENT' | 'ADJUSTMENT';
  amount: number;                                  // signed: a payout is negative on COMPANY_PAYABLE
  company: { id: string; name: string };
  bookingId: string | null; customerMembershipId: string | null; settlementId: string | null;
  memo: string | null; createdAt: string;
}
```

## Sales report · `GET /v1/platform/reports/sales`
Query: `companyId?` (default all companies), `from?`, `to?` (India days `YYYY-MM-DD`, both included; default the last 30 days ending today; at most 366 days; `422` for a date that does not exist or a reversed range).

A booking belongs to the day it was **paid** (India time). Free bookings are left out; bookings that were paid and later cancelled or refunded are included, with the refund shown.
```ts
interface PlatformSalesReport {
  period: { from: string; to: string };
  companyId: string | null;
  totals: {
    bookings: number; seatsSold: number;          // seats of cancelled bookings are not counted
    grossSales: number; refunded: number; netSales: number;   // net = gross - refunded
    ticketSales: number;                          // seats after discount, before tax
    foodSales: number; taxCollected: number; discountsGiven: number;
    commissionEarned: number;                     // on shows that have ended: already platform income
    commissionPending: number;                    // expected on paid bookings whose show has not ended
    companyShare: number;                         // the companies' part (earned and expected), tax included
  };
  byDay: { date: string; bookings; seatsSold; grossSales; refunded; netSales }[];
  byCompany: { company: { id; name }; bookings; seatsSold; grossSales; refunded; netSales;
               commissionEarned; commissionPending; companyShare }[];      // biggest first
  memberships: { sold: number; sales: number; taxCollected: number; commission: number };   // by the day they became active
}
```
Every paise of `netSales` is the companies' or the platform's: `companyShare + commissionEarned + commissionPending = netSales` (for the part still pending, `commissionPending` is an estimate at each booking's own rate).

## Dashboard · `GET /v1/platform/dashboard`
```ts
interface Dashboard {
  platformIncome: number;          // all commission, membership commission and registration fees earned
  pendingNotYetEarned: number;     // paid for shows that have not ended, less refunds
  payableToCompanies: number;      // owed to companies right now, less payouts made
  companies: { total: number; active: number; suspended: number };
  customers: number;
  bookings: { confirmed: number; completed: number; cancelled: number; paidToday: number };
  salesToday: number;              // paid today (India time)
  activeMemberships: number;       // in force right now
}
```
