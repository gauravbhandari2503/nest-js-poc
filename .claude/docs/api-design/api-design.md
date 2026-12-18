# Book My Ticket — API Design

REST · JSON · OpenAPI generated from code (`@nestjs/swagger` + CLI plugin, served at `/docs` and `/docs-json`) · Status: **draft for review**

The OpenAPI document is **generated from the controllers and DTOs**, not hand-written, so it cannot drift from the code. This file defines the conventions and the endpoint catalogue those controllers must follow. Related: [project-architecture](../project-architecture/project-architecture.md), [system-design](../system-design/system-design.md).

## 1. Conventions

| Topic | Rule |
| --- | --- |
| Base URL | `https://<host>/v1/...` — URI versioning; a breaking change creates `/v2` for that surface and the old one is deprecated for at least 6 months (`Deprecation` and `Sunset` headers) |
| Surfaces | `/v1/public` (no auth), `/v1/auth`, `/v1/client` (customer), `/v1/admin` (company staff), `/v1/platform` (super admin), `/v1/webhooks` (gateway). **Endpoint → controller → service lookup:** [service-and-endpoint-map](../project-architecture/service-and-endpoint-map.md) |
| Resources | Plural nouns, no verbs: `/shows/{id}`. Actions that are not CRUD are sub-resources that create something: `POST /bookings/{id}/cancellation-requests`, `POST /shows/{id}/cancellation` |
| JSON | `camelCase` fields; dates as ISO-8601 UTC strings; money as **integer paise** with a `currency` sibling (`{"amount": 25000, "currency": "INR"}`); rates as integer bps |
| IDs | UUID strings |
| Methods | `GET` read · `POST` create/action · `PATCH` partial update · `PUT` only for full replace of a set (seat prices) · `DELETE` remove/soft-delete |
| Status codes | `200` ok · `201` created (+ `Location`) · `202` accepted (async) · `204` no body · `400` malformed · `401` unauthenticated · `403` authenticated but missing permission · `404` not found **or not yours** · `409` conflict/state · `422` validation · `429` throttled · `5xx` ours |
| Tenant | Staff never pass a company id; it comes from the token. The super admin can call any `/v1/admin/*` route by sending `X-Company-Id: <company uuid>` (see 4.4); under `/platform` they pass `companyId` in the path where relevant |
| Idempotency | `POST /client/bookings`, `POST /client/memberships`, `POST /admin/settlements` require an `Idempotency-Key` header; replays return the original response |
| Correlation | Accept `x-correlation-id`, always return it |
| Responses | DTO classes only — never raw Prisma rows (avoids leaking columns such as `passwordHash`) |

## 2. Envelopes

### Every response: one envelope (`ApiResponseDto`)

Success and error responses share the same fields. `ResponseEnvelopeInterceptor` wraps every success; `ProblemDetailsFilter` builds every error. A `204` has no body.

```json
{
  "isSuccess": true,
  "statusCode": 200,
  "message": "OK",
  "description": null,
  "data": { "id": "0194…", "status": "PENDING" },
  "errors": null,
  "code": null,
  "correlationId": "7c1d…"
}
```

- `data` is the endpoint's response DTO (null on errors). `code` is null on success.
- Clients switch on `code` and `isSuccess`, never on `message`.

### Collections: keyset (cursor) pagination, always

```http
GET /v1/client/bookings?limit=20&cursor=eyJjIjoiMjAyNi0xMS0wMlQxNDowMDowMFoiLCJpIjoiMDE5NC4uLiJ9
```

```json
{
  "isSuccess": true,
  "statusCode": 200,
  "message": "OK",
  "description": null,
  "data": {
    "items": [ { "id": "0194…" } ],
    "page": { "nextCursor": "eyJ…", "hasMore": true }
  },
  "errors": null,
  "code": null,
  "correlationId": "7c1d…"
}
```

- `limit` default 20, max 100. The cursor is opaque (base64 of the last `(sortKey, id)`); never exposes offsets.
- Sort is fixed per endpoint, with `id` as tie-breaker. Filters are explicit query params (`status`, `cityId`, `from`, `to`), validated by DTO. No `OFFSET` anywhere.

### Errors: same envelope, `isSuccess: false`

```json
{
  "isSuccess": false,
  "statusCode": 409,
  "message": "Seat unavailable",
  "description": "Seats A5, A6 were taken by another customer.",
  "data": null,
  "errors": { "seatIds": ["0194…", "0194…"] },
  "code": "SEAT_UNAVAILABLE",
  "correlationId": "7c1d…"
}
```

Validation errors (status 422) put the field list in `errors`: `[{ "field": "seatIds", "message": "must contain at most 10 elements" }]`. Other errors put their extra fields there, or `null`.

The clients switch on `code`, which is stable and documented; `description` is for humans.

### Error catalogue

| `code` | Status | When |
| --- | --- | --- |
| `VALIDATION_FAILED` | 422 | DTO validation |
| `UNAUTHENTICATED` / `TOKEN_EXPIRED` | 401 | Missing, invalid or expired access token |
| `INVALID_CREDENTIALS` | 401 | Wrong email or password (one message for both, so accounts cannot be probed) |
| `LINK_INVALID` | 422 | Emailed token (set/reset password) unknown, used or expired |
| `EMAIL_TAKEN` | 409 | Registration or onboarding with an email that already has an account |
| `COMPANY_SLUG_TAKEN` | 409 | Onboarding a company whose slug already exists |
| `CITY_EXISTS` | 409 | A city with that name already exists in that state (compared ignoring case) |
| `SCREEN_EXISTS` | 409 | The theater already has a screen with that name (compared ignoring case) |
| `SEAT_CATEGORY_EXISTS` | 409 | The company already has a seat category with that name |
| `TAX_RATE_EXISTS` | 409 | A rate for that item type already starts at that moment |
| `MEMBERSHIP_PLAN_EXISTS` | 409 | A membership plan with that name already exists (ignoring case) |
| `THEATER_EXISTS` | 409 | The company already has a theater with that name in that city (compared ignoring case) |
| `EMPLOYEE_ID_TAKEN` | 409 | The employee ID is already used in that company (by staff or a pending invitation) |
| `FORBIDDEN` | 403 | Missing permission, or the route is not available to the caller's account type |
| `COMPANY_CONTEXT_REQUIRED` | 400 | Super admin called a company route without a valid `X-Company-Id` |
| `NOT_FOUND` | 404 | Missing or outside the caller's tenant |
| `RATE_LIMITED` | 429 | Throttled (`Retry-After` set) |
| `INVALID_STATE_TRANSITION` | 409 | Action not allowed in the current state |
| `SEAT_UNAVAILABLE` | 409 | A seat is held or sold |
| `SEAT_LIMIT_EXCEEDED` | 422 | (Unused: more than 10 seats is `VALIDATION_FAILED` on `seatIds`) |
| `OPEN_CHECKOUT_EXISTS` | 409 | Customer already has a pending booking for this show |
| `BOOKING_EXPIRED` | 409 | Hold ran out |
| `SHOW_NOT_BOOKABLE` | 409 | Show started, cancelled or completed |
| `SHOW_OVERLAP` | 409 | Overlaps another show on the screen |
| `REFUND_NOT_ALLOWED` | 409 | Show already ended / open request exists |
| `REFUND_AMOUNT_EXCEEDS_PAID` | 422 | Approved amount greater than paid minus refunded |
| `TICKET_ALREADY_USED` | 409 | QR scanned twice |
| `TICKET_INVALID` | 422 | Signature check failed or ticket void |
| `MEMBERSHIP_ALREADY_ACTIVE` | 409 | The customer already has an active membership with that company (an unpaid purchase in progress is `INVALID_STATE_TRANSITION` with `errors.membershipId`) |
| `FOOD_ITEM_EXISTS` | 409 | The company already has a menu item with that name in that scope (company-wide, or the same theater), ignoring case |
| `STORAGE_UNAVAILABLE` | 503 | File storage (movie posters and banners) is down or not configured |
| `SETTLEMENT_EXCEEDS_BALANCE` | 422 | Payout larger than the payable balance (`errors.balance` says what it is) |
| `SETTLEMENT_EXISTS` | 409 | That bank reference was already recorded for a payout |
| `PAYMENT_PROVIDER_UNAVAILABLE` | 502 | Gateway not reachable |
| `IDEMPOTENCY_KEY_REUSED` | 422 | Same key, different request body |
| `INTERNAL` | 500 | Anything else; see log by `correlationId` |

## 3. Authentication

| | |
| --- | --- |
| Access token | JWT, 15 minutes. Claims: `sub`, `kind`, `companyId` (staff only; the super admin has none). Sent as `Authorization: Bearer <JWT>` (the header wins) or as the `access_token` `HttpOnly; Secure; SameSite=Lax` cookie set by login and refresh. A cookie-authenticated `POST`/`PATCH`/`PUT`/`DELETE` is rejected with 403 (CSRF) when it has an `Origin` other than `FRONTEND_ORIGIN`; no `Origin` (Postman, curl, servers) is allowed, since browsers always send it on cross-site writes. The login body still returns the token for non-browser clients |
| Refresh | `POST /v1/auth/refresh` using the `HttpOnly` refresh cookie; rotates on every use |
| Permissions | Not in the token. `GET /v1/auth/me` returns the permission list so the portal can hide menus (the frontend works with permission codes only, never role names); the server still checks every call. **For a super admin the list is every permission code**, because they may do everything on company routes |
| Throttling | Global default; `/auth/*` and `POST /client/bookings` stricter; per-IP and per-account |

## 4. Endpoint catalogue

`P:` = required permission. Super admin passes platform routes by kind; client routes need `kind = CLIENT`. All collection `GET`s are paginated.

### 4.1 Auth (`/v1/auth`)

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/register` | Client sign-up (email, password) |
| POST | `/login` | Email + password → access token, refresh cookie |
| POST | `/refresh` | Rotate refresh token |
| POST | `/logout` | Revoke the session family |
| POST | `/password/setup` | Set password with emailed token (new owner, invited staff) |
| POST | `/password/forgot`, `/password/reset` | Reset flow (`forgot` always answers 202) |
| GET | `/me` | The logged-in user, any kind: profile, `employeeId`, `isOwner`, `company` (staff only, else null) and `permissions` (super admin all, customers none). Needs a login, no company header |
| POST | `/password/change` | Logged-in user changes their password (needs the current one); ends their other sessions |
| POST | `/invitations/{token}/accept` | Staff accepts an invitation: body `fullName`, `password`, optional `phone`; `204`, then they log in |

### 4.2 Public (`/v1/public`, no auth)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/cities` | Only cities with a theater customers can book at |
| GET | `/theaters?cityId=` | Theaters in a city (`cityId` required) |
| GET | `/movies?cityId=&q=` | Movies with a show still bookable in the city (`cityId` required) |
| GET | `/movies/{id}` | Details (`404` once removed from the catalog) |
| GET | `/shows?cityId=&movieId=&date=` | One day's shows grouped by theater (`cityId` required; `date` is an India calendar day, default today) |
| GET | `/shows/{id}` | Show, prices by category, company policy, `bookable` |
| GET | `/shows/{id}/seats` | Seat map with `AVAILABLE`/`HELD`/`SOLD` |
| GET | `/shows/{id}/food` | Food menu |
| GET | `/companies/{id}/membership-offers` | Plans a company sells |

**What the public surface shows.** Only things a customer can act on: an active city, a live (not deleted) theater of a company that is still `ACTIVE` (a suspended company disappears from the app), and a show that is `SCHEDULED`, has not started, and whose movie is still in the catalog. Never commissions, fees, staff, slugs or booking data. `GET /shows` covers one Indian calendar day (00:00 to 24:00 IST; `date=2026-12-25`, a real date or `422`) and is capped at 1000 shows. `GET /shows/{id}` still answers for a cancelled or started show (`status`, `bookable: false`) so an old link explains itself, and is `404` for a deleted theater or suspended company. Lists are keyset paged by name or title (`cities`, `theaters`, `movies`); a bad token on a public route is ignored. Responses carry `Cache-Control: public, max-age=60` (cities, theaters, movie details) or `max-age=30` (movies, shows); all public routes share the global per-IP rate limit. The seat map, food and membership offers are added with booking and later milestones. Frontend reference: [api-documentation/10-public-browse.md](../api-documentation/10-public-browse.md).

### 4.3 Client (`/v1/client`, customer)

| Method | Path | Purpose |
| --- | --- | --- |
| GET / PATCH | `/me` | Profile |
| POST | `/bookings` | Create booking: hold seats + food, returns payment details, `heldUntil`. `Idempotency-Key` required |
| GET | `/bookings`, `/bookings/{id}` | My orders |
| POST | `/bookings/{id}/cancellation` | Abandon a pending booking and release the hold |
| GET | `/bookings/{id}/ticket` | Ticket with QR payload |
| GET | `/bookings/{id}/ticket/download` | PDF/PNG |
| GET | `/bookings/{id}/invoice` | Invoice (mocked) |
| GET | `/payments` | Payment history |
| POST | `/bookings/{id}/refund-requests` | Ask for cancellation + refund |
| GET | `/refund-requests` | My requests |
| POST | `/memberships` | Buy a membership (`offerId`); price plus membership tax is charged, returns the payment to make. `Idempotency-Key` required |
| GET | `/memberships`, `/memberships/{id}`, `/memberships/{id}/invoice` | My memberships (a lapsed one reads `EXPIRED`) and the paid one's invoice |
| POST | `/support-tickets` · GET `/support-tickets`, `/{id}` · POST `/{id}/messages` | Help tickets |

### 4.4 Admin (`/v1/admin`, company staff; tenant from token)

**Who can call these routes**

| Caller | Company comes from | Permissions |
| --- | --- | --- |
| Company staff | Their token. An `X-Company-Id` header is ignored | Their role's permissions |
| Super admin | The **`X-Company-Id`** header, required on every call: missing or not a uuid → `400 COMPANY_CONTEXT_REQUIRED`, unknown company → `404 NOT_FOUND`. | All of them; `GET /me` returns every permission code. Theater scope (`staff_theaters`) does not apply |
| Customer | n/a | `403 FORBIDDEN` |

A suspended company can still be acted on by the super admin. Every write by a super admin is audit-logged with the actor and the company they acted on. Money and ledger records stay append-only for everyone.

| Area | Endpoints | Permission |
| --- | --- | --- |
| Me | `GET /me` (profile, company, theaters, permissions) | any staff |
| Company | `PATCH /company` (policies; the company itself comes from `GET /v1/auth/me`); `GET /company/membership-offers`, `PUT /company/membership-offers/{planId}` (opt in/out + price) | any staff (read), `company.manage`, `membership.manage` |
| Theaters | `GET/POST /theaters`, `GET/PATCH/DELETE /theaters/{id}` | `theater.read` (reads), `theater.manage` |
| Screens & seats | `/theaters/{id}/screens`, `/screens/{id}`, `PUT /screens/{id}/seats` (layout), `/seat-categories` | `screen.read` (reads), `screen.manage` |
| Shows | `GET/POST /shows`, `GET/PATCH /shows/{id}`, `PUT /shows/{id}/prices`, `POST /shows/{id}/cancellation` | `show.read` (reads), `show.manage`, `show.cancel` |
| Food | `/food-items` CRUD | `food.read` (reads), `food.manage` |
| Staff | `GET /staff`, `GET /staff/roles`, `GET/POST /staff-invitations`, `POST /staff-invitations/{id}/resend`, `PATCH /staff/{id}` (role, theaters, employee ID), `DELETE /staff/{id}` (deactivate), `POST /staff/{id}/reactivation` | `staff.read` (reads), `staff.manage` |
| Bookings | `GET /bookings`, `GET /bookings/{id}` | `booking.read` |
| Tickets | `POST /tickets/verify` (QR + `employeeId`) | `ticket.verify` |
| Refund requests | `GET /refund-requests`, `POST /refund-requests/{id}/approval` (`amount`), `POST /refund-requests/{id}/rejection` | `refund.review` |
| Support | `GET/POST /support-tickets`, `PATCH /support-tickets/{id}`, `POST /…/messages` | `support.handle`; creating a platform request needs `platform_request.create` |
| Workers | `GET /workers`, `POST /workers` (assign by `employeeId`), `POST /workers/{id}/release` | `worker.manage` |
| Reports | `GET /reports/sales?from=&to=&theaterId=` | `report.read` |
| Read-only for scheduling | `GET /movies` (global catalog), `GET /cities` | any staff |

Maintenance staff see only their assigned theaters in every list.

### 4.5 Permission matrix

The master list lives in one place: [src/common/auth/permissions.ts](../../../src/common/auth/permissions.ts) (`Permission`, `ALL_PERMISSIONS`, `SYSTEM_ROLE_PERMISSIONS`). Controllers, the seed and the portal's `GET /v1/auth/me` all read from it; a unit test (`permissions.spec.ts`) enforces unique codes, owner = everything, other roles ⊆ owner. Adding a permission = add it there, add it to the roles that need it, ship (the seed upserts it).

| Code | Owner | Maintenance | Grants |
| --- | :-: | :-: | --- |
| `company.manage` | ✓ | | Edit the company's cancellation/refund policy |
| `membership.manage` | ✓ | | Opt in to plans, set price, switch offers on/off, request an opt-out |
| `theater.read` | ✓ | ✓ | View theaters |
| `theater.manage` | ✓ | | Create/edit/delete theaters |
| `screen.read` | ✓ | ✓ | View screens, seats, categories |
| `screen.manage` | ✓ | | Edit screens, seat layouts, categories |
| `show.read` | ✓ | ✓ | View shows |
| `show.manage` | ✓ | | Create/edit shows and prices |
| `show.cancel` | ✓ | | Cancel a show (triggers full refunds) |
| `food.read` | ✓ | ✓ | View food items |
| `food.manage` | ✓ | | Edit food items |
| `staff.read` | ✓ | | View staff and invitations |
| `staff.manage` | ✓ | | Invite staff, change role/theaters, deactivate |
| `booking.read` | ✓ | ✓ | View bookings |
| `ticket.verify` | ✓ | ✓ | Verify/scan a ticket (records the gate employee ID) |
| `refund.review` | ✓ | ✓ | Approve (with amount) or reject refund requests |
| `support.handle` | ✓ | ✓ | Work help and maintenance tickets |
| `platform_request.create` | ✓ | | Raise a request to the super admin |
| `worker.manage` | ✓ | | Assign/release gate and maintenance workers by employee ID |
| `report.read` | ✓ | | Company sales report (the super admin has the platform-wide one) |

Theater scope is separate from permissions: staff who are not the owner only act on theaters in `staff_theaters`, in every list and action (none assigned means none visible); the owner and the super admin reach every theater. A theater outside the caller's scope answers `404`, like another company's. The client app does not use this table. One service decides it for every module: `TheaterScopeService.forActor(actor, companyId)` in `rbac`; new theater-bound endpoints (screens, shows, bookings) must apply it.

### 4.6 Platform (`/v1/platform`, super admin)

| Area | Endpoints |
| --- | --- |
| Companies | `GET/POST /companies` (creates company + owner + sends setup email; see below), `GET/PATCH /companies/{id}` (commission rates, status), `POST /companies/{id}/registration-fee` (see below) |
| Catalog | `GET/POST /cities`, `GET/PATCH /cities/{id}`; `GET/POST /movies`, `GET/PATCH/DELETE /movies/{id}` (see below) |
| Membership plans | `GET/POST /membership-plans`, `GET/PATCH /membership-plans/{id}` (retire with `isActive: false`; never deleted), `GET /membership-opt-out-requests`, `POST /membership-opt-out-requests/{id}/approval` and `/rejection` (see below) |
| Tax | `GET /tax-rates`, `POST /tax-rates` (new effective rate; never edits) |
| Requests | `/platform-requests` (list, update, resolve) |
| Money | `GET /companies/{id}/balance`, `GET/POST /settlements` (`Idempotency-Key`), `POST /ledger-adjustments` (memo required) |
| Audit | `GET /audit-logs?companyId=&actorId=&module=&action=&entityType=&entityId=&from=&to=` (newest first, keyset paged; `from`/`to` are ISO 8601, inclusive) |
| Bookings | `GET /bookings`, `GET /bookings/{id}` (all companies; filters `companyId`, `theaterId`, `status`, `from`, `to`; each row shows the commission the platform earns on it) |
| Reports | `GET /reports/sales?companyId=&from=&to=` (platform-wide or one company: gross sales, commission, company share) |
| Dashboard | `GET /dashboard` (income, companies, bookings, pending payouts) |

**`POST /v1/platform/companies`** (`201`). Body: `name`, optional `slug` (made from `name`), `salesCommissionPercent`, `membershipCommissionPercent` (percent, 0 to 100, up to two decimals, e.g. `12.5`; stored as basis points), `registrationFee` (paise), `cancellationPolicy`, `refundPolicy`, and `owner: { fullName, email, phone?, employeeId? }`. In one transaction it creates the company, the owner (`INVITED`, no password) with the system role `COMPANY_OWNER`, the audit entry and the outbox event `user.set_password_requested`. The worker then issues a 72-hour token and sends the "set your password" email; the owner opens the link and calls `POST /v1/auth/password/setup`. The worker (`pnpm start:worker`) must be running for the email to go out. Response `data`: `{ company, owner: { userId, email, fullName, employeeId, status } }`.

**Company reads and edits.** `GET /v1/platform/companies?status=&q=&limit=&cursor=` lists newest first (`q` matches name or slug); `GET /v1/platform/companies/{id}` adds the owner. `PATCH /v1/platform/companies/{id}` takes any of `salesCommissionPercent`, `membershipCommissionPercent`, `status` (`ACTIVE` or `SUSPENDED`), at least one; it writes nothing and leaves no audit entry when nothing differs. Past bookings keep the rates they were made with. A suspended company's staff cannot log in or refresh (an access token already issued lasts up to 15 minutes). `POST /v1/platform/companies/{id}/registration-fee` (`200`; optional body `{ method: "CASH", reference? }`, cash is the only method until the payment gateway of milestone 5b adds online payment) records the fee paid, once: it sets `registrationFeePaidAt` and adds a `PLATFORM_INCOME` / `REGISTRATION_FEE` ledger entry for the fee amount (none when the fee is 0); a second call is `409 INVALID_STATE_TRANSITION`.

**Resending the owner's invitation.** `POST /v1/platform/companies/{id}/owner/resend-invitation` (`202`) queues a new "set your password" email for an owner who has not set a password yet; the new link retires the old one (issuing a token retires earlier unused tokens of the same purpose). An owner who already has a password gets `409 INVALID_STATE_TRANSITION` and uses "forgot password". Audit action `company.owner_invitation_resent`.

**Admin portal, own company.** The company's details (name, status, policies) come back in `GET /v1/auth/me`, without money terms. `PATCH /v1/admin/company` (`company.manage`) edits `cancellationPolicy` and `refundPolicy` (non-empty, at most 2000 characters; at least one field). The company always comes from the token (a super admin sends `X-Company-Id`).

**Employee ID.** Every staff member, owners included, has an `employeeId`, unique inside their company. A company may give its own (letters, digits and `. _ - /`, at most 40 characters). When none is given the ID is `bmt_<user id>`.

**Catalog (cities and movies).** Global data owned by the super admin; every write is audit-logged (module `catalog`, no company). *Cities:* `POST` takes `name` and `state` (unique together, ignoring case, else `409 CITY_EXISTS`); `PATCH` changes `name`, `state` or `isActive` (at least one; nothing is written or logged when no value differs). A city is switched off, never deleted, because theaters refer to it. `GET` lists by name (`q` matches name or state, `isActive=true|false`). *Movies:* `title`, `description`, `durationMinutes` (1 to 600), `language`, `certification` (`U`, `UA`, `A`, `S`), `genres` (up to 10, tidied: trimmed, first letter capitalised, no repeats) and `releaseDate` (`YYYY-MM-DD`). `DELETE` removes a movie from the catalog (`204`, soft delete so past shows and bookings keep working; a second delete or an edit of a removed movie is `409 INVALID_STATE_TRANSITION`; it is refused with `409 INVALID_STATE_TRANSITION` while any company has an upcoming show of the movie (scheduled and not yet ended); they must cancel those shows first). `GET /movies` lists newest first with `q` (title), `genre`, `language`, and `includeDeleted=true`. Company staff get the same data read-only and without removed movies or inactive cities: `GET /v1/admin/cities`, `/v1/admin/movies`, `/v1/admin/movies/{id}` (any staff, for scheduling shows). The public browse endpoints come after theaters and shows exist.

**Theaters.** `GET /v1/admin/theaters` (`theater.read`; `q` on the name, `cityId`; by name, cursor paged) and `GET /{id}` return `{ id, name, address, pincode, city: { id, name, state }, createdAt }`. `POST` and `PATCH /{id}` (`theater.manage`) take `name`, `address`, `pincode` (6 digits) and `cityId` (an active city; else `422`); a duplicate name in the same city is `409 THEATER_EXISTS`; `PATCH` needs at least one field and logs only real changes. `DELETE /{id}` (`204`) removes the theater and its screens from use (soft delete, past shows and bookings keep working; it is refused with `409 INVALID_STATE_TRANSITION` while any of its screens has an upcoming show). Adding and removing theaters is for the owner and the super admin: staff limited to some theaters can read and edit their own but get `403` for add and remove (and `404` for a theater outside their scope). Audit actions: `theater.created`, `theater.updated`, `theater.deleted`.

**Screens.** `GET/POST /v1/admin/theaters/{theaterId}/screens` (cursor paged by name; `screen.read` / `screen.manage`), `GET/PATCH/DELETE /v1/admin/screens/{id}`. A screen is `{ id, theaterId, name, seatCount, createdAt }`; the name is unique in its theater among live screens (`409 SCREEN_EXISTS`); `DELETE` is a soft delete (`204`; it is refused with `409 INVALID_STATE_TRANSITION` while the screen has an upcoming show). Everything follows the theater scope: a screen in a theater outside the caller's scope is `404`. Staff assigned to a theater may manage the screens of that theater. Audit: `screen.created`, `screen.updated`, `screen.deleted`.

**Memberships: plans and opt-in** (module `memberships`). *Plans* are the super admin's templates (`/v1/platform/membership-plans`): `name` (unique ignoring case, else `409 MEMBERSHIP_PLAN_EXISTS`), `durationDays` (1 to 3650), `discountBps` (1 to 10000, applied to seat prices only), `benefits`, `suggestedPrice` (paise, only a hint). `PATCH` edits any field; existing members and company offers are untouched. `isActive: false` retires a plan: companies can no longer opt in to it, but companies already on it keep it. *Opting in* is the owner's (`membership.manage`, `/v1/admin/company/membership-offers`): `GET` lists the active plans plus any plan the company already has an offer on, each with `offer` (`price`, `state`, `terminatedAt`) and the latest `optOutRequest`; `PUT /{planId}` `{ price }` opts in with the company's own price or reprices an existing offer (a retired plan cannot be opted in to: `409`); `PATCH /{planId}` `{ isActive }` is the on/off switch (off stops new sales, existing members keep their benefits). Offer `state` is `ACTIVE`, `INACTIVE` (switched off) or `TERMINATED`. **Opting in is a commitment:** there is no delete. `POST /{planId}/opt-out-requests` `{ reason? }` asks the super admin to let the company leave (one open request per plan, else `409`); the super admin's `POST /v1/platform/membership-opt-out-requests/{id}/approval` ends the offer (`TERMINATED`: no sales, the owner cannot switch it on, members keep their benefits until expiry) and `/rejection` leaves it as it was; both take an optional `{ note }` and are `409` once decided. A company whose opt-out was approved may opt in again with `PUT`. `GET /v1/platform/membership-opt-out-requests` lists newest first (`status`, `companyId`, cursor paged) with the company, plan, price and `activeMembers`. Audit: `membership_plan.created|updated`, `membership_offer.opted_in|opted_in_again|price_changed|activated|deactivated`, `membership_opt_out.requested|approved|rejected`. Buying a membership and the discount at checkout are described under "Food and membership purchase (milestone 6)" below. Details for the frontend: [api-documentation/09-memberships.md](../api-documentation/09-memberships.md).

**Tax rates** (module `pricing`, `/v1/platform/tax-rates`, super admin only). `GET` lists the history newest start first (`itemType=TICKET|FOOD|MEMBERSHIP`, cursor paged); each row has `isCurrent`, true for the row in force now for its type. `POST` takes `itemType`, `rateBps` (0 to 10000; 18% is 1800) and optional `effectiveFrom` (ISO 8601, default now, never in the past, else `422`). Rows are never edited or deleted: a change is a new row, and a second row for the same type and moment is `409 TAX_RATE_EXISTS`. Bookings copy the rate in force when they are made, so a later row never changes an old booking. Audit: `tax_rate.added` (no company).

**Shows** (module `shows`, `/v1/admin/shows`). A show is one screening: `screenId`, `movieId`, `startsAt`, `intervalOffsetMinutes` (1 up to film length minus 1), `intervalDurationMinutes` (0 to 60) and a price for **every** seat category the screen's active seats use (no missing, extra or repeated ones; a screen without seats cannot be scheduled). `endsAt` is computed: start + film + interval + `SHOW_CLEANING_BUFFER_MINUTES`; it is stored so the overlap rule keeps screens clean, and `GET /v1/admin/shows/settings` (`show.read`) returns `{ cleaningBufferMinutes, maxIntervalMinutes }` so a form can show the end time before saving. A show cannot start before the movie's release date (the day begins at 00:00 India time, 18:30 UTC the evening before): `422` on `startsAt`, on create and when moving a show. The database's exclusion constraint rejects an overlapping live show on the screen and the service maps it to `409 SHOW_OVERLAP` (also under concurrent creates); a cancelled show frees its slot and back-to-back shows are fine. `GET` lists latest start first (`theaterId`, `screenId`, `movieId`, `status`, `from`, `to`, cursor paged), everything limited to the caller's theater scope (outside it is `404`). `PATCH` changes timing only and is refused (`409 INVALID_STATE_TRANSITION`) for a show that is not scheduled, has started, or already has a pending or confirmed booking. `PUT /{id}/prices` replaces the price list and stays allowed with bookings because bookings snapshot their prices. `POST /{id}/cancellation` (optional `reason`) sets `CANCELLED` and emits `show.cancelled`; the refunds module then cancels and fully refunds every paid booking (`BOOKING_SHOW_CANCELLED` mail), releases unpaid holds, and voids the tickets. Audit: `show.created`, `show.updated`, `show.prices_replaced`, `show.cancelled`. Details for the frontend: [api-documentation/08-admin-shows.md](../api-documentation/08-admin-shows.md).

**Seat categories** (`/v1/admin/seat-categories`: Gold, Silver, Recliner…). Company-wide: `GET` (list by `sortOrder`, `screen.read`), `GET/{id}`, and `POST`, `PATCH /{id}`, `DELETE /{id}` (`screen.manage`, owner and super admin only: they price seats in every theater, so scoped staff get `403` on writes). Body `name` (unique in the company ignoring case, `409 SEAT_CATEGORY_EXISTS`) and `sortOrder` (0 to 1000, lower first). `DELETE` works only for a category nothing uses; one used by seats, show prices or bookings is `409 INVALID_STATE_TRANSITION`. Audit: `seat_category.*`.

**Seat layout.** `GET /v1/admin/screens/{id}/seats` returns `{ screenId, seatCount, rows: [{ label, seats: [{ id, number, col, categoryId }] }] }` (live seats, rows A to Z, seats in grid order; gaps in `col` are aisles). `PUT /v1/admin/screens/{id}/seats` (`screen.manage`) replaces the whole layout with `{ rows: [{ label, categoryId?, seats: [{ number, col, categoryId? }] }] }`: row labels are 1 to 3 letters (upper-cased), a seat takes its own category or its row's, categories must be the company's, row labels, seat numbers and columns must be unique (inside the row for the last two), at least one and at most 1500 seats. Problems come back together as `422` with paths like `rows.0.seats.2.col`, and nothing changes. A seat keeps its id when its row and number stay, so existing prices and bookings still point at it; a seat that leaves the layout is deleted, or only switched off (`isActive = false`) when a booking refers to it, and comes back if a later layout includes it. The response is `{ seatCount, created, updated, removed, retired }`; an identical layout writes and logs nothing. The screen row is locked for the transaction, so two edits cannot interleave. Audit: `screen.layout_replaced`. A layout that uses a seat category an upcoming show on the screen has no price for is refused with `409 INVALID_STATE_TRANSITION` (`errors.showIds` lists those shows); cancel them first. Layouts with the categories the shows are priced for are always fine.

**Staff invitations.** `POST /v1/admin/staff-invitations` (`staff.manage`) takes `email`, `roleId` (from `GET /v1/admin/staff/roles`: the shared system roles except the owner, plus the company's own), optional `theaterIds` (must be the company's) and optional `employeeId`. It stores the invitation and queues the email in one transaction; the worker issues the link token when it sends the email (so the token is never in the outbox) and the link is valid 72 hours. `POST /v1/auth/invitations/{token}/accept` creates the account (`ACTIVE`), the staff record, the theaters and the audit entry in one transaction; the link works once. `POST /staff-invitations/{id}/resend` (`202`) sends a new link and the old one stops. Errors: `EMAIL_TAKEN` (already an account), `409 INVALID_STATE_TRANSITION` (a pending invitation exists, or it was accepted), `EMPLOYEE_ID_TAKEN`, `422` for a role or theater that is not the company's, `LINK_INVALID` for an unknown, used or expired link. The worker (`pnpm start:worker`) must be running for the email. Audit actions: `staff.invited`, `staff.invitation_resent`, `staff.invitation_accepted`.

**Managing staff.** `PATCH /v1/admin/staff/{id}` changes `roleId`, `theaterIds` (replaces the list) and `employeeId` (send at least one); `DELETE` deactivates (permissions drop at once, refresh tokens are revoked, so the person cannot sign in again) and `POST …/reactivation` undoes it. The owner cannot be changed or deactivated, and nobody can deactivate themselves (`409 INVALID_STATE_TRANSITION`). Another company's staff id answers `404`. Audit actions: `staff.updated`, `staff.deactivated`, `staff.reactivated`.

### 4.7 Webhooks (`/v1/webhooks`)

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/payments/{provider}` | Raw body, signature header verified first, always `200` after durable write, no auth guard, excluded from throttling |

## 5. Worked example: booking

**Request**

```http
POST /v1/client/bookings
Authorization: Bearer …
Idempotency-Key: 5b1c…
Content-Type: application/json

{
  "showId": "0194…",
  "seatIds": ["0194…a", "0194…b"],
  "food": [{ "foodItemId": "0194…f", "quantity": 2, "slot": "PRE_INTERVAL" }]
}
```

**201 Created**

```json
{
  "id": "0194…",
  "reference": "BMT-7K3Q9X",
  "status": "PENDING",
  "heldUntil": "2026-11-02T14:10:00.000Z",
  "pricing": {
    "currency": "INR",
    "seatsSubtotal": 50000,
    "discount": { "bps": 1000, "amount": 5000 },
    "foodSubtotal": 24000,
    "tax": 9000,
    "total": 78000
  },
  "payment": { "provider": "razorpay", "orderId": "order_Nx…", "amount": 78000 }
}
```

Errors: `409 SEAT_UNAVAILABLE`, `422 SEAT_LIMIT_EXCEEDED`, `409 OPEN_CHECKOUT_EXISTS`, `409 SHOW_NOT_BOOKABLE`, `502 PAYMENT_PROVIDER_UNAVAILABLE`.

The client then pays at the gateway and polls `GET /v1/client/bookings/{id}` until `status = CONFIRMED` (or `EXPIRED`); confirmation arrives asynchronously through the webhook (system-design 4.1).

## 6. Evolution and compatibility

- Adding fields, endpoints or enum **output** values is non-breaking; clients must ignore unknown fields.
- Removing/renaming fields, changing types or semantics, or tightening validation is breaking → new version.
- Every endpoint is tagged by surface in Swagger (`@ApiTags('client: bookings')`), so `/docs` doubles as per-surface reference.
- Contract check in CI: export `/docs-json`, lint with `npx @redocly/cli lint`, and diff against the previous version to flag breaking changes (added once the first surface is stable).

### Food and membership purchase (milestone 6)

**Food** (module `food`). The menu is the company's: an item is sold at every theater (no `theaterId`) or at one. `GET/POST /v1/admin/food-items`, `GET/PATCH/DELETE /{id}` (`food.read` / `food.manage`): `name` (1 to 80), `price` (paise, 0 to 10,000,000, before tax), `theaterId?`, `isAvailable`. Names are unique per scope ignoring case (`409 FOOD_ITEM_EXISTS`, enforced by a partial unique index, so simultaneous creates cannot both win); a deleted item frees its name. Staff limited to some theaters see company-wide items and their theaters' items; only the owner manages company-wide items. `GET /v1/public/shows/{id}/food` lists what is on sale at the show's theater plus the slots `PRE_INTERVAL` / `POST_INTERVAL`. `POST /v1/client/bookings` takes `food: [{ foodItemId, quantity (1 to 20), slot }]` (up to 20 lines, each item once per slot): items must be live, available and sold at the show's theater, else `422` on `food.N.foodItemId`. Food is priced with the food tax rate in force, never discounted, and each line's name, unit price, quantity, slot and tax are copied onto the booking, so later menu changes never touch it. Fulfilment stays manual: staff see `food: [{ name, quantity, slot }]` (no prices) on bookings, and the ticket and the gate scan show it too.

**Buying a membership** (module `memberships`). `GET /v1/public/companies/{id}/membership-offers` lists what a company sells now (`price`, `taxAmount`, `totalAmount`, the plan's `discountBps`, `durationDays`, `benefits`); `404` for a suspended company. `POST /v1/client/memberships { offerId }` (`Idempotency-Key`) creates a `PENDING` membership and a `MEMBERSHIP` payment of price plus membership tax; the plan's discount and length and the company's membership commission rate are copied onto the membership. When the payment settles (`payment.succeeded`, worker) it becomes `ACTIVE` for `durationDays` from that moment, an invoice `INV-M-…` is created and `membership.activated` sends the email; a failed payment makes it `FAILED` (a late success still activates it, since no seat can be lost). A free plan activates at once with no payment. One at a time per customer and company (a lock inside the transaction, so simultaneous requests cannot both pass): an in-force membership is `409 MEMBERSHIP_ALREADY_ACTIVE`, an unpaid attempt younger than 30 minutes is `409 INVALID_STATE_TRANSITION` (`errors.membershipId`), an older one is given up on. An offer that is switched off, terminated, unknown, or of a suspended company is `404`. Members keep their benefits until expiry when the company switches a plan off or leaves it.

**The discount at checkout.** `POST /v1/client/bookings` looks up the customer's membership with the show's company that is in force now and takes its `discountBps` off each seat price (seats only, never food); tax is on the discounted price, and the platform's ticket commission is on it too. The booking records `customerMembershipId` and `discountBps` and returns `membership: { id, planName, discountBps }` (null when none). A membership that is unpaid, failed, expired, or with another company gives nothing. Frontend references: [15-food.md](../api-documentation/15-food.md), [16-membership-purchase.md](../api-documentation/16-membership-purchase.md).

### Ledger, settlements and reports (milestone 8)

**Recognition** (worker, every minute): `ShowCompletionService` completes shows whose `ends_at` has passed and their `CONFIRMED` bookings; `LedgerRecognitionService` then writes each booking's ledger entries (idempotent: one transaction per booking under a row lock, with the database refusing a second entry of the same type; the `ledger_recognised_at` stamp is written with them). Retained money is `paid - refunded`, split over ticket base, ticket tax, food base and food tax by largest remainder so the parts add up exactly; commission is on the two pre-tax parts at the booking's own rate (half up, ticket and food apart); company payable gets the rest. A booking waits while a refund is still pending, and a booking of a cancelled show is stamped without entries once nothing is owed back. A membership's payout and commission are written when it is activated. Entries are append-only (database trigger).

**Money for the super admin** (`/v1/platform`): `GET /companies/{id}/balance` (`payable`, `pendingNotYetEarned`, `platformIncome`, `settledTotal`, `lastSettlementAt`), `GET/POST /settlements` (`Idempotency-Key`: the company row is locked, the balance read inside the lock, `422 SETTLEMENT_EXCEEDS_BALANCE` over it, `409 SETTLEMENT_EXISTS` for a repeated bank reference, a negative `SETTLEMENT` entry written with the payout), `POST /ledger-adjustments` (`Idempotency-Key`; memo required; signed amount on `COMPANY_PAYABLE` or `PLATFORM_INCOME`), `GET /ledger-entries` (filters, keyset paged). Audit: `settlement.recorded`, `ledger.adjusted`.

**Reports** (module `reports`). Period: India days, both ends included, default the last 30 days, at most 366; a booking belongs to the day it was paid (`confirmed_at`); free bookings are excluded. `GET /v1/admin/reports/sales` (`report.read`, theater scoped, optional `theaterId`): totals, `byDay`, `byTheater`, `byMovie`; never any commission. `GET /v1/platform/reports/sales` (`companyId?`): the same plus `commissionEarned` (from the ledger), `commissionPending` (computed for confirmed bookings with the ledger's rounding), `companyShare`, `byCompany`, and `memberships`. `GET /v1/platform/dashboard`: income (all `PLATFORM_INCOME`), pending (paid less refunded on `CONFIRMED` bookings), payable (all `COMPANY_PAYABLE`), company, customer and booking counts, today's sales (India time), active memberships. The owner also has `GET /v1/admin/payouts` and `/payouts/balance` (`report.read`): what the company is owed and has been paid, without the commission. Frontend references: [17-platform-money.md](../api-documentation/17-platform-money.md), [18-admin-reports-and-payouts.md](../api-documentation/18-admin-reports-and-payouts.md).
