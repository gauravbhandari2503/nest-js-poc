# 09 · Memberships: plans and opt-in

A **plan** is a template the super admin creates (name, duration, discount, benefits, suggested price). A company **opts in** to a plan with its own price. This page covers setting plans up; customers buying them and the checkout discount are in [16-membership-purchase.md](16-membership-purchase.md).

**Opting in is a commitment.** The owner can switch a plan on or off and change its price, but cannot leave on their own: they send an **opt-out request** and the super admin approves or rejects it.

## Super admin: `/v1/platform/membership-plans`

```json
{
  "id": "uuid", "name": "Gold", "durationDays": 365,
  "discountBps": 1000,            // 10% off seats only
  "benefits": "10% off every ticket",
  "suggestedPrice": 99900,        // paise, only a hint
  "isActive": true, "createdAt": "..."
}
```

- **POST** `{ name (≤80, unique ignoring case), durationDays (1–3650), discountBps (1–10000), benefits (≤2000), suggestedPrice (paise ≥ 0) }` → **201** plan. `409 MEMBERSHIP_PLAN_EXISTS` for a duplicate name.
- **GET** `?q=&isActive=true|false`, pagination → page of plans by name. **GET `/:id`** → plan, `404` if unknown.
- **PATCH `/:id`**: any of the fields above plus `isActive`; at least one. Existing members and company offers are not affected. `isActive: false` **retires** the plan: no new opt-ins, companies already on it keep it. Plans are never deleted.

## Super admin: opt-out requests

- **GET `/v1/platform/membership-opt-out-requests`** `?status=PENDING|APPROVED|REJECTED&companyId=`, pagination, newest first → page of:
  `{ id, status, company: {id, name}, plan: {id, name}, offerPrice, activeMembers, reason, decisionNote, createdAt, decidedAt }`. Use `status=PENDING` for the work queue. `activeMembers` is how many unexpired members the company has on that plan; they keep their benefits until expiry either way.
- **POST `/:id/approval`** `{ note? (≤1000) }` → **204**. The company's offer becomes `TERMINATED`: no new sales and the owner cannot switch it back on. The company may opt in again later.
- **POST `/:id/rejection`** `{ note? }` → **204**. The offer stays as it was; the owner may ask again.
- Both: `409 INVALID_STATE_TRANSITION` if already decided; `404` if unknown.

## Owner: `/v1/admin/company/membership-offers` (`membership.manage`)

Super admin must send `X-Company-Id`. Maintenance staff get `403`.

Each item is the plan plus this company's stand on it:

```json
{
  "plan": { ...plan... },
  "offer": { "id": "uuid", "price": 79900, "state": "ACTIVE", "optedInAt": "...", "terminatedAt": null },
  "optOutRequest": { "id": "uuid", "status": "PENDING", "reason": "...", "decisionNote": null, "createdAt": "...", "decidedAt": null }
}
```

`offer` is `null` until the company opts in. `optOutRequest` is the latest request for this plan, or `null`. Offer `state`:

| State | Meaning | Owner can |
| --- | --- | --- |
| `ACTIVE` | On sale | switch off, change price, request opt-out |
| `INACTIVE` | Owner switched it off: no new sales, members keep benefits | switch on, change price, request opt-out |
| `TERMINATED` | Opt-out approved | opt in again |

- **GET** pagination → active plans plus any plan the company already has an offer on (even one the super admin retired). **GET `/:planId`** → one item; `404` for a retired plan the company never opted in to.
- **PUT `/:planId`** `{ price }` (paise, integer 0–10,000,000) → item. Opts in, or changes the price of an existing offer (a no-op if the price is the same). `409 INVALID_STATE_TRANSITION` if the plan is retired and the company is not already on it.
- **PATCH `/:planId`** `{ isActive: boolean }` → item. The on/off switch. `404` if never opted in; `409` if `TERMINATED`.
- **POST `/:planId/opt-out-requests`** `{ reason? (≤1000) }` → **201** item with `optOutRequest.status = "PENDING"`. `404` if never opted in; `409` if one is already pending or the offer is already `TERMINATED`.
- There is **no DELETE**: leaving needs the super admin's approval.

### UI hints
- Show the opt-out request status (`PENDING`, `REJECTED` with `decisionNote`) next to the offer, and disable "Request opt-out" while one is pending.
- Use `me.permissions` to hide this section unless it includes `membership.manage`.
