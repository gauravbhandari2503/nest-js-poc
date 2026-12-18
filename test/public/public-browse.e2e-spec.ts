import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { runSeed } from '../../prisma/seed/run.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import {
  createAccount,
  createApp,
  createTenant,
  PASSWORD,
} from '../auth/helpers.js';
import {
  createCompany,
  createMovie,
  createShow,
  createTestPrisma,
  minutes,
  uid,
} from '../db/helpers.js';

// Far-future days so no real clock ever interferes. Day boundaries are India time:
// D1 is 2091-03-10 IST = [2091-03-09T18:30Z, 2091-03-10T18:30Z).
const D1 = '2091-03-10';
const D2 = '2091-03-11';
const D1_OPENS = '2091-03-09T18:30:00.000Z';
const D1_NOON = '2091-03-10T10:00:00.000Z';
const D1_AFTERNOON = '2091-03-10T14:00:00.000Z';
const D1_LAST_MINUTE = '2091-03-10T18:29:00.000Z';
const D2_OPENS = '2091-03-10T18:30:00.000Z';

describe('public browse (HTTP, no login)', () => {
  const tok = uid();
  let prisma: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let admin: { id: string; email: string };
  let company: { id: string; name: string };
  let owner: {
    post: (u: string) => request.Test;
    put: (u: string) => request.Test;
  };
  let gold: string;
  let silver: string;

  let cityA: { id: string };
  let cityNone: { id: string };
  let cityOff: { id: string };
  let cityGone: { id: string };
  let citySuspended: { id: string };
  let theaterA: { id: string }; // "A Cinema"
  let theaterB: { id: string }; // "B Cinema"
  let screenA: { id: string };
  let screenA2: { id: string };
  let screenB: { id: string };
  let m1: { id: string; title: string };
  let m2: { id: string; title: string };
  let m3: { id: string }; // only a cancelled show
  let mPast: { id: string }; // only a show that already started
  let mRemoved: { id: string };
  let mOther: { id: string }; // shows only in another city
  const shows: Record<string, { id: string }> = {};

  const tokenFor = async (email: string): Promise<string> =>
    (await http.post('/v1/auth/login').send({ email, password: PASSWORD })).body
      .data.accessToken;
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  const city = (name: string, isActive = true) =>
    prisma.city.create({
      data: { name: `${name} ${tok}`, state: 'Test State', isActive },
    });
  const theater = (
    companyId: string,
    cityId: string,
    name: string,
    deleted = false,
  ) =>
    prisma.theater.create({
      data: {
        companyId,
        cityId,
        name,
        address: `${name} Road`,
        pincode: '400001',
        deletedAt: deleted ? new Date() : null,
      },
    });
  const layout = (screenId: string) =>
    owner
      .put(`/v1/admin/screens/${screenId}/seats`)
      .send({
        rows: [
          {
            label: 'A',
            categoryId: gold,
            seats: [
              { number: 1, col: 1 },
              { number: 2, col: 2 },
            ],
          },
          {
            label: 'B',
            categoryId: silver,
            seats: [
              { number: 1, col: 1 },
              { number: 2, col: 2 },
            ],
          },
        ],
      })
      .expect(200);
  const screen = async (theaterId: string, name: string) => {
    const s = await prisma.screen.create({
      data: { companyId: company.id, theaterId, name },
    });
    await layout(s.id);
    return s;
  };
  const apiShow = async (screenId: string, movieId: string, startsAt: string) =>
    (
      await owner
        .post('/v1/admin/shows')
        .send({
          screenId,
          movieId,
          startsAt,
          intervalOffsetMinutes: 60,
          intervalDurationMinutes: 15,
          prices: [
            { seatCategoryId: gold, price: 25000 },
            { seatCategoryId: silver, price: 15000 },
          ],
        })
        .expect(201)
    ).body.data as { id: string };
  /** A show made straight in the database: states the API refuses to produce. */
  const rawShow = async (
    companyId: string,
    screenId: string,
    movieId: string,
    startsAt: Date,
    categoryId: string,
  ) => {
    const show = await createShow(
      prisma,
      { company: { id: companyId }, screen: { id: screenId } },
      movieId,
      startsAt,
      minutes(startsAt, 150),
    );
    await prisma.showPrice.create({
      data: { showId: show.id, seatCategoryId: categoryId, price: 12000 },
    });
    return show;
  };
  const movie = async (title: string) =>
    prisma.movie.update({
      where: { id: (await createMovie(prisma)).id },
      data: { title: `${title} ${tok}` },
    });

  const pagesOf = async (url: string) => {
    const items: { id: string; name: string; title: string }[] = [];
    let cursor = '';
    do {
      const res = await http.get(`${url}${cursor}`).expect(200);
      items.push(...res.body.data.items);
      cursor = res.body.data.page.nextCursor
        ? `&cursor=${res.body.data.page.nextCursor}`
        : '';
    } while (cursor);
    return items;
  };
  const idsOf = (items: { id: string }[]) => items.map((i) => i.id);

  beforeAll(async () => {
    prisma = createTestPrisma();
    await runSeed(prisma, {
      adminEmail: process.env['SEED_ADMIN_EMAIL']!,
      adminPassword: process.env['SEED_ADMIN_PASSWORD']!,
    });
    ({ app } = await createApp());
    await app.listen(0);
    http = request(app.getHttpServer());

    admin = await createAccount(prisma, 'SUPER_ADMIN');
    company = await createTenant(prisma, admin.id);
    await prisma.company.update({
      where: { id: company.id },
      data: {
        cancellationPolicy: 'Free cancellation up to 2 hours before',
        refundPolicy: 'Full refund to the original payment method',
      },
    });
    const ownerToken = await tokenFor(
      (
        await createAccount(prisma, 'STAFF', {
          companyId: company.id,
          isOwner: true,
        })
      ).email,
    );
    const as = (t: string) => ({
      post: (u: string) => http.post(u).set(bearer(t)),
      put: (u: string) => http.put(u).set(bearer(t)),
    });
    owner = as(ownerToken);
    const category = async (name: string, sortOrder: number) =>
      (
        await owner
          .post('/v1/admin/seat-categories')
          .send({ name: `${name} ${tok}`, sortOrder })
          .expect(201)
      ).body.data.id as string;
    gold = await category('Gold', 20);
    silver = await category('Silver', 10);

    cityA = await city('Alpha City');
    cityNone = await city('Empty City');
    cityOff = await city('Closed City', false);
    cityGone = await city('Gone City');
    citySuspended = await city('Suspended City');

    theaterA = await theater(company.id, cityA.id, `A Cinema ${tok}`);
    theaterB = await theater(company.id, cityA.id, `B Cinema ${tok}`);
    screenA = await screen(theaterA.id, 'Audi 1');
    screenA2 = await screen(theaterA.id, 'Audi 2');
    screenB = await screen(theaterB.id, 'Audi 1');

    // Never listed: inactive city, deleted theater, suspended company.
    await theater(company.id, cityOff.id, `Closed Cinema ${tok}`);
    await theater(company.id, cityGone.id, `Gone Cinema ${tok}`, true);

    m1 = await movie('Alpha');
    m2 = await movie('Beta');
    m3 = await movie('Gamma');
    mPast = await movie('Delta');
    mRemoved = await movie('Epsilon');
    mOther = await movie('Zeta');

    shows['s1'] = await apiShow(screenA.id, m1.id, D1_OPENS);
    shows['s2'] = await apiShow(screenB.id, m1.id, D1_NOON);
    shows['s3'] = await apiShow(screenB.id, m2.id, D1_AFTERNOON);
    shows['s4'] = await apiShow(screenA.id, m1.id, D1_LAST_MINUTE);
    shows['s5'] = await apiShow(screenA2.id, m1.id, D2_OPENS);
    shows['cancelled'] = await apiShow(
      screenB.id,
      m3.id,
      '2091-03-10T20:00:00.000Z',
    );
    await owner
      .post(`/v1/admin/shows/${shows['cancelled']!.id}/cancellation`)
      .expect(200);
    shows['removedMovie'] = await apiShow(
      screenB.id,
      mRemoved.id,
      '2091-03-12T10:00:00.000Z',
    );
    await prisma.movie.update({
      where: { id: mRemoved.id },
      data: { deletedAt: new Date() },
    });
    shows['past'] = await rawShow(
      company.id,
      screenA2.id,
      mPast.id,
      new Date(Date.now() - 3_600_000),
      gold,
    );

    // A suspended company's venue: hidden everywhere.
    const suspended = await createCompany(prisma, admin.id);
    await prisma.company.update({
      where: { id: suspended.id },
      data: { status: 'SUSPENDED' },
    });
    const suspCategory = await prisma.seatCategory.create({
      data: { companyId: suspended.id, name: 'Gold' },
    });
    const suspTheater = await theater(
      suspended.id,
      citySuspended.id,
      `Susp ${tok}`,
    );
    const suspScreen = await prisma.screen.create({
      data: { companyId: suspended.id, theaterId: suspTheater.id, name: 'S' },
    });
    shows['suspended'] = await rawShow(
      suspended.id,
      suspScreen.id,
      mOther.id,
      new Date('2091-03-10T10:00:00.000Z'),
      suspCategory.id,
    );
    // A show in a theater that was deleted afterwards.
    const goneTheater = await prisma.theater.findFirstOrThrow({
      where: { cityId: cityGone.id },
    });
    const goneScreen = await prisma.screen.create({
      data: { companyId: company.id, theaterId: goneTheater.id, name: 'G' },
    });
    shows['deletedTheater'] = await rawShow(
      company.id,
      goneScreen.id,
      mOther.id,
      new Date('2091-03-10T10:00:00.000Z'),
      gold,
    );
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('cities', () => {
    it('lists only cities a customer can book in, with no login', async () => {
      const items = await pagesOf('/v1/public/cities?limit=100');
      const ids = idsOf(items);
      expect(ids).toContain(cityA.id);
      expect(ids).not.toContain(cityNone.id); // no theater
      expect(ids).not.toContain(cityOff.id); // city switched off
      expect(ids).not.toContain(cityGone.id); // only a deleted theater
      expect(ids).not.toContain(citySuspended.id); // only a suspended company
      const entry = items.find((c) => c.id === cityA.id);
      expect(Object.keys(entry!).sort()).toEqual(['id', 'name', 'state']);
    });

    it('is sorted by name, paged by cursor, and cacheable', async () => {
      const res = await http.get('/v1/public/cities?limit=1').expect(200);
      expect(res.headers['cache-control']).toBe('public, max-age=60');
      // The database decides the order (locale rules, not JavaScript's). Walking the first
      // few pages one at a time must follow exactly the order of one big page, with
      // nothing skipped or repeated. (The shared test database holds hundreds of cities,
      // so the full list is not walked page by page.)
      const full = await pagesOf('/v1/public/cities?limit=100');
      const seen: string[] = [];
      let cursor = '';
      for (let i = 0; i < 3; i++) {
        const res = await http
          .get(`/v1/public/cities?limit=1${cursor}`)
          .expect(200);
        seen.push(...idsOf(res.body.data.items));
        cursor = `&cursor=${res.body.data.page.nextCursor}`;
      }
      expect(seen).toEqual(idsOf(full).slice(0, 3));
      expect(new Set(idsOf(full)).size).toBe(full.length);
    });

    it('follows the company: suspending it hides its city, reactivating brings it back', async () => {
      const flip = await createCompany(prisma, admin.id);
      const flipCity = await city('Flip City');
      await theater(flip.id, flipCity.id, `Flip ${tok}`);
      const visible = async () =>
        idsOf(await pagesOf('/v1/public/cities?limit=100')).includes(
          flipCity.id,
        );
      expect(await visible()).toBe(true);
      await prisma.company.update({
        where: { id: flip.id },
        data: { status: 'SUSPENDED' },
      });
      expect(await visible()).toBe(false);
      await prisma.company.update({
        where: { id: flip.id },
        data: { status: 'ACTIVE' },
      });
      expect(await visible()).toBe(true);
    });
  });

  describe('theaters', () => {
    it("lists a city's theaters by name with the company, nothing private", async () => {
      const res = await http
        .get(`/v1/public/theaters?cityId=${cityA.id}`)
        .expect(200);
      expect(res.headers['cache-control']).toBe('public, max-age=60');
      expect(res.body.data.items).toEqual([
        {
          id: theaterA.id,
          name: `A Cinema ${tok}`,
          address: `A Cinema ${tok} Road`,
          pincode: '400001',
          cityId: cityA.id,
          company: { id: company.id, name: company.name },
        },
        expect.objectContaining({ id: theaterB.id }),
      ]);
    });

    it('hides deleted theaters, suspended companies and inactive cities', async () => {
      for (const c of [cityGone, citySuspended, cityOff, cityNone]) {
        const res = await http
          .get(`/v1/public/theaters?cityId=${c.id}`)
          .expect(200);
        expect(res.body.data.items).toEqual([]);
      }
    });

    it('needs a valid cityId and pages by cursor', async () => {
      await http.get('/v1/public/theaters').expect(422);
      await http.get('/v1/public/theaters?cityId=nope').expect(422);
      const first = await http
        .get(`/v1/public/theaters?cityId=${cityA.id}&limit=1`)
        .expect(200);
      expect(first.body.data.page.hasMore).toBe(true);
      const second = await http
        .get(
          `/v1/public/theaters?cityId=${cityA.id}&limit=1&cursor=${first.body.data.page.nextCursor}`,
        )
        .expect(200);
      expect(second.body.data.items[0].id).toBe(theaterB.id);
      expect(second.body.data.page.hasMore).toBe(false);
    });
  });

  describe('movies', () => {
    it('lists only movies with a show still bookable in the city', async () => {
      const items = await pagesOf(
        `/v1/public/movies?cityId=${cityA.id}&limit=100`,
      );
      const ids = idsOf(items);
      expect(ids).toEqual(expect.arrayContaining([m1.id, m2.id]));
      expect(ids).not.toContain(m3.id); // only a cancelled show
      expect(ids).not.toContain(mPast.id); // already started
      expect(ids).not.toContain(mRemoved.id); // removed from the catalog
      expect(ids).not.toContain(mOther.id); // shows are in other cities
      const mine = items.filter((m) => [m1.id, m2.id].includes(m.id));
      expect(mine.map((m) => m.title)).toEqual([m1.title, m2.title]); // by title
      expect(Object.keys(mine[0]!).sort()).toEqual([
        'bannerUrl',
        'certification',
        'description',
        'durationMinutes',
        'genres',
        'id',
        'language',
        'posterUrl',
        'releaseDate',
        'title',
        'trailerEmbedUrl',
        'trailerUrl',
      ]);
    });

    it('is empty for a city with no bookable shows, filters by title and pages', async () => {
      const none = await http
        .get(`/v1/public/movies?cityId=${citySuspended.id}`)
        .expect(200);
      expect(none.body.data.items).toEqual([]);
      const q = await http
        .get(`/v1/public/movies?cityId=${cityA.id}&q=beta ${tok}`)
        .expect(200);
      expect(idsOf(q.body.data.items)).toEqual([m2.id]);

      const first = await http
        .get(`/v1/public/movies?cityId=${cityA.id}&q=${tok}&limit=1`)
        .expect(200);
      expect(first.body.data.items[0].id).toBe(m1.id);
      expect(first.body.data.page.hasMore).toBe(true);
      const second = await http
        .get(
          `/v1/public/movies?cityId=${cityA.id}&q=${tok}&limit=1&cursor=${first.body.data.page.nextCursor}`,
        )
        .expect(200);
      expect(second.body.data.items[0].id).toBe(m2.id);
      await http.get('/v1/public/movies').expect(422);
      expect(
        (await http.get(`/v1/public/movies?cityId=${cityA.id}`)).headers[
          'cache-control'
        ],
      ).toBe('public, max-age=30');
    });

    it("shows a movie's details, and 404s for a removed or unknown one", async () => {
      const res = await http.get(`/v1/public/movies/${m1.id}`).expect(200);
      expect(res.body.data).toMatchObject({ id: m1.id, title: m1.title });
      await http.get(`/v1/public/movies/${mRemoved.id}`).expect(404);
      await http
        .get('/v1/public/movies/0194d0a0-0000-7000-8000-0000000000ff')
        .expect(404);
      await http.get('/v1/public/movies/not-a-uuid').expect(422);
    });
  });

  describe('shows of a day', () => {
    const list = (query: string) =>
      http.get(`/v1/public/shows?cityId=${cityA.id}&${query}`).expect(200);

    it("groups the day's shows by theater, earliest first, with prices", async () => {
      const res = await list(`date=${D1}`);
      expect(res.headers['cache-control']).toBe('public, max-age=30');
      expect(res.body.data.date).toBe(D1);
      const { theaters } = res.body.data;
      expect(
        theaters.map((t: { theater: { id: string } }) => t.theater.id),
      ).toEqual([theaterA.id, theaterB.id]);
      expect(theaters[0].theater).toEqual({
        id: theaterA.id,
        name: `A Cinema ${tok}`,
        address: `A Cinema ${tok} Road`,
      });
      const idsA = theaters[0].shows.map((s: { id: string }) => s.id);
      const idsB = theaters[1].shows.map((s: { id: string }) => s.id);
      expect(idsA).toEqual([shows['s1']!.id, shows['s4']!.id]);
      expect(idsB).toEqual([shows['s2']!.id, shows['s3']!.id]);

      const first = theaters[0].shows[0];
      expect(first).toMatchObject({
        id: shows['s1']!.id,
        screen: { id: screenA.id, name: 'Audi 1' },
        movie: { id: m1.id, title: m1.title, durationMinutes: 120 },
        fromPrice: 15000,
      });
      expect(
        first.prices.map((p: { seatCategoryName: string; price: number }) => [
          p.seatCategoryName,
          p.price,
        ]),
      ).toEqual([
        [`Silver ${tok}`, 15000],
        [`Gold ${tok}`, 25000],
      ]);
    });

    it('uses the Indian calendar day: the first and last minute belong to the day', async () => {
      const d1 = await list(`date=${D1}&movieId=${m1.id}`);
      const d1Ids = d1.body.data.theaters.flatMap(
        (t: { shows: { id: string }[] }) => t.shows.map((s) => s.id),
      );
      expect(d1Ids).toEqual(
        expect.arrayContaining([shows['s1']!.id, shows['s4']!.id]),
      );
      expect(d1Ids).not.toContain(shows['s5']!.id); // 00:00 IST on the next day

      const d2 = await list(`date=${D2}`);
      const d2Ids = d2.body.data.theaters.flatMap(
        (t: { shows: { id: string }[] }) => t.shows.map((s) => s.id),
      );
      expect(d2Ids).toEqual([shows['s5']!.id]);
    });

    it('filters by movie and leaves out cancelled, started, removed-movie and hidden shows', async () => {
      const m2Day = await list(`date=${D1}&movieId=${m2.id}`);
      expect(
        m2Day.body.data.theaters.flatMap((t: { shows: { id: string }[] }) =>
          t.shows.map((s) => s.id),
        ),
      ).toEqual([shows['s3']!.id]);

      const all = JSON.stringify((await list(`date=${D1}`)).body.data);
      for (const key of ['cancelled', 'past', 'suspended', 'deletedTheater']) {
        expect(all).not.toContain(shows[key]!.id);
      }
      const removedDay = await list('date=2091-03-12');
      expect(removedDay.body.data.theaters).toEqual([]);
    });

    it('defaults to today, and is empty rather than an error when nothing is on', async () => {
      const today = await http
        .get(`/v1/public/shows?cityId=${cityA.id}`)
        .expect(200);
      expect(today.body.data.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(today.body.data.theaters).toEqual([]);
      const empty = await list('date=2099-01-01');
      expect(empty.body.data).toEqual({ date: '2099-01-01', theaters: [] });
    });

    it('validates the query', async () => {
      await http.get('/v1/public/shows').expect(422);
      await http
        .get(`/v1/public/shows?cityId=${cityA.id}&date=2091-02-31`)
        .expect(422);
      await http
        .get(`/v1/public/shows?cityId=${cityA.id}&date=tomorrow`)
        .expect(422);
      await http
        .get(`/v1/public/shows?cityId=${cityA.id}&movieId=x`)
        .expect(422);
      const bad = await http
        .get(`/v1/public/shows?cityId=${cityA.id}&date=2091-02-31`)
        .expect(422);
      expect(bad.body.errors[0].field).toBe('date');
    });
  });

  describe('one show', () => {
    it("returns the show with prices and the company's policy", async () => {
      const res = await http
        .get(`/v1/public/shows/${shows['s2']!.id}`)
        .expect(200);
      expect(res.headers['cache-control']).toBe('public, max-age=30');
      expect(res.body.data).toMatchObject({
        id: shows['s2']!.id,
        status: 'SCHEDULED',
        bookable: true,
        startsAt: D1_NOON,
        intervalOffsetMinutes: 60,
        intervalDurationMinutes: 15,
        movie: { id: m1.id, title: m1.title },
        theater: {
          id: theaterB.id,
          name: `B Cinema ${tok}`,
          pincode: '400001',
          city: { id: cityA.id },
        },
        screen: { id: screenB.id, name: 'Audi 1' },
        fromPrice: 15000,
        company: { id: company.id, name: company.name },
        policy: {
          cancellationPolicy: 'Free cancellation up to 2 hours before',
          refundPolicy: 'Full refund to the original payment method',
        },
      });
      expect(res.body.data.prices).toHaveLength(2);
    });

    it('still explains a cancelled or started show, but marks it not bookable', async () => {
      const cancelled = await http
        .get(`/v1/public/shows/${shows['cancelled']!.id}`)
        .expect(200);
      expect(cancelled.body.data).toMatchObject({
        status: 'CANCELLED',
        bookable: false,
      });
      const started = await http
        .get(`/v1/public/shows/${shows['past']!.id}`)
        .expect(200);
      expect(started.body.data).toMatchObject({
        status: 'SCHEDULED',
        bookable: false,
      });
    });

    it('is a 404 for a suspended company, a deleted theater, or an unknown id', async () => {
      await http.get(`/v1/public/shows/${shows['suspended']!.id}`).expect(404);
      await http
        .get(`/v1/public/shows/${shows['deletedTheater']!.id}`)
        .expect(404);
      await http
        .get('/v1/public/shows/0194d0a0-0000-7000-8000-0000000000ff')
        .expect(404);
      await http.get('/v1/public/shows/not-a-uuid').expect(422);
    });
  });

  describe('what never leaks', () => {
    it('shows no commission, fees, staff, bookings or internal company fields', async () => {
      const bodies = JSON.stringify([
        (await http.get('/v1/public/cities?limit=100')).body,
        (await http.get(`/v1/public/theaters?cityId=${cityA.id}`)).body,
        (await http.get(`/v1/public/shows?cityId=${cityA.id}&date=${D1}`)).body,
        (await http.get(`/v1/public/shows/${shows['s1']!.id}`)).body,
      ]);
      for (const secret of [
        'ommission',
        'registrationFee',
        'onboardedBy',
        'slug',
        'status":"SUSPENDED',
        'companyId',
        'deletedAt',
      ]) {
        expect(bodies).not.toContain(secret);
      }
    });

    it('needs no login, and a bad token on a public route is ignored, not an error', async () => {
      await http
        .get(`/v1/public/theaters?cityId=${cityA.id}`)
        .set('Authorization', 'Bearer not-a-real-token')
        .expect(200);
    });
  });
});
