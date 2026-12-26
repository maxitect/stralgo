import { asc, inArray } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from '../auth/test-session.js';
import { NOTICES } from './notices.js';
import { configSchema } from '../config.js';
import {
  collections,
  companies,
  companyTastes,
  conceptTastes,
  currentModel,
  embeddingModels,
  imdbRatings,
  titleEmbeddings,
  genres,
  keywords,
  networks,
  networkTastes,
  people,
  personTastes,
  titleCompanies,
  titleGenres,
  titleKeywords,
  titleNetworks,
  titleOpinions,
  titlePeople,
  titles,
} from '../db/schema/index.js';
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
const person = `p${ACTOR}`;

async function app(configured = [alex, sam]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB' });
  await ensureViewers(config);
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

type Card = { id: string; name: string; meta: string; titles: string[]; posters: string[]; answer?: string };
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
  await ensureViewers({ viewers: [alex, sam] });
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
      for (const notice of NOTICES) expect(html).toContain(notice);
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

  it('asks first about the concepts of most rated titles', async () => {
    await db.insert(titleOpinions).values({ titleId: third, viewerId: 1, opinion: 'disliked' });
    const { get } = await app();
    const [concept] = (await questions(await get('alex/questions?list=concepts'))).questions;
    expect(concept).toMatchObject({ id: 'c:comedy', meta: '1 film · 0 series · you rated 1' });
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
    expect(shown(cards.find(({ id }) => id === 'c:thriller'))).toEqual(['tt9900105', 'tt9900103', 'tt9900104']);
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
    expect(shown(card)).toEqual(['tt9900102', 'tt9900103', 'tt9900105']);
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
