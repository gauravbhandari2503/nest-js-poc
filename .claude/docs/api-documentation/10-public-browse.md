# 10 · Public browse (`/v1/public`, no login)

For the customer app. No token needed; a token that is sent is ignored. Only things a customer can act on are returned: an active city, a live theater of a company that is still active, and a show that is scheduled, has not started, and whose movie is still in the catalog. Commissions, fees, staff and booking data are never included.

**Caching.** Responses carry `Cache-Control: public, max-age=60` (cities, theaters, movie details) or `max-age=30` (movies, shows), so the browser and a CDN can reuse them. Prices and availability can change, so the server is the final word at booking time. Public routes share the global per-IP rate limit (100 requests a minute by default).

**Paging.** Lists use `limit` and `cursor` and return `{ items, page: { nextCursor, hasMore } }`. `GET /shows` is not paged: it is one day, grouped by theater.

## GET `/v1/public/cities`
Cities with at least one bookable theater, by name. → page of `{ id, name, state }`.

## GET `/v1/public/theaters?cityId=`
`cityId` required (`422` if missing or not a UUID). Theaters in the city, by name. → page of:

```json
{ "id": "uuid", "name": "PVR Phoenix", "address": "...", "pincode": "400001",
  "cityId": "uuid", "company": { "id": "uuid", "name": "PVR Cinemas" } }
```

## GET `/v1/public/movies?cityId=&q=`
`cityId` required. Movies with at least one show still bookable in the city, by title. `q` matches part of the title. → page of:

```json
{ "id": "uuid", "title": "Dune", "description": "...", "durationMinutes": 155,
  "language": "English", "certification": "UA", "genres": ["Sci-fi"], "releaseDate": "2026-12-25",
  "posterUrl": "https://…/movies/<id>/poster-3fa9c1d27b0e.jpg",   // null if none was uploaded: show a placeholder
  "bannerUrl": "https://…/movies/<id>/banner-91bb02c4d5aa.webp",  // wide picture for the movie page; null if none
  "trailerUrl": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",    // null if none
  "trailerEmbedUrl": "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" }   // put in an iframe src
```

**Movie page.** Show `bannerUrl` (or the poster) at the top, and a play button that opens `trailerEmbedUrl` in an `<iframe allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen>`. If `trailerEmbedUrl` is `null`, hide the button. Image addresses are stable per file (a new upload gets a new address), so they can be cached for a long time.

## GET `/v1/public/movies/:id`
Same movie object. `404` once the movie is removed from the catalog.

## GET `/v1/public/shows?cityId=&movieId=&date=`
One day's bookable shows in a city, grouped by theater.

| Query | Rule |
| --- | --- |
| `cityId` | Required UUID |
| `movieId` | Optional UUID: only that movie |
| `date` | Optional `YYYY-MM-DD`, an **India calendar day** (00:00 to 24:00 IST). Defaults to today. A date that doesn't exist (`2026-02-31`) is `422` with `errors[0].field = "date"` |

```json
{
  "date": "2026-12-25",
  "theaters": [
    {
      "theater": { "id": "uuid", "name": "PVR Phoenix", "address": "..." },
      "shows": [
        {
          "id": "uuid",
          "startsAt": "2026-12-25T04:30:00.000Z", "endsAt": "2026-12-25T07:15:00.000Z",
          "screen": { "id": "uuid", "name": "Audi 1" },
          "movie": { "id": "uuid", "title": "Dune", "language": "English", "certification": "UA", "durationMinutes": 155, "posterUrl": "https://…" },
          "prices": [ { "seatCategoryId": "uuid", "seatCategoryName": "Silver", "price": 15000 } ],
          "fromPrice": 15000
        }
      ]
    }
  ]
}
```

Theaters are by name, shows earliest first. A theater with no show that day is left out; no shows at all is `theaters: []`, not an error. Shows that have already started, cancelled shows and hidden theaters are never included. `fromPrice` is the cheapest seat in paise ("from ₹150"). Show times are UTC ISO strings: format them in India time for display. At most 1000 shows come back for a day in a city.

## GET `/v1/public/shows/:id`
One show for the details page.

```json
{
  "id": "uuid", "status": "SCHEDULED", "bookable": true,
  "startsAt": "...", "endsAt": "...",
  "intervalOffsetMinutes": 75, "intervalDurationMinutes": 15,
  "movie": { ...full movie object... },
  "theater": { "id": "uuid", "name": "...", "address": "...", "pincode": "400001",
               "city": { "id": "uuid", "name": "Mumbai", "state": "Maharashtra" } },
  "screen": { "id": "uuid", "name": "Audi 1" },
  "prices": [ { "seatCategoryId": "uuid", "seatCategoryName": "Silver", "price": 15000 } ],
  "fromPrice": 15000,
  "company": { "id": "uuid", "name": "PVR Cinemas" },
  "policy": { "cancellationPolicy": "...", "refundPolicy": "..." }
}
```

- `bookable` is true only while the show is `SCHEDULED` and has not started. Disable the "Book" button otherwise.
- A **cancelled or started** show still returns `200` (`status`, `bookable: false`) so an old link can say what happened. A show of a deleted theater or a suspended company is `404`, as is an unknown id (`422` if the id is not a UUID).
- Show the `policy` to the customer before they book.

## Related customer endpoints
- The seat map: `GET /v1/public/shows/:id/seats` ([11-booking.md](11-booking.md)).
- The food menu at a show: `GET /v1/public/shows/:id/food` ([15-food.md](15-food.md)).
- A company's membership plans: `GET /v1/public/companies/:companyId/membership-offers` ([16-membership-purchase.md](16-membership-purchase.md)); use `company.id` from the show details.
- Movie posters, banners and trailers are fields of every movie object above ([03-platform-catalog.md](03-platform-catalog.md) explains how they are set).
