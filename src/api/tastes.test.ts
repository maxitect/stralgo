import { asc, eq, inArray } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import {
  collections,
  companies,
  companyTastes,
  conceptTastes,
  currentModel,
  embeddingModels,
  imdbRatings,
  jobRequests,
  titleEmbeddings,
  genres,
  keywords,
  keywordTastes,
  networks,
  networkTastes,
  people,
  personRoleTallies,
  personTastes,
  tasteOffers,
  titleCompanies,
  titleCountries,
  titleGenres,
  titleImdbGenres,
  titleKeywords,
  titleNetworks,
  titleOpinions,
  titlePeople,
  titles,
} from '../db/schema/index.js';
import { readNeverTitles } from '../db/tastes.js';
import { useTestDb } from '../db/test-db.js';
import { params } from '../engine/params.js';
import { askedChannels, askedStudios } from '../engine/studios.js';
import { ensureViewers } from '../db/viewers.js';

const db = useTestDb();

const token = 'f'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const [first, second, third] = ['tt9900001', 'tt9900002', 'tt9900003'] as const;
const [ACTOR, DIRECTOR, COMIC] = [7001, 7002, 7003];
const [STUDIO, CHANNEL] = [8001, 8002];
const person = `p${ACTOR}`;

async function app(configured = [alex, sam]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB', timezone: 'Europe/London' });
  await ensureViewers(db, config);
  const hono = signedInApp({ token, config });
  const base = `/api/tastes`;
  return {
    get: (path: string) => hono.request(`${base}/${path}`),
    page: (path: string) => hono.request(path),
    post: (slug: string, body: unknown) =>
      hono.request(`${base}/${slug}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    raw: (path: string) => hono.request(path),
  };
}

type Card = { id: string; name: string; meta: string; titles: string[]; posters: string[]; photo?: string; answer?: string };
const questions = async (response: Response) => (await response.json()) as { answered: number; questions: Card[] };
const cards = async (response: Response) => (await response.json()) as Card[];
const stored = async () =>
  [
    ...(await db.select().from(personTastes).orderBy(asc(personTastes.viewerId))).map(
      (row) => `p${row.personId} ${row.viewerId} ${row.answer} ${row.answeredAt.getTime()}`,
    ),
    ...(await db.select().from(conceptTastes).orderBy(asc(conceptTastes.viewerId))).map(
      (row) => `c:${row.concept} ${row.viewerId} ${row.answer} ${row.answeredAt.getTime()}`,
    ),
    ...(await db.select().from(companyTastes).orderBy(asc(companyTastes.viewerId))).map(
      (row) => `c:studio-${row.companyId} ${row.viewerId} ${row.answer} ${row.answeredAt.getTime()}`,
    ),
    ...(await db.select().from(networkTastes).orderBy(asc(networkTastes.viewerId))).map(
      (row) => `c:channel-${row.networkId} ${row.viewerId} ${row.answer} ${row.answeredAt.getTime()}`,
    ),
  ];
const answer = (subject: string, value: string | null, at = Date.now()) => ({ subject, answer: value, at });

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers(db, { viewers: [alex, sam] });
  await db.insert(titles).values([
    { imdbId: first, name: 'First <Film>', type: 'movie' },
    { imdbId: second, name: 'Second Series', type: 'series' },
    { imdbId: third, name: 'Third Film', type: 'movie' },
  ]);
  await db.insert(genres).values([
    { id: 27, name: 'Horror' },
    { id: 35, name: 'Comedy' },
  ]);
  await db.insert(keywords).values({ id: 1, name: 'supernatural horror' });
  await db.insert(titleGenres).values([
    { titleId: first, genreId: 27 },
    { titleId: third, genreId: 35 },
  ]);
  await db.insert(titleKeywords).values({ titleId: second, keywordId: 1 });
  await db.insert(people).values([
    { id: ACTOR, name: 'Robin <Invented>' },
    { id: DIRECTOR, name: 'Kim Invented' },
    { id: COMIC, name: 'Jo Invented' },
  ]);
  await db.insert(titlePeople).values([
    { titleId: first, personId: ACTOR, role: 'cast', billingOrder: 0 },
    { titleId: second, personId: ACTOR, role: 'cast', billingOrder: 0 },
    { titleId: third, personId: ACTOR, role: 'cast', billingOrder: 500 },
    { titleId: third, personId: DIRECTOR, role: 'director' },
    { titleId: third, personId: COMIC, role: 'cast', billingOrder: 0 },
  ]);
});

describe('tastes page', () => {
  it('gives each viewer a page that names neither a viewer nor the token', async () => {
    const { page } = await app();
    for (const { slug } of [alex, sam]) {
      const response = await page(`/tastes/${slug}`);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('referrer-policy')).toBe('same-origin');
      const html = await response.text();
      expect(html).not.toMatch(/\b(Alex|Sam|Robin)\b/);
      expect(html).not.toContain(token);
    }
  });

  it('is not found for an unknown or inactive viewer', async () => {
    const { get, post, page } = await app([alex]);
    expect((await page('/tastes/alex')).status).toBe(200);
    expect((await page('/tastes/sam')).status).toBe(404);
    for (const path of ['sam/answers', 'nobody/answers', 'sam/search?q=a', 'sam/questions?list=people']) {
      expect((await get(path)).status).toBe(404);
    }
    expect((await post('nobody', answer(person, 'love'))).status).toBe(404);
    expect((await get('alex/questions?list=nothing')).status).toBe(400);
  });

  it('asks about people by their titles, guest spots aside, and about concepts that hold any', async () => {
    const { get } = await app();
    const found = await questions(await get('alex/questions?list=people'));
    expect(found.questions.map(({ id, meta }) => `${id} ${meta}`)).toEqual([
      `${person} 2 titles`,
      `p${DIRECTOR} 1 title`,
      `p${COMIC} 1 title`,
    ]);
    const concepts = await questions(await get('alex/questions?list=concepts'));
    expect(concepts.questions.map(({ id, meta }) => `${id}: ${meta}`)).toEqual([
      'c:horror: 1 film · 1 series',
      'c:comedy: 1 film · 0 series',
    ]);
    const held = await questions(await get(`alex/questions?list=people&held=${person},x,p99999999999`));
    expect(held.questions.map(({ id }) => id)).not.toContain(person);
  });

  it('gives a face its photo and six posters, and a director or one without a photo posters alone', async () => {
    const asked = new Date();
    await db.update(people).set({ profilePath: '/robin.jpg', profileFetchedAt: asked }).where(eq(people.id, ACTOR));
    await db.update(people).set({ profilePath: '/kim.jpg', profileFetchedAt: asked }).where(eq(people.id, DIRECTOR));
    const more = Array.from({ length: 6 }, (_, i) => `tt991000${i}`);
    await db.insert(titles).values(more.map((imdbId, i) => ({ imdbId, type: 'movie' as const, name: `More ${i}` })));
    await db.insert(titlePeople).values(more.map((titleId) => ({ titleId, personId: ACTOR, role: 'cast' as const, billingOrder: 0 })));
    const { get } = await app();
    const found = await questions(await get('alex/questions?list=people'));
    const of = (id: number) => found.questions.find((card) => card.id === `p${id}`)!;
    expect(of(ACTOR).photo).toBe('https://image.tmdb.org/t/p/h632/robin.jpg');
    expect(of(ACTOR).posters).toHaveLength(6);
    expect(of(DIRECTOR).photo).toBeUndefined();
    expect(of(DIRECTOR).posters).toHaveLength(1);
    expect(of(COMIC).photo).toBeUndefined();
    expect(of(COMIC).posters).toHaveLength(1);
    const searched = await cards(await get('alex/search?list=people&q=robin'));
    expect(searched[0]!.photo).toBe('https://image.tmdb.org/t/p/h632/robin.jpg');
  });

  it('gives a person’s card their id on IMDb and their roles, and neither where TMDB was not asked', async () => {
    await db.update(people).set({ imdbId: 'nm0000001', factsFetchedAt: new Date() }).where(eq(people.id, ACTOR));
    await db.update(people).set({ factsFetchedAt: new Date() }).where(eq(people.id, DIRECTOR));
    await db.insert(personRoleTallies).values({ personId: ACTOR, role: 'actor', titles: 9, weight: 1000 });
    const { get } = await app();
    const found = await questions(await get('alex/questions?list=people'));
    const of = (id: number) => found.questions.find((card) => card.id === `p${id}`)!;
    expect(of(ACTOR)).toMatchObject({ imdbId: 'nm0000001', roles: 'Actor' });
    for (const id of [DIRECTOR, COMIC]) {
      expect(of(id)).not.toHaveProperty('imdbId');
      expect(of(id)).not.toHaveProperty('roles');
    }
  });

  it('asks first about the concepts of most rated titles', async () => {
    await db.insert(titleOpinions).values({ titleId: third, viewerId: 1, opinion: 'disliked' });
    const { get } = await app();
    const [concept] = (await questions(await get('alex/questions?list=concepts'))).questions;
    expect(concept).toMatchObject({ id: 'c:comedy', meta: '1 film · 0 series · you rated 1' });
  });

  it('asks about British comedies once there are enough, and finds them and keeps their answer before', async () => {
    const { get, post } = await app();
    const more = Array.from({ length: params.taste_placed_min_titles }, (_, i) => `tt99003${String(i).padStart(2, '0')}`);
    await db.insert(titles).values(more.map((imdbId, i) => ({ imdbId, name: `Invented ${i}`, type: 'series' as const })));
    await db.insert(titleGenres).values(more.map((titleId) => ({ titleId, genreId: 35 })));
    await db.insert(titleImdbGenres).values(more.map((titleId) => ({ titleId, genre: 'Comedy' })));
    await db.insert(titleCountries).values(more.slice(1).map((titleId) => ({ titleId, countryCode: 'GB' })));
    const asked = async () => (await questions(await get('alex/questions?list=concepts'))).questions.map(({ id }) => id);
    const found = async () => cards(await get('alex/search?list=concepts&q=british%20com'));
    const british = 'c:british-comedy';

    expect(await asked()).toEqual(['c:comedy', 'c:horror']);
    expect(await found()).toMatchObject([{ id: british, name: 'British comedies', meta: `0 films · ${more.length - 1} series`, correctable: true }]);
    await db.insert(titleCountries).values({ titleId: more[0]!, countryCode: 'GB' });
    expect(await asked()).toEqual(['c:comedy', british, 'c:horror']);

    // One who answered on comedies is asked about the British ones, and not about comedies again
    await post('alex', answer('c:comedy', 'less', 1000));
    expect(await asked()).toEqual([british, 'c:horror']);
    await post('alex', answer(british, 'love', 1000));
    expect(await asked()).toEqual(['c:horror']);
    expect(await found()).toMatchObject([{ id: british, answer: 'love' }]);
    expect((await cards(await get('alex/answers'))).map(({ id }) => id).sort()).toEqual([british, 'c:comedy']);
    await post('alex', answer(british, null, 2000));
    expect(await asked()).toEqual([british, 'c:horror']);
  });

  it('asks about Bollywood once there are enough, and finds it before', async () => {
    const { get } = await app();
    const more = Array.from({ length: params.taste_placed_min_titles }, (_, i) => `tt99004${String(i).padStart(2, '0')}`);
    await db.insert(titles).values(more.map((imdbId, i) => ({ imdbId, name: `Invented ${i}`, type: 'movie' as const, originalLanguage: 'hi' })));
    await db.insert(titleCountries).values(more.slice(1).map((titleId) => ({ titleId, countryCode: 'IN' })));
    const asked = async () => (await questions(await get('alex/questions?list=concepts'))).questions.map(({ id }) => id);
    expect(await asked()).not.toContain('c:bollywood');
    for (const typed of ['bollywood', 'bolywood']) {
      expect(await cards(await get(`alex/search?list=concepts&q=${typed}`))).toMatchObject([{ id: 'c:bollywood', name: 'Bollywood', correctable: true }]);
    }
    expect((await cards(await get('alex/search?list=concepts&q=spanish%20films'))).map(({ id }) => id)).toEqual(['c:spanish']);
    await db.insert(titleCountries).values({ titleId: more[0]!, countryCode: 'IN' });
    expect(await asked()).toEqual(expect.arrayContaining(['c:bollywood', 'c:indian-languages']));
  });

  it('stores each answer once, changes it, takes it back and asks it no more', async () => {
    const { post, get } = await app();
    for (const subject of [person, 'c:horror']) {
      expect(await (await post('alex', answer(subject, 'love', 1000))).json()).toEqual({ answered: 1 });
      await post('alex', answer(subject, 'never', 2000));
      expect(await stored()).toEqual([`${subject} 1 never 2000`]);
      const list = subject === person ? 'people' : 'concepts';
      expect((await questions(await get(`alex/questions?list=${list}`))).questions.map(({ id }) => id)).not.toContain(subject);
      expect(await (await post('alex', answer(subject, null, 3000))).json()).toEqual({ answered: 0 });
      expect(await stored()).toEqual([]);
    }
  });

  it('keeps the newer answer when an older one arrives late, and an undone one does not come back', async () => {
    const { post } = await app();
    for (const subject of [person, 'c:horror']) {
      await post('sam', answer(subject, 'less', 2000));
      await post('sam', answer(subject, 'love', 1000));
      await post('sam', answer(subject, null, 1500));
      await post('alex', answer(subject, 'love', 1000));
      await post('alex', answer(subject, null, 2000));
      await post('alex', answer(subject, 'love', 1000));
    }
    expect(await stored()).toEqual([`${person} 2 less 2000`, 'c:horror 2 less 2000']);
  });

  it('rejects an invalid answer, viewer or subject, and writes nothing', async () => {
    const { post } = await app();
    const invalid: unknown[] = [
      answer(person, 'liked'),
      answer('p999999', 'love'),
      answer('p99999999999', 'love'),
      answer('c:nothing', 'love'),
      answer('horror', 'love'),
      { subject: person, answer: 'love' },
      'not json',
    ];
    for (const body of invalid) expect((await post('alex', body)).status).toBe(400);
    expect(await stored()).toEqual([]);
  });

  it('lists the answers of the viewer alone, the latest first', async () => {
    const { get, post } = await app();
    await post('alex', answer('c:horror', 'never', 1000));
    await post('alex', answer(person, 'skip', 2000));
    await post('sam', answer(`p${COMIC}`, 'love', 3000));
    const list = await cards(await get('alex/answers'));
    expect(list.map((card) => `${card.id} ${card.answer}`)).toEqual([`${person} skip`, 'c:horror never']);
  });

  it('finds a person who was not asked about, with the viewer’s own answer', async () => {
    const { get, post } = await app();
    await post('alex', answer(`p${DIRECTOR}`, 'love', 1000));
    await post('sam', answer(person, 'never', 1000));
    const found = await cards(await get('alex/search?q=invented'));
    expect(found.map((card) => `${card.id} ${card.answer}`)).toEqual([
      `${person} undefined`,
      `p${COMIC} undefined`,
      `p${DIRECTOR} love`,
    ]);
    expect(await cards(await get('alex/search?q=%20'))).toEqual([]);
    for (const query of ['%00', 'a'.repeat(101)]) expect((await get(`alex/search?q=${query}`)).status).toBe(400);
  });
});

describe('the answers from before the present levels', () => {
  const again = (subject: string, value: string | null, at: number, earlier?: string) => ({ ...answer(subject, value, at), everyLevel: true, earlier });
  const waiting = async (get: (path: string) => Promise<Response> | Response) => {
    const reply = (await (await get('alex/questions?list=again')).json()) as { questions: { id: string; earlier: string }[]; left: number };
    return [...reply.questions.map(({ id, earlier }) => `${id} ${earlier}`), `${reply.left} more`];
  };
  const brings = () => db.$count(jobRequests, eq(jobRequests.jobName, 'bring'));
  const studio = `c:studio-${STUDIO}`;
  const channel = `c:channel-${CHANNEL}`;

  beforeEach(async () => {
    await db.insert(companies).values({ id: STUDIO, name: 'Invented Studio' });
    await db.insert(networks).values({ id: CHANNEL, name: 'Invented Channel' });
    const given = { viewerId: 1, answeredAt: new Date(1000) };
    await db.insert(personTastes).values([
      { ...given, personId: ACTOR, answer: 'love' },
      { ...given, personId: COMIC, answer: 'less' },
      { ...given, personId: DIRECTOR, viewerId: 2, answer: 'love' },
    ]);
    await db.insert(conceptTastes).values({ ...given, concept: 'horror', answer: 'fine' });
    await db.insert(companyTastes).values({ ...given, companyId: STUDIO, answer: 'fine' });
    await db.insert(networkTastes).values({ ...given, networkId: CHANNEL, answer: 'love' });
  });

  it('are asked again where they were loved or fine, the loved first, and none given since', async () => {
    const { get, post } = await app();
    await post('alex', again('c:comedy', 'love', 5000));
    expect((await waiting(get)).toSorted()).toEqual(['0 more', `${channel} love`, 'c:horror fine', `${studio} fine`, `${person} love`].toSorted());
    expect((await waiting(get)).slice(0, 2).every((one) => one.endsWith('love'))).toBe(true);
  });

  it('do not come back once kept or refined, keep their date, and are put back by an undo', async () => {
    const { get, post } = await app();
    const mine = async () => (await stored()).filter((row) => row.split(' ')[1] === '1').toSorted();
    const before = await mine();
    for (const [subject, earlier] of [[person, 'love'], ['c:horror', 'fine'], [studio, 'fine'], [channel, 'love']] as const) {
      await post('alex', again(subject, earlier, 8000));
      expect(await mine()).toEqual(before);
      expect((await waiting(get)).join()).not.toContain(subject);
      await post('alex', again(subject, null, 8500, earlier));
      expect((await waiting(get)).join()).toContain(`${subject} ${earlier}`);
      await post('alex', again(subject, 'favourite', 9000));
      expect(await mine()).toContain(`${subject} 1 favourite 1000`);
      expect((await waiting(get)).join()).not.toContain(subject);
      await post('alex', again(subject, null, 9500, earlier));
      expect(await mine()).toEqual(before);
    }
    // They were loved already, so their titles are here
    expect(await brings()).toBe(0);
    await post('alex', again(`p${COMIC}`, 'favourite', 9900));
    expect(await brings()).toBe(1);
  });

  it('stay as last answered when the look is undone after a new answer, which has a date of its own', async () => {
    const { post } = await app();
    for (const subject of [person, channel]) {
      await post('alex', again(subject, 'favourite', 9000));
      await post('alex', again(subject, 'less', 9500));
      await post('alex', again(subject, null, 9900, 'love'));
      expect(await stored()).toContain(`${subject} 1 less 9500`);
    }
  });

  it('ask for no rebuild when kept', async () => {
    const { post } = await app();
    await post('alex', again(person, 'love', 8000));
    expect(await db.$count(jobRequests, eq(jobRequests.jobName, 'rebuild'))).toBe(0);
    await post('alex', again('c:horror', 'love', 8000));
    expect(await db.$count(jobRequests, eq(jobRequests.jobName, 'rebuild'))).toBe(1);
  });
});

describe('the examples on a card', () => {
  const films = ['tt9900101', 'tt9900102', 'tt9900103', 'tt9900104', 'tt9900105'];
  const vector = (x: number, y: number) => Array.from({ length: currentModel.dimension }, (_, i) => [x, y][i] ?? 0);
  const shown = (card: Card | undefined) => card!.posters.map((url) => films.find((id) => url.includes(id)) ?? url);

  beforeEach(async () => {
    const names = ['Odd One', 'Typical', 'Also Typical', 'Typical', 'Nearly Typical'];
    await db.insert(titles).values(films.map((imdbId, i) => ({ imdbId, name: names[i]!, type: 'movie' as const })));
    // Most voted first
    await db.insert(imdbRatings).values(films.map((imdbId, i) => ({ imdbId, averageRating: 7, voteCount: 9000 - i })));
    await db.insert(genres).values({ id: 53, name: 'Thriller' });
    await db.insert(titleGenres).values(films.map((titleId) => ({ titleId, genreId: 53 })));
    await db.insert(embeddingModels).values(currentModel);
    const vectors = [vector(0, 1), vector(1, 0), vector(1, 0.1), vector(1, 0.05), vector(1, 0.5)];
    await db.insert(titleEmbeddings).values(
      films.map((titleId, i) => ({ titleId, modelId: currentModel.id, embedding: vectors[i]!, documentHash: 'hash' })),
    );
  });

  it('are the most typical for a concept, one of each name', async () => {
    const { get } = await app();
    const { questions: cards } = await questions(await get('alex/questions?list=concepts'));
    expect(shown(cards.find(({ id }) => id === 'c:thriller'))).toEqual(['tt9900105', 'tt9900103', 'tt9900104', 'tt9900101']);
  });

  it('are the best known for a studio, those of its own before co-productions', async () => {
    const [studio, partner] = [8101, 8102];
    await db.insert(companies).values([
      { id: studio, name: 'Invented Studio' },
      { id: partner, name: 'Partner' },
    ]);
    await db.insert(titleCompanies).values([
      ...films.map((titleId) => ({ titleId, companyId: studio })),
      { titleId: films[0]!, companyId: partner },
    ]);
    const { get, post } = await app();
    await post('alex', answer(`c:studio-${studio}`, 'love'));
    const [card] = await cards(await get('alex/answers'));
    expect(shown(card)).toEqual(['tt9900102', 'tt9900103', 'tt9900105', 'tt9900101']);
  });
});

describe('universes, studios and channels', () => {
  // Two of the lists that are asked about, and a studio that is not
  const [STUDIO, CHANNEL, SMALL] = [askedStudios[0]!, askedChannels[0]!, 8003];
  const subjects = ['c:star-wars', `c:studio-${STUDIO}`, `c:channel-${CHANNEL}`];
  const extra = Array.from({ length: params.taste_studio_min_titles }, (_, i) => `tt99001${String(i).padStart(2, '0')}`);
  const series = Array.from({ length: params.taste_channel_min_titles }, (_, i) => `tt99002${String(i).padStart(2, '0')}`);

  /** A universe, a studio and a channel with enough titles, and a studio with one. */
  async function fill() {
    await db.insert(titles).values([
      ...extra.map((imdbId) => ({ imdbId, name: 'Invented Film', type: 'movie' as const })),
      ...series.map((imdbId) => ({ imdbId, name: 'Invented Series', type: 'series' as const })),
    ]);
    await db.insert(collections).values({ id: 10, name: 'Invented Collection' });
    await db.update(titles).set({ collectionId: 10 }).where(inArray(titles.imdbId, extra.slice(0, params.taste_universe_min_titles)));
    await db.insert(companies).values([
      { id: STUDIO, name: 'Invented Studio' },
      { id: SMALL, name: 'Small Studio' },
    ]);
    await db.insert(titleCompanies).values([
      ...extra.map((titleId) => ({ titleId, companyId: STUDIO })),
      { titleId: first, companyId: SMALL },
    ]);
    await db.insert(networks).values({ id: CHANNEL, name: 'Invented Channel' });
    await db.insert(titleNetworks).values(series.map((titleId) => ({ titleId, networkId: CHANNEL })));
  }

  it('asks about those with enough titles known, a kind at a time, and none where nothing is filled in', async () => {
    const { get } = await app();
    const asked = async () => (await questions(await get('alex/questions?list=studios'))).questions;
    expect(await asked()).toEqual([]);
    await fill();
    expect((await asked()).map(({ id, name, meta }) => `${id} ${name}: ${meta}`)).toEqual([
      'c:star-wars Star Wars: Universe · 3 films',
      `c:studio-${STUDIO} Invented Studio: Studio · ${params.taste_studio_min_titles} films`,
      `c:channel-${CHANNEL} Invented Channel: Channel · ${params.taste_channel_min_titles} series`,
    ]);
    const concepts = await questions(await get('alex/questions?list=concepts'));
    expect(concepts.questions.map(({ id }) => id)).not.toContain('c:star-wars');
  });

  it('stores each answer once, changes it, takes it back, keeps the newer one and asks it no more', async () => {
    await fill();
    const { post, get } = await app();
    for (const subject of subjects) {
      expect(await (await post('alex', answer(subject, 'love', 1000))).json()).toEqual({ answered: 1 });
      await post('alex', answer(subject, 'never', 3000));
      await post('alex', answer(subject, 'love', 2000));
      await post('alex', answer(subject, null, 2000));
      expect(await stored()).toEqual([`${subject} 1 never 3000`]);
      const list = (await questions(await get('alex/questions?list=studios'))).questions.map(({ id }) => id);
      expect(list).not.toContain(subject);
      expect(list).toHaveLength(2);
      expect(await (await post('alex', answer(subject, null, 4000))).json()).toEqual({ answered: 0 });
      expect(await stored()).toEqual([]);
    }
  });

  it('lists the answers with their names, those below the number asked about too', async () => {
    await fill();
    const { post, get } = await app();
    await post('alex', answer(`c:studio-${SMALL}`, 'less', 1000));
    await post('alex', answer('c:star-wars', 'love', 2000));
    const list = await cards(await get('alex/answers'));
    expect(list.map((card) => `${card.name} ${card.answer}`)).toEqual(['Star Wars love', 'Small Studio less']);
  });

  it('refuses an unknown studio or channel, and writes nothing', async () => {
    await fill();
    const { post } = await app();
    for (const subject of ['c:studio-999999', 'c:channel-999999', 'c:studio-x', `c:channel-${STUDIO}`]) {
      expect((await post('alex', answer(subject, 'love'))).status).toBe(400);
    }
    expect(await stored()).toEqual([]);
  });
});

describe('what a viewer keeps turning down', () => {
  const PLACE = 'c:keyword-50';
  const refused = Array.from({ length: 9 }, (_, i) => `tt98000${10 + i}`);
  const unasked = ['tt9800030', 'tt9800031'];
  const others = Array.from({ length: 20 }, (_, i) => `tt98000${40 + i}`);
  type Offered = Card & { offer?: { refused: number; asked: number; keepsOut: number } };

  beforeEach(async () => {
    const all = [...refused, ...unasked, ...others];
    await db.insert(titles).values(all.map((imdbId) => ({ imdbId, name: `Film ${imdbId}`, type: 'movie' as const })));
    await db.insert(imdbRatings).values(all.map((imdbId) => ({ imdbId, averageRating: 7, voteCount: params.min_votes })));
    await db.insert(keywords).values([{ id: 50, name: 'invented place' }, { id: 51, name: 'aftercreditsstinger' }]);
    await db.insert(titleKeywords).values(
      [...refused, ...unasked].flatMap((titleId) => [50, 51].map((keywordId) => ({ titleId, keywordId }))),
    );
    await db.insert(titleOpinions).values([
      ...refused.map((titleId) => ({ titleId, viewerId: 1, opinion: 'not_interested' as const })),
      ...others.map((titleId) => ({ titleId, viewerId: 1, opinion: 'interested' as const })),
    ]);
  });

  async function pages(household = [alex, sam]) {
    const { get, post } = await app(household);
    const offered = async (slug = 'alex') => ((await (await get(`${slug}/offer`)).json()) as { card?: Offered }).card;
    const tab = async (list = 'concepts', slug = 'alex', held = '') =>
      ((await (await get(`${slug}/questions?list=${list}&held=${held}`)).json()) as { questions: Offered[] }).questions;
    const show = (page: string, subject = PLACE) => post('alex/offer', { subject, page });
    return { get, post, offered, tab, show };
  }

  it.each([[[alex, sam]], [[alex]]])('is offered by the name of a keyword nobody listed, to them alone', async (household) => {
    const { offered, tab } = await pages(household);
    const card = await offered();
    expect(card).toMatchObject({ id: PLACE, name: 'invented place', offer: { refused: 9, asked: 9, keepsOut: 11 } });
    expect(card!.posters).toHaveLength(6);
    expect((await tab())[0]).toEqual(card);
    expect((await tab('studios')).map(({ id }) => id)).not.toContain(PLACE);
    // A page that has its cards is given no offer, and nobody is asked of a keyword by itself
    expect((await tab('concepts', 'alex', 'c:comedy')).map(({ id }) => id)).not.toContain(PLACE);
    if (household.length > 1) expect(await offered('sam')).toBeUndefined();
  });

  it('is told once on each page and once a day, and stands in the answers with a page once answered', async () => {
    const { post, offered, tab, show, get } = await pages();
    expect((await show('rate')).status).toBe(204);
    expect(await offered()).toBeUndefined();
    expect((await tab())[0]!.id).toBe(PLACE);
    await show('tastes');
    expect((await tab()).map(({ id }) => id)).not.toContain(PLACE);

    const at = Date.now();
    await post('alex', answer(PLACE, 'never', at));
    expect(await stored()).toEqual([]);
    expect(await db.select().from(keywordTastes)).toMatchObject([{ viewerId: 1, keywordId: 50, answer: 'never' }]);
    expect(await cards(await get('alex/answers'))).toMatchObject([{ id: PLACE, name: 'invented place', answer: 'never' }]);
    expect((await readNeverTitles(db, 1)).size).toBe(11);
    await post('alex', answer(PLACE, null, at + 1));
    expect(await db.select().from(keywordTastes)).toEqual([]);
    expect((await readNeverTitles(db, 1)).size).toBe(0);
  });

  it('is not offered again once they said to keep asking, unless that is undone', async () => {
    const { post, offered } = await pages();
    const at = Date.now();
    const jobs = () => db.$count(jobRequests);
    const before = await jobs();
    expect((await post('alex', answer(PLACE, 'keep', at))).status).toBe(200);
    expect(await jobs()).toBe(before);
    expect(await db.select().from(keywordTastes)).toEqual([]);
    expect(await offered()).toBeUndefined();
    await post('alex', answer(PLACE, null, at + 1));
    expect((await offered())?.id).toBe(PLACE);
    // One still on its way when it was undone
    await post('alex', answer(PLACE, 'keep', at));
    expect((await offered())?.id).toBe(PLACE);

    await db.insert(tasteOffers).values({ viewerId: 1, offeredOn: '2026-01-06', keywordId: 50, keptAt: new Date() });
    expect(await offered()).toBeUndefined();
  });

  it('is one a day by the clock of the household, and an undo after midnight takes back what was said before it', async () => {
    const { post } = await pages();
    const kept = async () => (await db.select().from(tasteOffers).orderBy(tasteOffers.offeredOn)).map(({ offeredOn, keptAt }) => [offeredOn, keptAt !== null]);
    // Midnight in London is 23:00 UTC in July
    const [before, after] = ['2026-07-06T22:59:50Z', '2026-07-06T23:00:10Z'].map((at) => Date.parse(at));
    await post('alex', answer(PLACE, 'keep', before));
    expect(await kept()).toEqual([['2026-07-06', true]]);
    await post('alex', answer(PLACE, null, after));
    expect(await kept()).toEqual([['2026-07-06', false]]);
    await post('alex', answer(PLACE, 'keep', after! + 1));
    expect(await kept()).toEqual([['2026-07-06', false], ['2026-07-07', true]]);
    // One from days before is no part of what is undone
    await post('alex', answer(PLACE, null, after! + 3 * 86_400_000));
    expect(await kept()).toEqual([['2026-07-06', false], ['2026-07-07', true]]);
  });

  it('takes no other word of it than the three', async () => {
    const { post, show } = await pages();
    await db.insert(companies).values({ id: STUDIO, name: 'Invented Studio' });
    for (const subject of [person, `c:studio-${STUDIO}`, 'c:keyword-999']) {
      expect((await post('alex', answer(subject, 'keep'))).status).toBe(400);
      expect((await show('rate', subject)).status).toBe(400);
    }
    expect((await show('home')).status).toBe(400);
    expect(await db.select().from(tasteOffers)).toEqual([]);
  });
});
