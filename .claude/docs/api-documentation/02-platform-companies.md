# 02 · Platform: Companies (`/v1/platform/companies`)

**Super admin only** (`403 FORBIDDEN` for anyone else). Money in paise.

```ts
interface Company {
  id: string; name: string; slug: string;
  status: 'ACTIVE' | 'SUSPENDED';
  salesCommissionPercent: number;       // e.g. 12.5
  membershipCommissionPercent: number;
  registrationFee: number;              // paise
  registrationFeePaidAt: string | null;
  cancellationPolicy: string; refundPolicy: string;
  createdAt: string;
}
interface CompanyOwner {
  userId: string; email: string; fullName: string; employeeId: string;
  status: 'INVITED' | 'ACTIVE' | string;   // INVITED until the owner sets a password
}
```

## POST `/v1/platform/companies`
Creates a company and its owner; the owner is emailed a "set your password" link.

```json
{
  "name": "PVR Cinemas",                 // 2–120
  "slug": "pvr-cinemas",                 // optional; ≤60, lowercase letters/digits/single dashes; default made from name
  "salesCommissionPercent": 10,          // 0–100, ≤2 decimals
  "membershipCommissionPercent": 12.5,   // 0–100, ≤2 decimals
  "registrationFee": 500000,             // int ≥0, paise
  "cancellationPolicy": "…",             // ≤2000 (may be empty)
  "refundPolicy": "…",                   // ≤2000 (may be empty)
  "owner": {
    "fullName": "Asha Rao",              // 1–120
    "email": "asha@pvr.example",
    "phone": "+91…",                     // optional ≤20
    "employeeId": "PVR-001"              // optional ≤40: starts with letter/digit, then letters digits . _ - /
  }
}
```
→ **201** `{ company: Company, owner: CompanyOwner }`. Errors: `COMPANY_SLUG_TAKEN`, `EMAIL_TAKEN`, `VALIDATION_FAILED`.

## GET `/v1/platform/companies`
Query: `status?=ACTIVE|SUSPENDED`, `q?` (name or slug, ≤100), plus pagination. → **200** page of `Company`.

## GET `/v1/platform/companies/:id`
→ **200** `Company & { owner: CompanyOwner | null }`. `404` if unknown.

## PATCH `/v1/platform/companies/:id`
Commission rates and suspend/activate. Send at least one field (empty body → `422`).

Body: `{ salesCommissionPercent?, membershipCommissionPercent?, status?: 'ACTIVE' | 'SUSPENDED' }` → **200** `Company`.
`SUSPENDED` hides the company from customers and cuts its staff off at their next token refresh.

## POST `/v1/platform/companies/:id/registration-fee`
Records that the fee was paid (cash only for now; once per company).

Body (all optional): `{ method?: 'CASH', reference?: string (≤100) }` → **200** `Company` (`registrationFeePaidAt` set). A second call → `409 INVALID_STATE_TRANSITION`.

## POST `/v1/platform/companies/:id/owner/resend-invitation`
Sends the owner a fresh set-password email; the old link stops working. No body → **202**, empty.
