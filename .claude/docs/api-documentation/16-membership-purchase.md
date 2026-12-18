# 16 · Buying a membership (customer)

A membership is **per company**: it gives a discount on **seat prices** at that company's theaters only (never on food). The owner side (opting in, price, on/off) is in [09-memberships.md](09-memberships.md).

## What a company sells · `GET /v1/public/companies/:companyId/membership-offers` (no login)
Use `company.id` from the show details ([10](10-public-browse.md)). Cached 30 seconds; `404` for an unknown or suspended company.

```ts
interface Offers {
  company: { id: string; name: string };
  offers: {                       // cheapest first; only plans on sale right now
    offerId: string;              // pass this to buy
    plan: { id: string; name: string; durationDays: number; discountBps: number; benefits: string };   // 1000 = 10% off seats
    price: number;                // paise, the company's own price, before tax
    taxAmount: number;
    totalAmount: number;          // what the customer pays = price + taxAmount
  }[];
}
```

## Buy · `POST /v1/client/memberships` (customer login)
Headers: `Idempotency-Key` (new UUID per attempt, reused on a retry). Body `{ "offerId": "uuid" }`. → **201** `Membership` with the `payment` to make. Pay it exactly like a booking ([12](12-payment-and-tickets.md): Razorpay checkout, then `POST /v1/client/payments/:paymentId/verification`), then poll `GET /v1/client/memberships/:id` until `status` is `ACTIVE`.

```ts
interface Membership {
  id: string;
  status: 'PENDING' | 'ACTIVE' | 'EXPIRED' | 'FAILED';   // PENDING = waiting for the payment; EXPIRED = past endsAt
  company: { id: string; name: string };
  plan: { name: string; benefits: string };
  discountBps: number;            // fixed when it was bought: a later plan edit never changes it
  durationDays: number;
  startsAt: string | null; endsAt: string | null;          // set once paid
  pricePaid: number; taxAmount: number;                     // paise
  payment: { id; provider; orderId; amount; currency; status: 'INITIATED' | 'SUCCEEDED' | 'FAILED' } | null;   // null for a free plan
  createdAt: string;
}
```
The membership starts **when the payment settles** and runs `durationDays` from then. The customer gets an email. A **free plan** (price 0) is `ACTIVE` at once with `payment: null`. If the payment fails the membership is `FAILED` and the customer can buy again; a payment that succeeds late still activates it.

| Error | Meaning |
| --- | --- |
| `404 NOT_FOUND` | That plan is not on sale (switched off, the company left it, unknown id, or the company is suspended) |
| `409 MEMBERSHIP_ALREADY_ACTIVE` | The customer already has an active membership with this company. Show "already a member" |
| `409 INVALID_STATE_TRANSITION` | A payment for this company's membership is already in progress (`errors.membershipId`): resume it. An attempt older than 30 minutes is given up on |
| `422 VALIDATION_FAILED` | Missing `Idempotency-Key`, or `offerId` is not a UUID |
| `502 PAYMENT_PROVIDER_UNAVAILABLE` | Gateway unreachable; try again |

A customer can hold memberships with **different companies at the same time**, one per company.

## My memberships
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/v1/client/memberships` | Newest first, cursor paged |
| GET | `/v1/client/memberships/:id` | → `Membership`; someone else's id is `404` |
| GET | `/v1/client/memberships/:id/invoice` | Once paid: `{ number: "INV-M-…", issuedAt, company: { name }, customer: { fullName, email }, plan: { name, durationDays }, startsAt, endsAt, price, taxAmount, totalAmount }`; `404` before |

Membership payments also appear in `GET /v1/client/payments` with `kind: "MEMBERSHIP"` and `customerMembershipId` set (and `bookingId: null`).

## The discount at checkout
Nothing to send: when a customer with an `ACTIVE` membership for the show's company books ([11](11-booking.md)), the server takes `discountBps` off **each seat price**, then adds tax on the discounted price. The Booking response shows it:

```ts
membership: { id: string; planName: string; discountBps: number } | null   // null: no discount applied
discountAmount: number                                                      // total discount, paise
seats[].discountAmount: number                                              // per seat
```
To show the discounted price **before** booking, take the customer's `ACTIVE` membership whose `company.id` equals the show's `company.id` and apply its `discountBps` to the seat-map prices; the server's numbers in the booking response are the final word. A membership that is unpaid, failed, expired, or with another company gives nothing. Members keep their discount until `endsAt` even if the company later switches the plan off or leaves it.
