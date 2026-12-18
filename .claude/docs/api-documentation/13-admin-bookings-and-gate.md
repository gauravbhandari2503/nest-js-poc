# 13 · Admin: bookings and the gate scan

## Bookings (company staff) · `/v1/admin/bookings` · `booking.read`
Owner sees the whole company; other staff only bookings of **theaters assigned to them** (anything else is `404`). **No commission is shown here.**

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/bookings` | Newest first, keyset pagination. Query: `status?` (`PENDING`, `CONFIRMED`, `EXPIRED`, `CANCELLED`, `COMPLETED`), `showId?` (uuid). **Without `status`, only `CONFIRMED`, `COMPLETED` and `CANCELLED`** are listed: unpaid and expired bookings are noise unless asked for |
| GET | `/bookings/:id` | → `StaffBooking` |

```ts
interface StaffBooking {
  id; reference; status;
  customer: { fullName };            // no email or phone
  show: { id; startsAt; movieTitle; theaterName; screenName };
  seats: string[];                   // ["A1","A2"]
  food: { name: string; quantity: number; slot: 'PRE_INTERVAL' | 'POST_INTERVAL' }[];   // what to bring and when; no prices
  seatsSubtotal; discountAmount; foodSubtotal; taxAmount; totalAmount; paidAmount; refundedAmount;   // paise
  createdAt; confirmedAt: string | null;
}
```

## Bookings (super admin) · `/v1/platform/bookings`
Same list and `GET /:id`, across all companies, plus `companyId?` filter. Each row adds:
```ts
{ company: { id; name }, customer: { fullName; email },
  commissionBps: number,             // the rate fixed when the booking was made
  commissionAmount: number,          // ticket + food commission on the pre-tax, post-discount amounts; 0 until paid
  commissionRecognised: boolean }    // false until the show has ended: it only becomes income then
```

## Scan a ticket · `POST /v1/admin/tickets/verify` · `ticket.verify`
Body `{ qrPayload: string, employeeId?: string }`: the text read from the QR. `employeeId` is who scanned (letters, digits, `_ . -`, ≤ 40); it defaults to the logged-in staff member's own id.

→ **200** `{ valid: true, ticketId, usedAt, usedByEmployeeId, booking: { reference, customerName, movieTitle, theaterName, screenName, startsAt, seats, food } }` (`food` is what the theater should bring). The ticket is marked used by this call.

| Error | Meaning |
| --- | --- |
| `409 TICKET_ALREADY_USED` | Scanned before. `errors.usedAt` and `errors.usedByEmployeeId` say when and by whom. If several devices scan at once, exactly one gets 200 |
| `422 TICKET_INVALID` | Forged or edited code; another company's ticket; a theater the staff member is not assigned to; the booking was cancelled or refunded; the show is over. The message says which where it is safe to say |
| `403` | The caller lacks `ticket.verify` |
