# 07 · Admin: Shared Catalog, read-only (`/v1/admin`)

For any staff member (no extra permission), e.g. to fill dropdowns when creating theaters or scheduling shows. Super admin must send `X-Company-Id`.

## GET `/v1/admin/cities`
**Active** cities only. Query: `q?` (city or state ≤80), pagination (the `isActive` filter is ignored here). → page of `City` (see [03](03-platform-catalog.md)).

## GET `/v1/admin/movies`
Listed movies only (removed ones are hidden). Query: `q?` (title ≤100), `genre?`, `language?`, pagination. → page of `Movie` (no `deletedAt`). A movie carries `posterUrl`, `bannerUrl`, `trailerUrl` and `trailerEmbedUrl` (each `null` when not set), see [03-platform-catalog.md](03-platform-catalog.md).

## GET `/v1/admin/movies/:id`
→ **200** `Movie`; `404` if unknown or removed.
