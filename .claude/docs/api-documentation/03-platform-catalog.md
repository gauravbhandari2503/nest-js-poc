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
  posterUrl: string | null;        // tall poster for cards and lists; null until uploaded
  bannerUrl: string | null;        // wide picture for the top of the movie page; null until uploaded
  trailerUrl: string | null;       // the trailer's YouTube page; null if none
  trailerEmbedUrl: string | null;  // put in an <iframe src> to play it inside the app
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
  "releaseDate": "2026-11-06",  // YYYY-MM-DD
  "trailerUrl": "https://youtu.be/dQw4w9WgXcQ"   // optional, a YouTube link (see below)
}
```
→ **201** `PlatformMovie`.

### GET `/v1/platform/movies`
Query: `q?` (part of title ≤100), `genre?`, `language?`, `includeDeleted?=true|false` (true also lists removed movies), pagination. → page of `PlatformMovie`.

### GET `/v1/platform/movies/:id` → **200** `PlatformMovie`

### PATCH `/v1/platform/movies/:id`
Any subset of the create fields, at least one. `trailerUrl: null` removes the trailer. → **200** `PlatformMovie`.

### DELETE `/v1/platform/movies/:id`
Removes it from the catalog (kept internally for past shows/bookings). → **204**. `409 INVALID_STATE_TRANSITION` while any company has an upcoming show (scheduled, not yet ended) of this movie: those shows must be cancelled first.

### Trailer (a YouTube link)
`trailerUrl` on create or PATCH takes a YouTube link in any common form (`youtube.com/watch?v=…`, `youtu.be/…`, `/embed/…`, `/shorts/…`). The server stores one canonical form and returns it as `trailerUrl` (`https://www.youtube.com/watch?v=<id>`) together with `trailerEmbedUrl` (`https://www.youtube-nocookie.com/embed/<id>`). **Embed it by putting `trailerEmbedUrl` in an iframe**; do not build the embed address yourself. Anything that is not a plain https YouTube video (Vimeo, other sites, a playlist or channel, an `http` link) is `422 VALIDATION_FAILED` with `errors[0].field = "trailerUrl"`. Your app must allow `youtube-nocookie.com` as a frame source if it sets a Content-Security-Policy.

## Posters and banners (`/v1/platform/movies/:id/images`)
Super admin only. Two pictures per movie: `poster` (tall, for cards and lists) and `banner` (wide, for the top of the movie page). Accepted: **JPEG, PNG or WebP, at most 5 MB**. The file goes **straight from the browser to storage**, in three calls:

**1. Ask where to upload** · `POST /v1/platform/movies/:id/images/uploads`
```json
{ "kind": "poster", "contentType": "image/jpeg", "sizeBytes": 483920 }
```
`kind` is `poster` or `banner`; `sizeBytes` is the file's exact size (1 byte to 5 MB). → **200**
```json
{ "uploadUrl": "https://…signed…", "method": "PUT",
  "headers": { "Content-Type": "image/jpeg", "Content-Length": "483920" },
  "key": "movies/<movieId>/poster-3fa9c1d27b0e.jpg",
  "expiresInSeconds": 600, "maxBytes": 5242880 }
```
Nothing has changed on the movie yet.

**2. Upload the file** (to storage, not to our API; no login header)
```js
await fetch(up.uploadUrl, { method: 'PUT', headers: up.headers, body: file });   // file: a File or Blob
```
Send exactly the returned `headers` and a body of exactly `sizeBytes`; anything else is refused. The link works for 10 minutes and carries its own permission: **do not add an `Authorization` header or cookies** (`credentials: 'omit'`). In development the `uploadUrl` points at the backend itself (`https://<your-backend-host>:3000/v1/public/media/upload?...`) and the picture addresses it returns are `https://<your-backend-host>:3000/media/...`; in production they point at the storage bucket. Your code is the same either way: use whatever address the API returns.

**3. Attach it** · `PUT /v1/platform/movies/:id/images/poster` (or `/banner`)
```json
{ "key": "movies/<movieId>/poster-3fa9c1d27b0e.jpg" }
```
→ **200** `PlatformMovie` with `posterUrl` set. The server checks that the file exists, is a JPEG, PNG or WebP image and is at most 5 MB; if not, it deletes it and answers `422` with `errors[0].field = "key"`. A key that was not issued for this movie and picture is also `422`. A new upload replaces the old picture (the old file is deleted). Repeating the call is harmless.

**Remove** · `DELETE /v1/platform/movies/:id/images/poster` (or `/banner`) → **204**; repeating is fine.

Errors: `404` unknown movie or unknown picture name; `409 INVALID_STATE_TRANSITION` for a movie removed from the catalog; `422` for a bad type, size, kind or key; `503 STORAGE_UNAVAILABLE` when file storage is down (try again later); `403` for anyone but the super admin.
