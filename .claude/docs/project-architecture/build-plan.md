# Build plan: module by module

The foundation (config, database, seed, errors, tenancy, outbox, money, pagination, CI) is done: see [project foundation setup](../project-foundation-setup/README.md). This page is the order in which the business modules are built. It refines the delivery plan in [project-architecture, section 9](project-architecture.md#9-delivery-plan) and uses the module names from the [service and endpoint map](service-and-endpoint-map.md).

## How every module is built

The same loop each time, so a module is only "done" when all of it is true:

1. **Module folder** with the standard shape (`controllers/<surface>-*.controller.ts`, `services/`, `queries/`, `domain/`, `dto/`, `index.ts`, tests in `<folder>/__tests__/`), see project-architecture 4.3.
2. **Services** hold the rules and take `companyId` as the first parameter; **controllers** only call them. Every controller carries its surface decorator (`@AdminApi()` etc.).
3. **Errors** are `DomainError`s with codes from the catalogue; add a code if one is missing.
4. **Tests**: unit tests for rules; an e2e test per endpoint group; for every admin endpoint a **cross-tenant test** (company A's token gets 404 for company B's id).
5. **Docs**: endpoint table in api-design stays true; add a short note to the foundation/feature docs if a decision was made.
6. **Exit check** below passes, and `pnpm lint && pnpm format:check && pnpm typecheck && pnpm build && pnpm test && pnpm test:e2e` are green.

Layer order matters: a module may import only modules in lower layers (identity/rbac/companies/catalog/venues first, then shows/pricing/food/memberships, then booking/payments, then the rest).

## The order

| # | Module(s) | What it delivers | Depends on | Exit check |
| --- | --- | --- | --- | --- |
| **1** | **identity + rbac (auth)** ✅ | `POST /auth/login`, `/refresh`, `/logout`, `/register` (customer); `JwtAuthGuard` registered globally with the tenant and permission guards switched on; `GET /auth/me` (current user: profile, company, permission list, all codes for a super admin); password set/forgot/reset by emailed token (Mailpit); Redis cache for permissions (60 s) | foundation | Log in as the **seeded super admin**; staff token reaches `/admin`, customer token does not; permission matrix test; refresh-token reuse revokes the whole family; staff with `X-Company-Id` still sees only their own company |
| **2** | **companies + staff + audit** | Super admin onboards a company (company + owner user + setup email), commission rates, suspend/activate, registration fee; owner invites staff, accepts invitation, changes role/theaters, deactivates; **audit log** writing (actor, company, `actingAs`) | 1 | Onboard → email in Mailpit → owner sets password and logs in; invite → accept → staff can act; every platform and admin write appears in the audit log |
| **3** | **catalog + venues** | Cities and movies (super admin) plus public browse; theaters, screens, seat categories, seat layout (`PUT .../seats`) | 1, 2 | Tenant isolation tests on every venue endpoint; composite FK rejects cross-company data through the API |
| **4** | **pricing + shows** | Tax rate history; the pure price calculator; shows with prices per seat category; the overlap rule surfaced as `SHOW_OVERLAP`; show cancel (state only) | 3 | Overlap rejected by the database and mapped to the error code; back-to-back allowed; calculator property tests (total equals sum of lines, discount never exceeds list) |
| **5a** | **booking: seat map and hold** | Public seat map; create booking (hold seats, one open checkout per customer per show); hold expiry (delayed job + per-minute sweep); the claim in `seat-claim.repository.ts` | 4 | **Race test** through the API: N parallel requests for one seat, exactly one wins; expired hold is re-claimable without the sweeper |
| **5b** | **payments + confirmation + tickets** | Mock gateway, payment webhook inbox (`UNIQUE (provider, event_id)`), confirmation (seats SOLD, ticket with signed QR, invoice), `payment.succeeded` through the **outbox**, first real handlers and BullMQ processors; ticket verify at the gate; booking list for staff (`/admin/bookings`) and for the super admin with commission per booking (`/platform/bookings`) | 5a | Pay → webhook → ticket issued and email in Mailpit; replayed webhook is a no-op; payment after hold expiry follows the documented rules |
| **6** | **food + memberships** | Food menu and slots; membership plans, company opt-in, purchase, discount applied to seats at checkout | 4, 5b | Snapshot immutability test: later price/rate changes never alter an old booking |
| **7** | **refund-requests + cancellations** | Customer refund request, staff decision, gateway refund, show-cancellation refunds | 5b | State machine tests; refunded never exceeds paid |
| **8** | **ledger + settlements + reports** | Recognition job at show end, payable balances, settlements (locked per company), adjustments, company sales report (`/admin/reports/sales`) and platform-wide sales report (`/platform/reports/sales`), super admin dashboard | 5b, 7 | Ledger idempotency; balance reconciles with bookings; no double payout under concurrency |
| **9** | **support** | Help, maintenance and platform-request tickets, routing, worker assignment | 2, 3 | Routing tests per ticket type |
| **10** | **hardening** | k6 load test on one hot show, `EXPLAIN` review of the critical queries, security pass, docs polish | all | Targets in system-design section 1 met |

### Milestone 1 as built

- Code: `src/modules/identity` (register, login, refresh, logout, password setup/forgot/reset/change, token rotation) and `src/modules/rbac` (`GET /v1/auth/me`). The guards and permission cache are in `src/common/auth`.
- Access token: JWT, 15 min, claims `sub`, `kind`, `companyId`. Refresh token: opaque, HMAC-hashed in `refresh_tokens`, `HttpOnly; Secure; SameSite=Lax` cookie on path `/v1/auth`, rotated per use; reuse revokes the family. A refresh re-reads the account, so deactivated staff, suspended companies and disabled users are cut off at the next refresh.
- Password links: `SET_PASSWORD` 72 h and `RESET_PASSWORD` 1 h, single use. `PasswordService.issueToken` is exported for milestone 2 (onboarding and invitations). `forgot` always answers 202 so emails cannot be probed.
- `/v1/auth/*` is throttled at 10 requests a minute (5 for the password routes), per IP.
- Decisions taken for the two open questions: customer registration has **no** email verification yet, and `POST /v1/auth/password/change` exists so the seeded admin can replace the seed password.
- e2e tests use `unplugin-swc` (decorator metadata for Nest DI) and a probe controller to test the permission matrix.

### Milestone 2 progress

- **Slice 1 done: company onboarding.** `POST /v1/platform/companies` (module `companies`), the audit log writer (`AuditService.record(tx, …)` in module `audit`), and the owner's "set your password" email through the outbox (handler in `identity/jobs`, run by the worker). `company_staff.employee_id` is new: unique per company, default `bmt_<user id>` (rule in `rbac/domain/employee-id.ts`). Covered by `test/companies/onboarding.e2e-spec.ts`, which goes from onboarding to the owner logging in.
- **Slice 2 done: company reads and platform admin.** `GET /v1/platform/companies` (keyset paged, status and name filters) and `/{id}`; `PATCH` for commission rates and suspend/activate; `POST /{id}/registration-fee` (marks the company paid and writes the `REGISTRATION_FEE` ledger entry directly, until the ledger module of milestone 8 owns that write); `GET /v1/platform/audit-logs` (module `audit`); `PATCH /v1/admin/company` (policies, `company.manage`; the company itself is in `GET /v1/auth/me`). Covered by `test/companies/platform-companies.e2e-spec.ts` and `admin-company.e2e-spec.ts`.
- **Slice 3 done: staff invitations and management** (module `rbac`). `POST/GET /v1/admin/staff-invitations`, `POST …/{id}/resend`, `POST /v1/auth/invitations/{token}/accept`, `GET /v1/admin/staff` and `/staff/roles`, `PATCH`/`DELETE /staff/{id}` and `POST /staff/{id}/reactivation`. The invitation email goes through the outbox (`rbac/jobs`, run by the worker); the link token is issued by the worker. Role, theater and deactivation changes evict the permission cache. Covered by `test/staff/staff.e2e-spec.ts`, including cross-company 404s.
- **Module 2 is complete.**

### Milestone 3 progress

- **Slice 1 done: catalog.** Module `catalog`: platform CRUD for cities and movies (`/v1/platform/cities`, `/v1/platform/movies`, audited) and the read-only staff view (`/v1/admin/cities`, `/v1/admin/movies`). Covered by `test/catalog/catalog.e2e-spec.ts`. The public browse waits for shows.
- **Slice 2a done: theaters** (module `venues`). `GET/POST /v1/admin/theaters`, `GET/PATCH/DELETE /{id}`; theater scope (`TheaterScopeService` in `rbac`) limits non-owner staff to their assigned theaters. Covered by `test/venues/theaters.e2e-spec.ts`, including cross-company and scope tests.
- **Slice 2b done: screens, seat categories and seat layout.** `/v1/admin/theaters/{id}/screens`, `/v1/admin/screens/{id}` (+ `/seats` GET and `PUT`), `/v1/admin/seat-categories`. Seats keep their ids across layout edits (booked seats are switched off, not deleted). Covered by `test/venues/screens.e2e-spec.ts` and the layout rules' unit tests.
- **Slice 3 done: public browse** (no login). `GET /v1/public/cities`, `/theaters?cityId=`, `/movies?cityId=`, `/movies/{id}`, `/shows?cityId=&movieId=&date=` (one Indian day, grouped by theater), `/shows/{id}` (prices and company policy). The seat map, food and membership offers wait for booking and milestone 6. Covered by `test/public/public-browse.e2e-spec.ts`. Module 3's exit check (tenant isolation on every venue endpoint) is covered by the cross-company tests in `test/venues`.

### Milestone 4 progress

- **Slice 1 done: pricing** (module `pricing`). `GET/POST /v1/platform/tax-rates` (history, add-only, audited); the pure `calculatePrice` in `pricing/domain` (per-line half-up rounding; unit and seeded-random property tests: total equals the sum of lines, discount never exceeds list); `PricingService.ratesAt` / `price`, exported for booking and memberships. Covered by `test/pricing/tax-rates.e2e-spec.ts`. The e2e database must be migrated first: `pnpm prisma:migrate:test`.
- **Slice 2 done: shows** (module `shows`). `GET/POST /v1/admin/shows`, `GET/PATCH /{id}`, `PUT /{id}/prices`, `POST /{id}/cancellation`. `shows` reads venues and catalog only through their exported `VenueLookupService` and `CatalogLookupService`. The overlap rule is the database constraint mapped to `SHOW_OVERLAP`; the e2e suite includes six parallel creates for one slot (exactly one wins), back-to-back shows, and a cancelled show freeing its slot. Covered by `test/shows/shows.e2e-spec.ts` (theater scope, permissions, cross-company 404s) and unit tests for the timing and price rules.
- **Slice 3 done: the shows guards.** Removing a movie, theater or screen is refused (`409 INVALID_STATE_TRANSITION`) while an upcoming show (scheduled, not yet ended) depends on it, and a seat-layout change that brings in a seat category an upcoming show has no price for is refused (`errors.showIds`). `venues` and `catalog` ask through `UPCOMING_SHOWS_LOOKUP` (declared in `common/utils/upcoming-shows`, provided by the global `ShowsModule`, same pattern as `PERMISSIONS_LOOKUP`), so nothing imports upward. Covered in `test/shows/shows.e2e-spec.ts`.
- **Shows follow-ups done.** `GET /v1/admin/shows/settings` (cleaning buffer and maximum interval, so a form can show the end time before saving) and the release-date rule (`startsAt` must not be before the movie's release day, which begins at 00:00 India time; applies on create and when moving a show). Tests in `test/shows/shows.e2e-spec.ts`.
- **Milestone 4 is complete.**
- **Public browse done** (milestone 3, slice 3): cities, theaters, movies, a day's shows, show details; see `api-documentation/10-public-browse.md`.

### Milestone 5a progress (booking: seat map and hold) ✅

- Module `booking`. `GET /v1/public/shows/{id}/seats` (live map, `no-store`; a hold past its deadline already reads as available), `POST /v1/client/bookings` (`Idempotency-Key` required), `GET /v1/client/bookings` and `/{id}`, `POST /v1/client/bookings/{id}/cancellation` (unpaid only, frees the seats at once).
- **The claim** is `SeatClaimRepository`: one `INSERT ... ON CONFLICT DO NOTHING` against the partial unique index `booking_seats_one_active_per_show_seat`, seats in id order (no deadlocks), all in the booking's transaction; if any seat is lost the transaction rolls back and the error lists `seatIds`. One open checkout per customer per show is the partial index `bookings_one_pending_per_customer_show`, mapped to `OPEN_CHECKOUT_EXISTS`.
- **Expiry:** checkout itself clears stale holds on the seats it wants and the customer's own stale checkout, so nothing depends on the sweeper. The sweeper (`BookingExpiryService.sweep`, BullMQ queue `booking-expiry`, repeated every minute) and a delayed job per booking only keep statuses tidy. `expireBookings` only touches bookings that are still `PENDING`, so a paid booking is never expired.
- Booking stores a price snapshot (per seat: unit price, tax rate, tax; booking: subtotal, tax, total, commission rate). Membership discount is 0 until milestone 6; food is empty until milestone 6.
- Not yet: payment (5b). A pending booking has no payment record, so nothing can confirm it yet.
- Covered by `test/booking/booking-hold.e2e-spec.ts` (19 tests: 12 customers on one seat, overlapping seat groups in mixed order, one customer's parallel checkouts, expired holds re-claimable without the sweeper, the sweep leaving live and paid bookings alone) and `booking/domain/__tests__/hold.spec.ts`.

### Milestone 6 progress

- **Slice 1 done: membership plans and opt-in** (module `memberships`). The super admin creates and edits plan templates; the owner opts in with their own price, reprices, and switches an offer on or off for the whole company. Opting in is a commitment: leaving takes an opt-out request that the super admin approves or rejects (`membership_opt_out_requests`, new migration `20261117000000_membership_opt_out`, with a one-pending-per-offer index). Approval sets `terminated_at`; members keep their benefits until expiry; the company may opt in again. Covered by `test/memberships/memberships.e2e-spec.ts`, including simultaneous requests and decisions, member retention, and cross-company isolation. These requests are the first "platform request"; the support milestone can later absorb them.
- Next in milestone 6: food menu and slots, buying a membership (needs payments, so after 5b), and the discount at checkout.

## Why this order

- **Auth first.** Everything else needs a logged-in user, and the guards we built stay switched off until the JWT guard exists. It also closes the open "log in as the super admin" item.
- **People before data.** Companies and staff (2) must exist before venues (3), because venue data belongs to a company.
- **Shows before booking.** A booking needs a show with prices and a seat layout.
- **Booking is split in two (5a and 5b)** because it is the largest and riskiest slice: first prove seats cannot be double-sold, then add money and tickets on top of that.
- **Food and memberships after the core.** They add discount and food lines to a checkout that already works end to end.
- **Money last.** The ledger needs completed bookings and refunds to exist, so it comes after them.

## First demo points

- After **2**: the super admin onboards a company and its owner logs in.
- After **4**: an owner can build a theater, a screen and a scheduled show.
- After **5b**: a customer can find a show, pick seats, pay (mock) and receive a ticket. This is the milestone that proves the product.

## Open decisions to confirm before they are needed

| When | Decision |
| --- | --- |
| 1 | ~~Customer registration: email verification~~ Decided: later (design assumes none) |
| 1 | ~~Changing the seeded admin password~~ Done: `POST /v1/auth/password/change` |
| 5b | Payment provider for later: Stripe or Razorpay (the mock gateway is enough until then) |
