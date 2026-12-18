import { randomBytes } from 'node:crypto';

/** The two pictures a movie has: a tall poster, and a wide banner for the top of its page. */
export const IMAGE_KINDS = ['poster', 'banner'] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

export const isImageKind = (value: string): value is ImageKind =>
  (IMAGE_KINDS as readonly string[]).includes(value);

/** Content types we accept, and the file extension each gets in storage. */
export const IMAGE_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const;
export type ImageType = keyof typeof IMAGE_TYPES;

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** How long an upload URL works. Long enough for a slow connection, short enough not to matter. */
export const UPLOAD_URL_SECONDS = 600;

export const isImageType = (value: string): value is ImageType =>
  Object.hasOwn(IMAGE_TYPES, value);

/** Where a new file for the movie goes: unique each time, so a changed picture is never served stale from a cache. */
export function newImageKey(
  movieId: string,
  kind: ImageKind,
  contentType: ImageType,
): string {
  return `movies/${movieId}/${kind}-${randomBytes(6).toString('hex')}.${IMAGE_TYPES[contentType]}`;
}

/** True only for a key `newImageKey` could have made for this very movie and kind. */
export function isKeyFor(
  key: string,
  movieId: string,
  kind: ImageKind,
): boolean {
  const extensions = Object.values(IMAGE_TYPES).join('|');
  return new RegExp(
    `^movies/${movieId}/${kind}-[0-9a-f]{12}\\.(${extensions})$`,
  ).test(key);
}

export interface Trailer {
  videoId: string;
  /** The address we store and show: `https://www.youtube.com/watch?v=<id>`. */
  watchUrl: string;
  /** What the page embeds in an iframe (the privacy-friendly YouTube domain). */
  embedUrl: string;
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

/**
 * Reads a YouTube link in any common form (`watch?v=`, `youtu.be/`, `/embed/`, `/shorts/`,
 * `/live/`) and returns the one canonical form, or null if it is not a plain YouTube video.
 * Only `https` links to YouTube's own hosts pass, so nothing else can reach the embed.
 */
export function parseYoutubeUrl(input: string): Trailer | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;

  let id: string | null | undefined;
  if (url.hostname === 'youtu.be') {
    id = url.pathname.slice(1).split('/')[0];
  } else if (YOUTUBE_HOSTS.has(url.hostname)) {
    const [, first, second] = url.pathname.split('/');
    if (first === 'watch') id = url.searchParams.get('v');
    else if (first === 'embed' || first === 'shorts' || first === 'live') {
      id = second;
    }
  }
  if (!id || !VIDEO_ID.test(id)) return null;
  return {
    videoId: id,
    watchUrl: `https://www.youtube.com/watch?v=${id}`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
  };
}

export interface MovieMedia {
  posterUrl: string | null;
  bannerUrl: string | null;
  trailerUrl: string | null;
  trailerEmbedUrl: string | null;
}

/** The picture and trailer fields every movie response carries. Missing ones are null, so a client can show a placeholder. */
export function movieMedia(
  movie: {
    posterKey: string | null;
    bannerKey: string | null;
    trailerUrl: string | null;
  },
  publicUrl: (key: string) => string,
): MovieMedia {
  const trailer = movie.trailerUrl ? parseYoutubeUrl(movie.trailerUrl) : null;
  return {
    posterUrl: movie.posterKey ? publicUrl(movie.posterKey) : null,
    bannerUrl: movie.bannerKey ? publicUrl(movie.bannerKey) : null,
    trailerUrl: trailer?.watchUrl ?? null,
    trailerEmbedUrl: trailer?.embedUrl ?? null,
  };
}
