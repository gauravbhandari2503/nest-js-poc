# 05 · Admin: Company, Staff & Invitations (`/v1/admin`)

For company staff (and super admin with `X-Company-Id`, see [README §3](README.md#3-authentication)). The company comes from the token; never send a company id.

## Company policy

### PATCH `/v1/admin/company` · `company.manage`
Edit the texts customers see before booking. At least one field.

Body: `{ cancellationPolicy?: string (1–2000), refundPolicy?: string (1–2000) }`
→ **200** `{ id, name, slug, status, cancellationPolicy, refundPolicy }`.

## Staff

```ts
interface Staff {
  id: string;            // staff record id: use this in /staff/:id
  userId: string;
  email: string; fullName: string; phone: string | null;
  employeeId: string;
  isOwner: boolean;
  status: 'ACTIVE' | 'DEACTIVATED';
  role: { id: string; name: string };
  theaterIds: string[];  // theaters they can access (owner: all, regardless of this list)
  createdAt: string;
}
interface RoleOption { id: string; name: string; isSystem: boolean }
```

### GET `/v1/admin/staff` · `staff.read`
Query: `status?=ACTIVE|DEACTIVATED`, `q?` (name, email or employee ID, ≤100), pagination. → page of `Staff`.

### GET `/v1/admin/staff/roles` · `staff.read`
Roles the company can assign (for the invite / edit dropdown). → **200** `RoleOption[]` (a plain array, **not** paginated).

### PATCH `/v1/admin/staff/:id` · `staff.manage`
At least one of: `{ roleId?: uuid, theaterIds?: uuid[] (max 100, unique; replaces the whole list, [] clears), employeeId?: string }` → **204**.
Errors: `EMPLOYEE_ID_TAKEN`, `INVALID_STATE_TRANSITION` (owner can't be edited here; staff member is deactivated: reactivate first), `NOT_FOUND`, `VALIDATION_FAILED` (e.g. unknown role/theater).

### DELETE `/v1/admin/staff/:id` · `staff.manage`
Deactivates (history kept). → **204**. Errors: `INVALID_STATE_TRANSITION` (cannot deactivate yourself or the owner).

### POST `/v1/admin/staff/:id/reactivation` · `staff.manage`
No body → **204**. `INVALID_STATE_TRANSITION` if already active.

## Staff invitations

```ts
interface StaffInvitation {
  id: string; email: string;
  employeeId: string | null;
  role: { id: string; name: string };
  theaterIds: string[];
  status: 'PENDING' | 'ACCEPTED' | 'EXPIRED';
  expiresAt: string; acceptedAt: string | null;
  invitedBy: string;
  createdAt: string;
}
```

### GET `/v1/admin/staff-invitations` · `staff.read`
Query: `status?=PENDING|ACCEPTED|EXPIRED`, pagination. → page of `StaffInvitation`.

### POST `/v1/admin/staff-invitations` · `staff.manage`
Invites a person by email; they get a link to choose name and password (frontend route that calls [`POST /v1/auth/invitations/:token/accept`](01-auth.md)).

Body:
```json
{
  "email": "ravi@pvr.example",
  "roleId": "uuid",                 // from GET /staff/roles
  "theaterIds": ["uuid"],           // optional, max 100, unique; omit/[] = none yet
  "employeeId": "PVR-014"           // optional ≤40; default bmt_<user id>
}
```
→ **201** `{ id: string }`. Errors: `EMAIL_TAKEN`, `EMPLOYEE_ID_TAKEN`, `INVALID_STATE_TRANSITION` (email already has a pending invitation: resend instead), `VALIDATION_FAILED`.

### POST `/v1/admin/staff-invitations/:id/resend` · `staff.manage`
New email and link; earlier link stops working. No body → **202**. `INVALID_STATE_TRANSITION` if already accepted.
