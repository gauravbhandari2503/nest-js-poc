# 06 · Admin: Venues (`/v1/admin`)

Theaters → screens → seats, plus company-wide seat categories. Non-owner staff only see/touch **theaters assigned to them**; anything else is `404`.

## Theaters (`/v1/admin/theaters`)

```ts
interface Theater {
  id: string; name: string; address: string;
  pincode: string;                                   // 6 digits, not starting with 0
  city: { id: string; name: string; state: string };
  createdAt: string;
}
```

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/theaters` | `theater.read` | Query: `q?` (name ≤120), `cityId?` (uuid), pagination → page of `Theater` |
| GET | `/theaters/:id` | `theater.read` | → `Theater` |
| POST | `/theaters` | `theater.manage` + **owner** | → **201** `Theater` |
| PATCH | `/theaters/:id` | `theater.manage` + **owner** | → **200** `Theater` |
| DELETE | `/theaters/:id` | `theater.manage` + **owner** | → **204**; removes theater and its screens from use (past shows/bookings kept); `409 INVALID_STATE_TRANSITION` while any of its screens has an upcoming show |

Create body: `{ name: string (1–120), address: string (1–300), pincode: string (/^[1-9][0-9]{5}$/), cityId: uuid }`. `cityId` must be an **active** city from [`GET /v1/admin/cities`](07-admin-catalog.md).
Update body: any subset, at least one.
Errors: `THEATER_EXISTS` 409, `FORBIDDEN` 403 (not owner), `VALIDATION_FAILED` (e.g. inactive city), `NOT_FOUND`.

## Screens

```ts
interface Screen { id: string; theaterId: string; name: string; seatCount: number; createdAt: string }
```

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/theaters/:theaterId/screens` | `screen.read` | pagination → page of `Screen` |
| POST | `/theaters/:theaterId/screens` | `screen.manage` | Body `{ name: string (1–60) }` → **201** `Screen` (`seatCount: 0` until a layout is set) |
| GET | `/screens/:id` | `screen.read` | → `Screen` |
| PATCH | `/screens/:id` | `screen.manage` | Rename. Body `{ name: string (1–60) }` → **200** `Screen` |
| DELETE | `/screens/:id` | `screen.manage` | → **204**; `409 INVALID_STATE_TRANSITION` while the screen has an upcoming show |

Errors: `SCREEN_EXISTS` 409 (name unique per theater, case-insensitive), `NOT_FOUND`.

## Seat layout

### GET `/v1/admin/screens/:id/seats` · `screen.read`
Current layout grouped by row.

```ts
interface ScreenLayout {
  screenId: string;
  seatCount: number;
  rows: { label: string; seats: { id: string; number: number; col: number; categoryId: string }[] }[];
}
```
Render the seat map from `col` (grid column; gaps = aisles) and row `label`. A seat shows as `label + number` (e.g. `A5`).

### PUT `/v1/admin/screens/:id/seats` · `screen.manage`
**Replaces the whole layout.** Seats keep their ids when row label and number stay the same, so send the full desired layout, not a diff. `409 INVALID_STATE_TRANSITION` (with `errors.showIds`) when the layout uses a seat category that an upcoming show on this screen has no price for: cancel those shows first. A layout using only the categories those shows are priced for is always allowed.

```json
{
  "rows": [                          // 1–100 rows
    {
      "label": "A",                  // 1–3 letters (upper-cased by server), unique
      "categoryId": "uuid",          // default category for the row's seats (optional)
      "seats": [                     // 1–200 per row
        { "number": 1, "col": 1 },                          // number 1–999 unique in row; col 1–200 unique in row
        { "number": 2, "col": 2, "categoryId": "uuid" }     // per-seat override
      ]
    }
  ]
}
```
Every seat needs a category (its own or its row's). Max **1500** seats per screen; at least 1 seat overall. Categories must belong to the company.

→ **200** `{ seatCount, created, updated, removed, retired }`. (`retired` = seats that could not be deleted because of existing shows/bookings and were kept inactive.)

Errors: `VALIDATION_FAILED` 422 with `errors: [{ field, message }]` for each problem (duplicate row/seat/column, missing category, unknown category, too many seats).

## Seat categories (`/v1/admin/seat-categories`)

Company-wide groups like "Gold" or "Recliner" (prices are set per show later).

```ts
interface SeatCategory { id: string; name: string; sortOrder: number }   // lower sortOrder first
```

| Method | Path | Permission | Notes |
| --- | --- | --- | --- |
| GET | `/seat-categories` | `screen.read` | pagination → page of `SeatCategory` |
| GET | `/seat-categories/:id` | `screen.read` | → `SeatCategory` |
| POST | `/seat-categories` | `screen.manage` + **owner** | Body `{ name: string (1–40), sortOrder?: int 0–1000 }` → **201** |
| PATCH | `/seat-categories/:id` | `screen.manage` + **owner** | `{ name?, sortOrder? }`, at least one → **200** |
| DELETE | `/seat-categories/:id` | `screen.manage` + **owner** | → **204**; `409 INVALID_STATE_TRANSITION` if in use by seats, show prices or bookings |

Errors: `SEAT_CATEGORY_EXISTS` 409, `FORBIDDEN` 403 (not owner).
