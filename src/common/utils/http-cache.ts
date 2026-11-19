/**
 * `Cache-Control` values for the public (no login) endpoints, so browsers and a CDN in
 * front of the API can absorb repeated reads. Short on purpose: prices and availability
 * change, and the server stays the source of truth at booking time.
 */
export const PUBLIC_CACHE_LONG = 'public, max-age=60';
export const PUBLIC_CACHE_SHORT = 'public, max-age=30';
