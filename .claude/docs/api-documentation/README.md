# Book My Ticket — API Reference (Frontend)

Everything the frontend needs to call the backend as it exists **today**. Generated from the controllers and DTOs; live Swagger is at `/docs` (JSON at `/docs-json`).

| File | Covers |
| --- | --- |
| [01-auth.md](01-auth.md) | Register, login, refresh, logout, password flows, `me` |
| [02-platform-companies.md](02-platform-companies.md) | Super admin: onboard and manage companies |
| [03-platform-catalog.md](03-platform-catalog.md) | Super admin: cities and movies (write) |
| [04-platform-audit.md](04-platform-audit.md) | Super admin: audit log viewer |
| [05-admin-company-and-staff.md](05-admin-company-and-staff.md) | Company staff: policy, staff, invitations, roles |
| [06-admin-venues.md](06-admin-venues.md) | Company staff: theaters, screens, seat layouts, seat categories |
| [07-admin-catalog.md](07-admin-catalog.md) | Company staff: read-only cities and movies |
| [08-admin-shows.md](08-admin-shows.md) | Company staff: shows and prices; super admin: tax rates |
| [09-memberships.md](09-memberships.md) | Super admin: membership plans and opt-out requests; owner: opt in, price, on/off, request opt-out |
| [11-booking.md](11-booking.md) | Customer: seat map, hold seats, my bookings, give up an unpaid booking |
| [10-public-browse.md](10-public-browse.md) | Customer app, no login: cities, theaters, movies, a day's shows, show details |

Not built yet (no endpoints): `/v1/client` (bookings, memberships), the public seat map, food, refunds, webhooks.

---

## 1. Basics

- **Base URL:** `https://<host>/v1/...` (URI versioned). Health check: `GET /v1/health` (not part of the app API).
- **Format:** JSON, `camelCase`. Dates/times are ISO-8601 UTC strings (`2026-11-06T10:00:00.000Z`); `releaseDate` is date-only `YYYY-MM-DD`. IDs are UUID strings. Money is integer **paise**; commission rates are plain percent numbers (`12.5`).
- **Unknown body fields are rejected** (`422`): send only the fields documented. Strings are trimmed by the server.
- **Correlation:** send `x-correlation-id` if you have one; it is echoed in every response (`correlationId`). Quote it when reporting a bug.
- **CORS:** only the configured frontend origin, with credentials. Use `credentials: 'include'` (fetch) / `withCredentials: true` (axios).

## 2. Surfaces and who can call them

| Prefix | Caller | Notes |
| --- | --- | --- |
| `/v1/auth/*` | Anyone (except `password/change`, `me`) | Rate limited (see 6) |
| `/v1/platform/*` | `SUPER_ADMIN` only | |
| `/v1/admin/*` | `STAFF` of a company, or `SUPER_ADMIN` acting on a company | Also needs a permission per route |

User `kind`: `CLIENT` (customer), `STAFF`, `SUPER_ADMIN`.

## 3. Authentication

Login (`POST /v1/auth/login`) does two things:

1. Returns `accessToken` in the body (`expiresIn` seconds; default **15 min**).
2. Sets HttpOnly, Secure, SameSite=Lax cookies: `access_token` (path `/`) and `refresh_token` (path `/v1/auth`, default **7 days**).

So a browser app needs no token handling: just send requests with credentials. Non-browser clients can send `Authorization: Bearer <accessToken>` instead. The refresh token is never in a response body.

When a call returns `401 TOKEN_EXPIRED`, call `POST /v1/auth/refresh` (no body, cookie only), then retry once. If refresh returns 401, the session is over: send the user to login. Cookies are `Secure`, so local dev needs HTTPS (or a browser that treats localhost as secure).

### Acting as a company (super admin only)

A `SUPER_ADMIN` can call any `/v1/admin/*` route by adding `X-Company-Id: <company uuid>`. Missing/invalid → `400 COMPANY_CONTEXT_REQUIRED`; unknown company → `404`. For `STAFF` the header is ignored: the company always comes from their token.

### Permissions

`GET /v1/auth/me` returns `permissions: string[]`. Hide menus/buttons from that list. The super admin holds all; customers none. Codes in use: `company.manage`, `theater.read|manage`, `screen.read|manage`, `staff.read|manage`, `show.read|manage|cancel`. (Others exist for later modules: `food.*`, `booking.read`, `ticket.verify`, `refund.review`, `support.handle`, `worker.manage`, `report.read`, `membership.manage`, `platform_request.create`.)

System roles: `COMPANY_OWNER` (everything) and `MAINTENANCE_STAFF` (read-only on theaters/screens/shows/food/bookings plus ticket verify, refund review, support). Companies can also have custom roles.

**Owner-only actions** (beyond the permission): creating/editing/deleting theaters and managing seat categories return `403 FORBIDDEN` for non-owner staff. Non-owner staff are also limited to the theaters assigned to them (others look like `404`).

## 4. Response envelope

**Every** response (success and error) has the same shape. `204` responses have no body.

```json
{
  "isSuccess": true,
  "statusCode": 200,
  "message": "OK",
  "description": null,
  "data": { },
  "errors": null,
  "code": null,
  "correlationId": "7c1d…"
}
```

Switch on `isSuccess` and `code`, never on `message`/`description` (human text).

Other success statuses: `201 Created` (all `POST` creates), `202 Accepted` (email-sending actions), `204 No Content`.

### Error

```json
{
  "isSuccess": false,
  "statusCode": 422,
  "message": "Request validation failed",
  "description": "…",
  "data": null,
  "errors": [{ "field": "pincode", "message": "pincode must be a 6-digit PIN code" }],
  "code": "VALIDATION_FAILED",
  "correlationId": "7c1d…"
}
```

For `VALIDATION_FAILED`, `errors` is a list of `{ field, message }` (nested fields use paths like `owner.email`; a body-level problem uses `field: "body"`). For other errors `errors` is `null` or extra detail.

### Error codes you can get today

| `code` | HTTP | Meaning / typical UI reaction |
| --- | --- | --- |
| `VALIDATION_FAILED` | 422 | Show `errors[]` against form fields. Also: malformed `cursor`, empty PATCH body |
| `UNAUTHENTICATED` | 401 | Not logged in / bad token → login |
| `TOKEN_EXPIRED` | 401 | Refresh then retry |
| `INVALID_CREDENTIALS` | 401 | Wrong email or password (same message for both) |
| `LINK_INVALID` | 422 | Emailed token unknown, used or expired |
| `FORBIDDEN` | 403 | Logged in but not allowed (missing permission, owner-only, wrong kind) |
| `NOT_FOUND` | 404 | Missing **or not yours** (other company / unassigned theater) |
| `COMPANY_CONTEXT_REQUIRED` | 400 | Super admin forgot `X-Company-Id` |
| `EMAIL_TAKEN` | 409 | Email already has an account |
| `COMPANY_SLUG_TAKEN` | 409 | Slug in use |
| `EMPLOYEE_ID_TAKEN` | 409 | Employee ID already used in the company |
| `CITY_EXISTS` | 409 | City+state already exists (case-insensitive) |
| `THEATER_EXISTS` | 409 | Same theater name in that city for this company |
| `SCREEN_EXISTS` | 409 | Theater already has a screen with that name |
| `SEAT_CATEGORY_EXISTS` | 409 | Company already has that category name |
| `INVALID_STATE_TRANSITION` | 409 | Action not allowed in current state (details in `message`) |
| `RATE_LIMITED` | 429 | Too many requests; back off |
| `INTERNAL` | 500 | Our fault; show generic error with `correlationId` |

## 5. Pagination (all list endpoints)

Cursor based. Query: `?limit=20&cursor=<opaque>`. `limit` 1–100, default 20. Response `data`:

```json
{
  "items": [ ],
  "page": { "nextCursor": "eyJ…", "hasMore": true }
}
```

Pass `page.nextCursor` as `cursor` for the next page; stop when `hasMore` is `false`. Treat the cursor as opaque, and don't change filters between pages of one listing. Sort is fixed per endpoint (stated in each list below). There is no total count and no page numbers.

Every list endpoint accepts `limit` and `cursor` in addition to the filters listed for it.

## 6. Rate limits

Global default: 100 requests/min. `/v1/auth/*` is stricter: **10/min** for register/login/refresh/logout/password-change, **5/min** for `password/*` (setup, forgot, reset) and invitation accept. Exceeding returns `429 RATE_LIMITED`.

## 7. Endpoint index

| Method | Path | Who | Permission |
| --- | --- | --- | --- |
| POST | `/v1/auth/register` | public | — |
| POST | `/v1/auth/login` | public | — |
| POST | `/v1/auth/refresh` | cookie | — |
| POST | `/v1/auth/logout` | public | — |
| POST | `/v1/auth/password/change` | logged in | — |
| POST | `/v1/auth/password/setup` | public | — |
| POST | `/v1/auth/password/forgot` | public | — |
| POST | `/v1/auth/password/reset` | public | — |
| POST | `/v1/auth/invitations/:token/accept` | public | — |
| GET | `/v1/auth/me` | logged in | — |
| POST/GET | `/v1/platform/companies` | super admin | — |
| GET/PATCH | `/v1/platform/companies/:id` | super admin | — |
| POST | `/v1/platform/companies/:id/registration-fee` | super admin | — |
| POST | `/v1/platform/companies/:id/owner/resend-invitation` | super admin | — |
| POST/GET | `/v1/platform/cities` | super admin | — |
| GET/PATCH | `/v1/platform/cities/:id` | super admin | — |
| POST/GET | `/v1/platform/movies` | super admin | — |
| GET/PATCH/DELETE | `/v1/platform/movies/:id` | super admin | — |
| GET | `/v1/platform/audit-logs` | super admin | — |
| PATCH | `/v1/admin/company` | staff | `company.manage` |
| GET | `/v1/admin/staff` | staff | `staff.read` |
| GET | `/v1/admin/staff/roles` | staff | `staff.read` |
| PATCH/DELETE | `/v1/admin/staff/:id` | staff | `staff.manage` |
| POST | `/v1/admin/staff/:id/reactivation` | staff | `staff.manage` |
| GET | `/v1/admin/staff-invitations` | staff | `staff.read` |
| POST | `/v1/admin/staff-invitations` | staff | `staff.manage` |
| POST | `/v1/admin/staff-invitations/:id/resend` | staff | `staff.manage` |
| GET | `/v1/admin/theaters`, `/:id` | staff | `theater.read` |
| POST/PATCH/DELETE | `/v1/admin/theaters[/:id]` | staff (owner) | `theater.manage` |
| GET/POST | `/v1/admin/theaters/:theaterId/screens` | staff | `screen.read` / `screen.manage` |
| GET/PATCH/DELETE | `/v1/admin/screens/:id` | staff | `screen.read` / `screen.manage` |
| GET/PUT | `/v1/admin/screens/:id/seats` | staff | `screen.read` / `screen.manage` |
| GET/POST | `/v1/admin/seat-categories` | staff | `screen.read` / `screen.manage` (owner) |
| GET/PATCH/DELETE | `/v1/admin/seat-categories/:id` | staff | `screen.read` / `screen.manage` (owner) |
| GET | `/v1/admin/cities`, `/movies`, `/movies/:id` | staff | — (any staff) |
