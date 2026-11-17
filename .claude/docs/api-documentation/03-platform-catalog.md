# 03 · Platform: Cities & Movies

**Super admin only.** This is the shared catalog all companies use. Company staff read it through [07-admin-catalog.md](07-admin-catalog.md).

## Cities (`/v1/platform/cities`)

```ts
interface City { id: string; name: string; state: string; isActive: boolean }
```

### POST `/v1/platform/cities`
Body: `{ name: string (1–80), state: string (1–80) }` → **201** `City` (active). Error: `CITY_EXISTS` 409.

### GET `/v1/platform/cities`
Query: `isActive?=true|false` (omit for both), `q?` (part of city or state, ≤80), pagination. → page of `City`.

### GET `/v1/platform/cities/:id` → **200** `City`

### PATCH `/v1/platform/cities/:id`
Rename, change state, or switch on/off. At least one of `{ name?, state?, isActive?: boolean }`. → **200** `City`. Error: `CITY_EXISTS`. Inactive cities no longer appear for staff when creating theaters.

## Movies (`/v1/platform/movies`)

```ts
type Certification = 'U' | 'UA' | 'A' | 'S';
interface Movie {
  id: string; title: string; description: string;
  durationMinutes: number; language: string;
  certification: Certification;
  genres: string[];
  releaseDate: string;       // YYYY-MM-DD
  createdAt: string;
}
interface PlatformMovie extends Movie { deletedAt: string | null }   // set when removed from catalog
```

### POST `/v1/platform/movies`
```json
{
  "title": "…",                 // 1–200
  "description": "…",           // ≤5000 (may be empty)
  "durationMinutes": 148,       // int 1–600
  "language": "Hindi",          // 1–50
  "certification": "UA",        // U | UA | A | S
  "genres": ["Drama"],          // array, max 10 items, each ≤30 chars (may be empty)
  "releaseDate": "2026-11-06"   // YYYY-MM-DD
}
```
→ **201** `PlatformMovie`.

### GET `/v1/platform/movies`
Query: `q?` (part of title ≤100), `genre?`, `language?`, `includeDeleted?=true|false` (true also lists removed movies), pagination. → page of `PlatformMovie`.

### GET `/v1/platform/movies/:id` → **200** `PlatformMovie`

### PATCH `/v1/platform/movies/:id`
Any subset of the create fields, at least one. → **200** `PlatformMovie`.

### DELETE `/v1/platform/movies/:id`
Removes it from the catalog (kept internally for past shows/bookings). → **204**. `409 INVALID_STATE_TRANSITION` while any company has an upcoming show (scheduled, not yet ended) of this movie: those shows must be cancelled first.
