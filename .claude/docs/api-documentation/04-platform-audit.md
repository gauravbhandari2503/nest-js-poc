# 04 · Platform: Audit Log

## GET `/v1/platform/audit-logs`
**Super admin only.** Newest first.

Query (all optional, plus pagination): `companyId` (uuid), `actorId` (uuid), `module` (≤60), `action` (≤100), `entityType` (≤60), `entityId` (≤100), `from`, `to` (ISO-8601, inclusive).

→ **200** page of:

```ts
interface AuditLog {
  id: string;
  occurredAt: string;
  actor: { id: string | null; kind: string; email: string | null; fullName: string | null };
  companyId: string | null;
  module: string;        // e.g. "venues"
  action: string;        // e.g. "theater.created"
  entityType: string;
  entityId: string;
  before: unknown;       // snapshot before the change (null for creates)
  after: unknown;        // snapshot after (null for deletes)
  correlationId: string; // matches the API response correlationId of the change
  ip: string | null;
}
```
`before`/`after` shapes depend on the entity: render as JSON.

## Modules and actions you will see
Useful for the `module` and `action` filters. All are written inside the same transaction as the change.

| `module` | `action` |
| --- | --- |
| `companies` | `company.onboarded`, `company.updated`, `company.policy_updated`, `company.registration_fee_recorded`, `company.owner_invitation_resent` |
| `rbac` | `staff.invited`, `staff.invitation_accepted`, `staff.invitation_resent`, `staff.updated`, `staff.deactivated`, `staff.reactivated` (and role changes) |
| `venues` | `theater.created|updated|deleted`, `screen.created|updated|deleted`, `screen.layout_replaced`, `seat_category.created|updated|deleted` |
| `catalog` | `city.created|updated`, `movie.created|updated|deleted`, `movie.image_set`, `movie.image_removed` |
| `shows` | `show.created`, `show.updated`, `show.prices_replaced`, `show.cancelled` |
| `food` | `food_item.created|updated|deleted` |
| `memberships` | `membership_plan.created|updated`, `membership_offer.opted_in|opted_in_again|price_changed|activated|deactivated`, `membership_opt_out.requested|approved|rejected` |
| `pricing` | `tax_rate.added` |
| `refunds` | `refund_request.approved`, `refund_request.rejected` |
| `ledger` | `settlement.recorded`, `ledger.adjusted` |

Customer actions (bookings, payments, memberships bought) are not audit entries: they are the records themselves.
