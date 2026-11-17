# 01 · Auth (`/v1/auth`)

All routes are public unless marked **Auth**. Rate limits: see [README §6](README.md#6-rate-limits). Session cookies: see [README §3](README.md#3-authentication).

## Shared shapes

```ts
type UserKind = 'CLIENT' | 'STAFF' | 'SUPER_ADMIN';

interface Session {          // data of register / login / refresh
  accessToken: string;
  expiresIn: number;         // seconds
  user: { id: string; email: string; fullName: string; kind: UserKind; companyId?: string };
}
```

Password rules: 10–128 characters (no other composition rules). Emails are lower-cased by the server.

---

## POST `/v1/auth/register`
Customer sign-up (creates a `CLIENT`) and logs them in.

Body: `{ email: string (email), password: string (10–128), fullName: string (1–100) }`
→ **201** `Session` + cookies. Errors: `EMAIL_TAKEN` 409, `VALIDATION_FAILED` 422.

## POST `/v1/auth/login`
Works for every kind of user.

Body: `{ email: string, password: string (≤128) }`
→ **200** `Session` + cookies. Errors: `INVALID_CREDENTIALS` 401, `VALIDATION_FAILED` 422.
Deactivated staff and staff of a suspended company get `403 FORBIDDEN` (at login and at refresh).

## POST `/v1/auth/refresh`
No body; uses the `refresh_token` cookie. → **200** `Session` with a rotated cookie pair. On any failure the cookies are cleared and you get `401 UNAUTHENTICATED`/`TOKEN_EXPIRED`: log the user out locally.

## POST `/v1/auth/logout`
No body. Revokes the refresh token and clears both cookies. → **204**. Safe to call when already logged out.

## POST `/v1/auth/password/change` · **Auth**
Body: `{ currentPassword: string, newPassword: string (10–128) }` → **204**.
Errors: `INVALID_CREDENTIALS` 401 if `currentPassword` is wrong, `VALIDATION_FAILED`.

## POST `/v1/auth/password/setup`
First password for a new company owner (from the onboarding email link). The email link carries the token.

Body: `{ token: string (≤200), password: string (10–128) }` → **204**. Then send the user to login. Errors: `LINK_INVALID` 422.

## POST `/v1/auth/password/forgot`
Body: `{ email: string }` → **202** always (same answer whether or not the account exists; show "if the account exists, we sent an email").

## POST `/v1/auth/password/reset`
Body: `{ token: string, password: string (10–128) }` → **204**. Errors: `LINK_INVALID` 422.

## POST `/v1/auth/invitations/:token/accept`
Invited staff open the emailed link and choose name + password. `:token` is the token from the link.

Body: `{ fullName: string (1–120), password: string (10–128), phone?: string (≤20) }` → **204**. Then send the user to login.
Errors: `LINK_INVALID` 422 (unknown/used/expired), `EMAIL_TAKEN` 409, `EMPLOYEE_ID_TAKEN` 409.

## GET `/v1/auth/me` · **Auth**
The current user, for every kind. Call it after login/refresh to build the app shell and menus.

```ts
interface Me {
  id: string; email: string; fullName: string;
  phone: string | null;
  kind: UserKind;
  employeeId: string | null;   // staff only
  isOwner: boolean;            // staff only
  company: {                   // staff only, else null (no money terms here)
    id: string; name: string; slug: string;
    status: 'ACTIVE' | 'SUSPENDED';
    cancellationPolicy: string; refundPolicy: string;
  } | null;
  permissions: string[];       // hide UI from this; super admin has all, clients none
}
```
