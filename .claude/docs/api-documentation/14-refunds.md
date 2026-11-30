# 14 · Refunds and cancelled shows

Customers can only **ask** for a refund; company staff decide the amount by hand, following the company's own refund policy (shown on the show page and on each request). A company cancelling a show refunds everyone automatically.

## Customer

### Ask for a refund · `POST /v1/client/bookings/:id/refund-requests`
Body `{ reason: string }` (3 to 1000 characters) → **201** `RefundRequest`. Someone else's booking is `404`.

`409 REFUND_NOT_ALLOWED` (the message says why, show it) when: the booking is not paid and confirmed; nothing was paid; **less than 4 hours remain before the show starts** (the customer can ask up to exactly 4 hours before; the limit is the server setting `REFUND_CUTOFF_HOURS`, so hide the button once `show.startsAt` is within 4 hours); the ticket was already **scanned at the gate**; it was already fully refunded; or there is already an open request for this booking (one at a time; after a rejection the customer may ask again).

### My requests · `GET /v1/client/refund-requests`
Newest first, keyset pagination.

```ts
interface RefundRequest {
  id: string;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'REFUNDED';
  reason: string;
  approvedAmount: number | null;        // paise, once approved
  decisionNote: string | null;          // the staff member's note: show it
  decidedAt: string | null; createdAt: string;
  booking: { id; reference; movieTitle; theaterName; startsAt; totalAmount; paidAmount; refundedAmount };   // paise
  refundPolicy: string;                 // the company's policy text
}
```
`REQUESTED` waiting · `APPROVED` the booking is cancelled and the money is on its way · `REFUNDED` the gateway confirmed it · `REJECTED` nothing changed (booking and ticket stay valid).

**When a request is approved the booking becomes `CANCELLED` at once**: the ticket stops working and the seats go back on sale. The customer gets an email when it is decided and another when the money is sent (it can take a few days to reach their bank).

## Company staff · `/v1/admin/refund-requests` · `refund.review`
Owner sees the company; maintenance staff only requests for **their assigned theaters** (anything else is `404`). Staff can see the customer's first name and the request, never payment details.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/refund-requests` | The queue: default `status=REQUESTED`, **oldest first**. Query `status?`, pagination → page of `AdminRefundRequest` |
| POST | `/refund-requests/:id/approval` | Body `{ amount: int, note?: string }` → **200** `AdminRefundRequest` |
| POST | `/refund-requests/:id/rejection` | Body `{ note: string }` (3 to 1000, shown to the customer) → **200** |

`AdminRefundRequest` is `RefundRequest` plus `customer: { fullName }` and `maxRefundable` (paise: the most that can be approved now).

Staff can still decide a request that was made in time after the cutoff has passed, right up to the end of the show; after that no refund is possible.

Approval: `amount` is in **paise**, from 1 up to `maxRefundable`; a part refund is allowed and the booking is still cancelled (the company keeps the rest). Errors: `422 REFUND_AMOUNT_EXCEEDS_PAID` (`errors.maxRefundable` says the limit), `422 VALIDATION_FAILED` for 0 or a non-integer, `409 INVALID_STATE_TRANSITION` if someone already decided it (also when two staff click at the same moment: exactly one wins), `409 REFUND_NOT_ALLOWED` if the show has ended or the ticket was scanned meanwhile.

## When a company cancels a show
`POST /v1/admin/shows/:id/cancellation` ([08](08-admin-shows.md)) now also refunds. Within moments:
- every paid booking becomes `CANCELLED`, its ticket `VOID`, its seats released, and the **full** amount is refunded (if a part was already approved, only the rest is added), with an email to each customer;
- unpaid holds for the show are released; a payment that still arrives afterwards is refunded automatically;
- scanning a ticket of a cancelled show at the gate is refused.

## Late payments
A payment that arrives after the hold ran out and whose seats are gone is refunded automatically (see [12](12-payment-and-tickets.md)); the customer is emailed.
