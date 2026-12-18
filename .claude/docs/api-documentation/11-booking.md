# 11 · Booking: seat map and hold

Customer flow from picking seats to holding them. Paying, the ticket and the invoice are in [12-payment-and-tickets.md](12-payment-and-tickets.md).

## Seat map · `GET /v1/public/shows/:id/seats` (no login)

Live: never cached. Call it when the page opens and again after a `SEAT_UNAVAILABLE` error.

```ts
interface SeatMap {
  showId: string;
  bookable: boolean;                 // false once the show started or was cancelled: read-only
  categories: { id: string; name: string; price: number | null; sortOrder: number }[];   // paise
  rows: { label: string; seats: SeatMapSeat[] }[];
}
interface SeatMapSeat {
  id: string; label: string;         // "A5"
  number: number; col: number;       // draw from col; gaps between cols are aisles
  seatCategoryId: string; price: number | null;
  status: 'AVAILABLE' | 'HELD' | 'SOLD';
}
```
Only `AVAILABLE` seats can be picked. `HELD` means someone is paying; it may free up within 10 minutes. Seats taken out of use by the theater are not listed. `404` for an unknown show or a suspended company.

## Create a booking · `POST /v1/client/bookings` (customer login)

Headers: `Authorization`, and **`Idempotency-Key: <uuid>`** (required). Retrying with the same key and body returns the same booking instead of creating another; make a new key for each new attempt.

Body: `{ showId: uuid, seatIds: uuid[], food?: [...] }`: 1 to 10 seats, each once, all from this show's screen; optional `food` lines ([15-food.md](15-food.md)). → **201** `Booking`. A customer's membership with the show's company is applied automatically ([16-membership-purchase.md](16-membership-purchase.md)).

```ts
interface Booking {
  id: string; reference: string;               // "BMT-K7Q2XM4D", what the customer quotes
  status: 'PENDING' | 'CONFIRMED' | 'EXPIRED' | 'CANCELLED' | 'COMPLETED';
  heldUntil: string;                           // show a countdown to this
  show: { id; startsAt; movieTitle; theaterName; screenName };
  seats: { seatId; label; seatCategoryId; seatCategoryName; unitPrice; discountAmount; taxAmount }[];
  membership: { id; planName; discountBps } | null;   // the membership whose discount was applied to the seats
  food: { foodItemId; name; quantity; unitPrice; slot; taxAmount }[];   // empty when none
  payment: { id; provider; orderId; amount; currency; status: 'INITIATED' | 'SUCCEEDED' | 'FAILED' } | null;   // null only for a free booking
  seatsSubtotal: number; discountAmount: number; foodSubtotal: number; taxAmount: number;
  totalAmount: number;                         // seatsSubtotal - discountAmount + foodSubtotal + taxAmount
  createdAt: string;
}
```
All amounts are paise. Prices are fixed when the booking is made; later changes never alter it.

| Error | Meaning | What to do |
| --- | --- | --- |
| `409 SEAT_UNAVAILABLE` | Someone took a seat first. `errors.seatIds` lists which. **Nothing was held** (all or none). | Reload the seat map and let the customer choose again |
| `409 OPEN_CHECKOUT_EXISTS` | The customer already has an unpaid booking for this show. `errors.bookingId` is that booking. | Resume it, or cancel it, then retry |
| `409 SHOW_NOT_BOOKABLE` | Show started, cancelled, or has no price for a chosen seat | Send them back to the show list |
| `404 NOT_FOUND` | Unknown show, or the company is suspended | |
| `422 VALIDATION_FAILED` | 0 or more than 10 seats, repeated ids, a seat not on this screen, or a missing `Idempotency-Key` | |
| `502 PAYMENT_PROVIDER_UNAVAILABLE` | The payment provider could not be reached. **Nothing is held**: the seats were released at once | Offer a retry |
| `401` / `403` | Not logged in / not a customer account | |

## My bookings (customer login)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/v1/client/bookings` | Newest first, keyset pagination → page of `Booking` |
| GET | `/v1/client/bookings/:id` | → `Booking`; someone else's id is `404` |
| POST | `/v1/client/bookings/:id/cancellation` | No body. Gives up an **unpaid** booking and frees the seats at once → **200** `Booking` with `status: 'CANCELLED'`. `409 INVALID_STATE_TRANSITION` if it is not pending; `409 BOOKING_EXPIRED` if the 10 minutes already passed. |

A `PENDING` booking whose `heldUntil` has passed is returned as **`EXPIRED`** straight away, so the UI never has to guess. Seats of an expired booking are free for anyone.
