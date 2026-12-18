# 15 · Food

Food is sold in the app and **fulfilled by the theater by hand**: the system records what was ordered and when it should be brought, nothing more. Prices are in paise, **before tax**; food tax is added at checkout and food is never discounted by a membership.

## Customer: the menu at a show · `GET /v1/public/shows/:id/food` (no login)

```ts
interface FoodMenu {
  showId: string;
  items: { id: string; name: string; price: number }[];   // by name; only what is on sale at this show's theater
  slots: ('PRE_INTERVAL' | 'POST_INTERVAL')[];            // when it can be brought
}
```
Cached for 30 seconds. `404` for an unknown show or a suspended company. Show the menu on the booking page after the customer picks seats; an empty `items` means no food is sold there.

## Customer: ordering with a booking · `POST /v1/client/bookings`
Add an optional `food` array to the booking request ([11-booking.md](11-booking.md)):

```json
{ "showId": "uuid", "seatIds": ["uuid"],
  "food": [ { "foodItemId": "uuid", "quantity": 2, "slot": "PRE_INTERVAL" },
            { "foodItemId": "uuid", "quantity": 1, "slot": "POST_INTERVAL" } ] }
```
- `quantity` 1 to 20, up to 20 lines, each item **once per slot** (the same item may appear for both slots).
- An item that is not on this show's menu (other theater, switched off, removed, another company's) is `422 VALIDATION_FAILED` with `errors[].field = "food.<index>.foodItemId"`. Nothing is held when any line is refused.
- The Booking response gets `food`, and `foodSubtotal` / `taxAmount` / `totalAmount` include it:

```ts
food: { foodItemId: string; name: string; quantity: number; unitPrice: number; slot: 'PRE_INTERVAL' | 'POST_INTERVAL'; taxAmount: number }[]
```
Name and price are **copied when the booking is made**: the theater changing or removing the item later never changes the order. The invoice ([12](12-payment-and-tickets.md)) lists them under `foodLines`.

## Company staff: the menu · `/v1/admin/food-items`

```ts
interface FoodItem {
  id: string; name: string;
  price: number;                                  // paise, before tax
  theater: { id: string; name: string } | null;   // null: sold at every theater of the company
  isAvailable: boolean;                           // false hides it from customers without deleting it
  createdAt: string;
}
```

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/food-items` | `food.read` | By name, cursor paged. Query `q?`, `theaterId?` (items sold at that theater, company-wide ones included), `isAvailable?` |
| GET | `/food-items/:id` | `food.read` | → `FoodItem`; `404` if unknown, another company's, or in a theater outside the caller's scope |
| POST | `/food-items` | `food.manage` | Body `{ name (1–80), price (int 0–10,000,000), theaterId?, isAvailable? }` → **201** |
| PATCH | `/food-items/:id` | `food.manage` | Any of `name`, `price`, `isAvailable`, `theaterId` (`null` = every theater), at least one → **200** |
| DELETE | `/food-items/:id` | `food.manage` | → **204**. Bookings already made keep their own copy |

- The **owner** manages everything. Maintenance staff can only read (`403` on writes) and see company-wide items plus those of their assigned theaters.
- Errors: `409 FOOD_ITEM_EXISTS` (same name, ignoring case, in the same scope: company-wide, or the same theater; a removed item frees its name), `422` for a bad price/name or a `theaterId` that is not the company's, `404` outside the company.

## What staff see on a booking
`GET /v1/admin/bookings` and `/:id` ([13](13-admin-bookings-and-gate.md)) carry `food: { name, quantity, slot }[]` (no prices) so the theater knows what to bring and when. The customer's ticket and the gate scan response carry the same list.
