# 08 · Admin: Shows (`/v1/admin/shows`)

Scheduling screenings. Reads need `show.read` (owner and maintenance staff); create, edit and prices need `show.manage` and cancel needs `show.cancel` (owner only by default). Staff limited to some theaters only see and schedule shows in those theaters; anything else is `404`. Super admin must send `X-Company-Id`.

## The `Show` object

```json
{
  "id": "uuid",
  "theater": { "id": "uuid", "name": "PVR Phoenix" },
  "screen": { "id": "uuid", "name": "Audi 1" },
  "movie": { "id": "uuid", "title": "Dune", "durationMinutes": 155 },
  "startsAt": "2026-12-01T10:00:00.000Z",
  "endsAt": "2026-12-01T13:05:00.000Z",
  "intervalOffsetMinutes": 75,
  "intervalDurationMinutes": 15,
  "status": "SCHEDULED",
  "prices": [{ "seatCategoryId": "uuid", "seatCategoryName": "Silver", "price": 15000 }],
  "createdAt": "..."
}
```

- `endsAt` = start + film + interval + the cleaning buffer (server setting, 15 min by default). It is when the screen is free again, so shows can be scheduled back to back at exactly the previous `endsAt`.
- `price` is paise. `prices` is in seat category order. `status`: `SCHEDULED`, `CANCELLED`, `COMPLETED`.

## GET `/v1/admin/shows`
Latest start first. Query: `theaterId?`, `screenId?`, `movieId?`, `status?`, `from?` (shows starting at or after, ISO 8601), `to?` (starting before), pagination. → page of `Show`. To list upcoming shows send `from=<now>`.

## GET `/v1/admin/shows/settings`
`show.read`. → `{ "cleaningBufferMinutes": 15, "maxIntervalMinutes": 60 }`. Use it to compute the end time in the form before saving: `endsAt = startsAt + movie.durationMinutes + intervalDurationMinutes + cleaningBufferMinutes`. The same value is already inside every show's `endsAt`.

## GET `/v1/admin/shows/:id`
→ `Show`; `404` if unknown, another company's, or outside the caller's theaters.

## POST `/v1/admin/shows`
Body:

| Field | Rule |
| --- | --- |
| `screenId`, `movieId` | UUIDs. Screen must be a live screen of the company; movie must still be in the catalog (else `404`) |
| `startsAt` | ISO 8601, in the future, and not before the movie's release date (the release day starts at 00:00 India time, which is 18:30 UTC the evening before; otherwise `422` on `startsAt`) |
| `intervalOffsetMinutes` | Minutes after the start when the interval begins: 1 up to film length minus 1 |
| `intervalDurationMinutes` | 0 to 60 |
| `prices` | `[{ seatCategoryId, price }]`: **exactly one price for every seat category the screen's seats use**. No missing, extra or repeated categories; `price` integer paise, 0 or more |

→ **201** `Show`. Errors: `422 VALIDATION_FAILED` (all problems at once, `errors[].field` like `startsAt`, `prices.1.seatCategoryId`; a screen with no seats is reported on `screenId`), `404`, `409 SHOW_OVERLAP` (another live show on the screen overlaps; cancelled shows do not count).

## PATCH `/v1/admin/shows/:id`
Timing only (a new `startsAt` must also respect the movie's release date); at least one of `startsAt`, `intervalOffsetMinutes`, `intervalDurationMinutes`. The end time is recalculated. The movie and screen cannot change: cancel and schedule a new show. → `Show`.
`409 INVALID_STATE_TRANSITION` if the show is cancelled, completed or has started, **or already has a booking** (cancel it instead); `409 SHOW_OVERLAP`; `422`.

## PUT `/v1/admin/shows/:id/prices`
Replaces the whole price list, same rules as create. Allowed while bookings exist (a booking keeps the prices it was made with; only later buyers see the new ones). → `Show`. `409 INVALID_STATE_TRANSITION` for a cancelled, completed or started show.

## POST `/v1/admin/shows/:id/cancellation`
Optional body `{ reason? }` (≤500, kept in the audit log). → **200** `Show` with `status: "CANCELLED"`. The slot becomes free for a new show. `409 INVALID_STATE_TRANSITION` if already cancelled or ended. Cancelling also **cancels and fully refunds every paid booking** for the show within moments (customers are emailed, tickets stop working, seats are released, unpaid holds are dropped): see [14-refunds.md](14-refunds.md). Warn the owner before they confirm.

---

# Super admin: tax rates (`/v1/platform/tax-rates`)

Super admin only. A rate is never edited: a change is a new row that takes effect from its start time.

- **GET** `?itemType=TICKET|FOOD|MEMBERSHIP`, pagination → page of `{ id, itemType, rateBps, effectiveFrom, isCurrent, createdAt }`, newest start first. `rateBps` is basis points (18% = 1800). `isCurrent` marks the row in force now for its type.
- **POST** `{ itemType, rateBps (0 to 10000), effectiveFrom? }` → **201** the new row. `effectiveFrom` is ISO 8601, defaults to now, cannot be in the past (`422`). A second row for the same type and instant is `409 TAX_RATE_EXISTS`.
