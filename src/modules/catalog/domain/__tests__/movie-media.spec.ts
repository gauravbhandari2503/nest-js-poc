import {
  IMAGE_TYPES,
  isImageKind,
  isImageType,
  isKeyFor,
  movieMedia,
  newImageKey,
  parseYoutubeUrl,
} from '../movie-media.js';

describe('movie media', () => {
  describe('parseYoutubeUrl', () => {
    const id = 'dQw4w9WgXcQ';
    const expected = {
      videoId: id,
      watchUrl: `https://www.youtube.com/watch?v=${id}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
    };

    it('reads every common form of a YouTube link into one canonical form', () => {
      for (const link of [
        `https://www.youtube.com/watch?v=${id}`,
        `https://youtube.com/watch?v=${id}&t=42s&list=abc`,
        `https://m.youtube.com/watch?v=${id}`,
        `https://music.youtube.com/watch?v=${id}`,
        `https://youtu.be/${id}`,
        `https://youtu.be/${id}?si=xyz`,
        `https://www.youtube.com/embed/${id}`,
        `https://www.youtube-nocookie.com/embed/${id}`,
        `https://www.youtube.com/shorts/${id}`,
        `https://www.youtube.com/live/${id}`,
        `  https://youtu.be/${id}  `,
      ]) {
        expect(parseYoutubeUrl(link)).toEqual(expected);
      }
    });

    it('refuses everything that is not a plain https YouTube video', () => {
      for (const link of [
        '',
        'not a url',
        `http://www.youtube.com/watch?v=${id}`, // not https
        `https://vimeo.com/${id}`,
        `https://evil.com/watch?v=${id}`,
        `https://youtube.com.evil.com/watch?v=${id}`,
        `https://evil.com/?u=https://www.youtube.com/watch?v=${id}`,
        `https://user:pass@www.youtube.com/watch?v=${id}`,
        'https://www.youtube.com/watch',
        'https://www.youtube.com/watch?v=short',
        'https://www.youtube.com/watch?v=toolongtoolongtoolong',
        'https://www.youtube.com/playlist?list=PL123',
        'https://www.youtube.com/@channel',
        `javascript:alert(1)//youtube.com/watch?v=${id}`,
        `https://www.youtube.com/watch?v=${id.slice(0, 10)}"`,
      ]) {
        expect(parseYoutubeUrl(link)).toBeNull();
      }
    });
  });

  describe('image keys', () => {
    const movie = '0194a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    const other = '0194a1b2-c3d4-7e5f-8a9b-ffffffffffff';

    it('makes unique keys that belong only to that movie and kind', () => {
      const a = newImageKey(movie, 'poster', 'image/png');
      const b = newImageKey(movie, 'poster', 'image/png');
      expect(a).not.toBe(b);
      expect(a).toMatch(
        new RegExp(`^movies/${movie}/poster-[0-9a-f]{12}\\.png$`),
      );
      expect(isKeyFor(a, movie, 'poster')).toBe(true);
      expect(isKeyFor(a, movie, 'banner')).toBe(false);
      expect(isKeyFor(a, other, 'poster')).toBe(false);
    });

    it('refuses keys that were not made by us', () => {
      for (const key of [
        `movies/${movie}/poster-abc.png`,
        `movies/${movie}/poster-0123456789ab.exe`,
        `movies/${movie}/../${other}/poster-0123456789ab.png`,
        `other/${movie}/poster-0123456789ab.png`,
        `movies/${movie}/poster-0123456789ab.png/extra`,
        '',
      ]) {
        expect(isKeyFor(key, movie, 'poster')).toBe(false);
      }
    });

    it('accepts jpeg, png and webp only', () => {
      expect(Object.keys(IMAGE_TYPES)).toEqual([
        'image/jpeg',
        'image/png',
        'image/webp',
      ]);
      expect(isImageType('image/webp')).toBe(true);
      for (const t of [
        'image/gif',
        'image/svg+xml',
        'text/html',
        '',
        'toString',
      ]) {
        expect(isImageType(t)).toBe(false);
      }
      expect(isImageKind('poster')).toBe(true);
      expect(isImageKind('trailer')).toBe(false);
    });
  });

  describe('movieMedia', () => {
    const url = (key: string) => `https://cdn.test/${key}`;

    it('builds addresses from keys, and a clean trailer', () => {
      expect(
        movieMedia(
          {
            posterKey: 'movies/1/poster-a.jpg',
            bannerKey: 'movies/1/banner-b.webp',
            trailerUrl: 'https://youtu.be/dQw4w9WgXcQ',
          },
          url,
        ),
      ).toEqual({
        posterUrl: 'https://cdn.test/movies/1/poster-a.jpg',
        bannerUrl: 'https://cdn.test/movies/1/banner-b.webp',
        trailerUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        trailerEmbedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
      });
    });

    it('gives null for whatever is missing, so a client can show a placeholder', () => {
      expect(
        movieMedia({ posterKey: null, bannerKey: null, trailerUrl: null }, url),
      ).toEqual({
        posterUrl: null,
        bannerUrl: null,
        trailerUrl: null,
        trailerEmbedUrl: null,
      });
    });

    it('never passes on a stored trailer that is not a YouTube video', () => {
      expect(
        movieMedia(
          {
            posterKey: null,
            bannerKey: null,
            trailerUrl: 'https://evil.com/x',
          },
          url,
        ),
      ).toMatchObject({ trailerUrl: null, trailerEmbedUrl: null });
    });
  });
});
