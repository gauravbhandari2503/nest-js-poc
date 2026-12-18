# 12 · Payment, tickets and invoices (customer)

## How paying works

1. `POST /v1/client/bookings` ([11](11-booking.md)) holds the seats and returns `payment: { provider, orderId, amount, currency }`.
2. The client opens the gateway's checkout with that `orderId` (Razorpay: see below). **The browser's word alone never confirms anything**: the server checks a signature that only the gateway can have made, either the one the browser hands back (step 3) or the gateway's own webhook.
3. When checkout succeeds, the client sends what the gateway returned to `POST /v1/client/payments/:paymentId/verification` (below).
4. The client then polls `GET /v1/client/bookings/:id` every couple of seconds until `status` is `CONFIRMED` (show the ticket) or `EXPIRED` (the payment failed or the 10 minutes ran out). Confirmation normally lands within a few seconds of paying.

A payment that arrives **after** the hold ran out is still honoured if the seats are free: the booking turns `CONFIRMED`. If somebody else took a seat meanwhile, the booking is **not** confirmed; the customer is emailed and the full amount is refunded automatically (back to the original payment method; it can take a few days to reach the bank).

### Razorpay checkout (frontend)

1. `GET /v1/public/payment-config` → `{ provider: "razorpay", keyId: "rzp_test_..." }` (the public key; the secret never leaves the server).
2. Load `https://checkout.razorpay.com/v1/checkout.js`, then after creating the booking:

```js
const rzp = new Razorpay({
  key: config.keyId,
  order_id: booking.payment.orderId,
  amount: booking.payment.amount,          // paise
  currency: 'INR',
  name: 'Book My Ticket',
  handler: async (r) => {                  // payment done: prove it to our server
    await api.post(`/v1/client/payments/${booking.payment.id}/verification`, {
      orderId: r.razorpay_order_id,
      paymentId: r.razorpay_payment_id,
      signature: r.razorpay_signature,
    });
    // then poll GET /v1/client/bookings/:id until status is CONFIRMED
  },
  modal: { ondismiss: () => {/* customer closed the modal: the seats stay held until heldUntil */} },
});
rzp.on('payment.failed', (e) => {/* show e.error.description; the customer may retry in the same modal */});
rzp.open();
```
Use a countdown to `booking.heldUntil`; when it reaches zero, stop and offer to start again.

### Verify checkout · `POST /v1/client/payments/:paymentId/verification`
Body `{ orderId, paymentId, signature }` (Razorpay: `razorpay_order_id`, `razorpay_payment_id`, `razorpay_signature`). → **200** `{ received: true }`. `422 VALIDATION_FAILED` (`errors[0].field = "signature"`) if the signature does not match this payment: nothing changes. Someone else's payment is `404`. Safe to call twice, and safe alongside the webhook.

Razorpay also calls our webhook (`POST /v1/webhooks/payments/razorpay`, set up in the Razorpay dashboard by the backend team) as a backup for customers who close the tab right after paying.

### Trying it without a gateway (development only)

While `PAYMENT_PROVIDER=mock`:

`POST /v1/client/payments/:paymentId/mock-outcome` body `{ "outcome": "success" | "failure" }` → **200** `{ received: true }`. It plays the gateway for one of your own payments (someone else's id is `404`). Then poll the booking as above. The endpoint is `404` once a real provider is configured, so do not ship UI that depends on it.

## Payments · `GET /v1/client/payments`
Newest first, keyset pagination.
```ts
interface Payment { id: string; kind: 'BOOKING' | 'MEMBERSHIP'; bookingId: string | null; customerMembershipId: string | null; amount: number; currency: string;
                    status: 'INITIATED' | 'SUCCEEDED' | 'FAILED'; createdAt: string }
```

## Ticket · `GET /v1/client/bookings/:id/ticket`
Exists only once the booking is `CONFIRMED`; before that, and for someone else's booking, `404`.
```ts
interface Ticket {
  id: string; bookingId: string;
  status: 'ISSUED' | 'USED' | 'VOID';
  qrPayload: string;                 // put this exact text in the QR code. It is signed: never edit it
  usedAt: string | null;
  booking: { reference; movieTitle; theaterName; screenName; startsAt; seats: string[]; food: { name; quantity; slot }[] };
}
```
Draw the QR from `qrPayload` on the client. `status: 'USED'` means it was scanned at the gate.

## Invoice · `GET /v1/client/bookings/:id/invoice`
```ts
interface Invoice {
  number: string;                    // "INV-K7Q2XM4D"
  issuedAt: string; reference: string;
  company: { name }; customer: { fullName; email };
  show: { movieTitle; theaterName; startsAt };
  lines: { label; category; unitPrice; discountAmount; taxAmount }[];
  foodLines: { name; quantity; slot; unitPrice; taxAmount }[];
  seatsSubtotal; discountAmount; foodSubtotal; taxAmount; totalAmount   // paise
}
```
Invoices are mocked for now (a numbered record, no PDF). A PDF/PNG download is not built yet.
