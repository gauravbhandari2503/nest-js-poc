# 18 · Company: sales report and payouts

For the owner (`report.read`). The company always comes from the token (a super admin sends `X-Company-Id`). Amounts are paise. **The platform's commission is never shown here.**

## Sales report · `GET /v1/admin/reports/sales`
Query: `from?`, `to?` (India days `YYYY-MM-DD`, both included; default the last 30 days ending today; at most 366 days), `theaterId?` (one of the company's theaters, `404` otherwise).

A booking belongs to the India day it was **paid**. Free bookings are left out; bookings paid and later cancelled or refunded are included with the refund shown.

```ts
interface AdminSalesReport {
  period: { from: string; to: string };
  theaterId: string | null;
  totals: {
    bookings: number; seatsSold: number;            // seats of cancelled bookings are not counted
    grossSales: number; refunded: number; netSales: number;   // net = gross - refunded
    ticketSales: number;                            // seats after discount, before tax
    foodSales: number; taxCollected: number; discountsGiven: number;
  };
  byDay:     { date: string; bookings; seatsSold; grossSales; refunded; netSales }[];             // oldest first
  byTheater: { theater: { id; name }; bookings; seatsSold; grossSales; refunded; netSales }[];     // biggest first
  byMovie:   { movie: { id; title };  bookings; seatsSold; grossSales; refunded; netSales }[];     // biggest first
}
```
Every split adds up to `totals`. An empty period is all zeros and empty lists, not an error. `422 VALIDATION_FAILED` for a date that does not exist, `to` before `from`, or more than 366 days; `403` without `report.read` (maintenance staff do not have it).

## Payouts: what the company is owed and has been paid

### Balance · `GET /v1/admin/payouts/balance`
```ts
{ payable: number;               // owed to the company right now
  pendingNotYetEarned: number;   // paid for shows that have not ended yet: not payable until they do
  settledTotal: number;          // everything the platform has paid out so far
  lastSettlementAt: string | null }
```
Money becomes payable about a minute after a show ends, minus the platform's commission (the company sees the net amount, not the rate).

### Payouts · `GET /v1/admin/payouts`
The payouts the platform has sent to this company, newest first, cursor paged. Same `Settlement` shape as [17-platform-money.md](17-platform-money.md) (company, amount, the days covered, bank reference, when it was paid, note).
