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
