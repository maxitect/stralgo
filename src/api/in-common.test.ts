import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { createAccount, signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import {
  currentModel,
  embeddingModels,
  genres,
  imdbRatings,
  librarySnapshots,
  opinion,
  people,
  titleEmbeddings,
  titleGenres,
  titleOpinions,
  titlePeople,
  titles,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';
import type { z } from 'zod';
import { rateQuestions } from './rate-questions.js';
import type { inCommonSchema } from './schema/in-common.js';

const db = useTestDb();

const token = 'c'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const robin = { slug: 'robin', name: 'Robin' };
type Opinion = (typeof opinion.enumValues)[number];

const id = (at: number) => `tt99${String(at).padStart(5, '0')}`;
// The pool's titles come first by votes, then those the viewers have rated or skipped
const pool = Array.from({ length: 60 }, (_, at) => id(at));
const [favourite, disliked, loved, liked, fine, would, both] = [61, 62, 63, 64, 65, 66, 67].map(id) as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];
const rated = [favourite, disliked, loved, liked, fine, would, both];
const filler = Array.from({ length: params.question_spread_count }, (_, at) => id(100 + at));

async function app(configured = [alex, sam]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB' });
  await ensureViewers(db, config);
  const hono = signedInApp({ token, config });
  return {
    get: (path: string) => hono.request(path),
    post: (slug: string, body: unknown) =>
      hono.request(`/api/rate/${slug}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  };
}

type App = Awaited<ReturnType<typeof app>>;
type Card = { id: string; seen: boolean; ratedBy?: string[]; opinion?: string };

const viewerIds = async () => new Map((await db.select().from(viewers)).map((one) => [one.slug, one.id]));

async function rate(slug: string, answers: [string, Opinion][]) {
  const viewerId = (await viewerIds()).get(slug)!;
  const updatedAt = new Date(Date.UTC(2026, 0, 1));
  await db.insert(titleOpinions).values(answers.map(([titleId, given]) => ({ titleId, viewerId, opinion: given, updatedAt })));
}

/** Past the opening block of Discover. */
const settled = (slug: string) => rate(slug, filler.map((titleId) => [titleId, 'skip']));

const asked = async (server: App, slug: string, list = 'discover', held: string[] = []) => {
  const reply = await server.get(`/api/rate/${slug}/questions?list=${list}&held=${held.join()}`);
  return ((await reply.json()) as { questions: Card[] }).questions;
};

const ofSam: [string, Opinion][] = [
  [favourite, 'favourite'],
  [disliked, 'disliked'],
  [loved, 'loved'],
  [liked, 'liked'],
  [fine, 'fine'],
  [would, 'interested'],
  [both, 'loved'],
];

const snapshot = { stremioType: 'movie', removed: false, temp: false, mtime: new Date(Date.UTC(2026, 0, 1)), timeWatched: 0, timeOffset: 0, duration: 0, overallTimeWatched: 0 };
const played = { ...snapshot, name: 'Held', timesWatched: 1, flaggedWatched: 1, lastWatched: new Date(Date.UTC(2026, 0, 1)) };
/** Watched to the end, in the order given. */
const own = (...ids: string[]) =>
  db.insert(librarySnapshots).values(ids.map((titleId, at) => ({ ...played, titleId, lastWatched: new Date(Date.UTC(2026, 0, 20 - at)) })));
/** Opened and left almost at once. */
const look = (titleId: string) =>
  db.insert(librarySnapshots).values({ ...played, titleId, timesWatched: 0, flaggedWatched: 0, duration: 6_000_000, timeWatched: 1_000, overallTimeWatched: 1_000 });
/** Marked as watched by hand, each a minute after the one before. */
const mark = (...ids: string[]) =>
  db.insert(librarySnapshots).values(ids.map((titleId, at) => ({ ...played, titleId, flaggedWatched: 0, capturedAt: new Date(Date.now() + at * 60_000) })));

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers(db, { viewers: [alex, sam] });
  const all = [...pool, ...rated, ...filler];
  await db.insert(titles).values(all.map((imdbId, at) => ({ imdbId, name: `Film ${at}`, type: 'movie' as const })));
  await db.insert(imdbRatings).values(all.map((imdbId, at) => ({ imdbId, averageRating: 7, voteCount: 10_000 - at })));
  await db.insert(embeddingModels).values(currentModel);
  await db.insert(titleEmbeddings).values(
    pool.map((titleId, i) => ({
      titleId,
      modelId: currentModel.id,
      embedding: Array.from({ length: currentModel.dimension }, (_, at) => (at === i ? 1 : 0)),
      documentHash: 'synthetic',
    })),
  );
});

describe('the other’s titles on Rate', () => {
  it('asks first about them, in turns with the rest, the favourites and the disliked first', async () => {
    const server = await app();
    await settled('alex');
    await rate('sam', ofSam);
    const first = await asked(server, 'alex');
    expect(first.filter((_, at) => at % 2 === 0).slice(0, 6).map((card) => card.id)).toEqual([favourite, disliked, loved, both, liked, fine]);
    expect(first.filter((_, at) => at % 2 === 1).every((card) => pool.includes(card.id))).toBe(true);
    expect(first[0]).toMatchObject({ ratedBy: ['Sam'], seen: false });
    // What Sam would only watch does not come
    expect(first.map((card) => card.id)).not.toContain(would);
  });

  it('asks in the library list too, and not about what was answered or skipped', async () => {
    const server = await app();
    await rate('sam', ofSam);
    await rate('alex', [[favourite, 'liked'], [disliked, 'skip']]);
    await own(pool[0]!, favourite, disliked, loved, liked, fine, both);
    const found = await asked(server, 'alex', 'library');
    expect(found.map((card) => card.id)).toEqual([loved, pool[0], both, liked, fine]);
    // Held cards are not sent again, and the turns go on
    const more = await asked(server, 'alex', 'library', [loved]);
    expect(more.map((card) => card.id)).toEqual([pool[0], both, liked, fine]);
  });

  it.each([[[alex, sam]], [[alex, sam, robin]]])('gives each list its own of them, in a household of %j', async (household) => {
    const server = await app(household);
    await settled('alex');
    await rate('sam', ofSam);
    // Two of Alex's own, and three that Sam rated, one of them only looked at
    await own(pool[0]!, pool[1]!, disliked, liked);
    await look(loved);
    const [library, discover] = [await asked(server, 'alex', 'library'), await asked(server, 'alex')];
    expect(library.map((card) => card.id)).toEqual([disliked, pool[0], liked, pool[1]]);
    expect(discover.filter((card) => card.ratedBy).map((card) => card.id)).toEqual([favourite, loved, both, fine]);
    expect(discover.filter((_, at) => at % 2 === 0).slice(0, 4).map((card) => card.id)).toEqual([favourite, loved, both, fine]);
    const shared = discover.filter((card) => library.some((one) => one.id === card.id));
    expect(shared).toEqual([]);
  });

  it.each([[[alex]], [[alex, sam]]])('never opens the two lists alike while the library list has another to ask: %j', async (household) => {
    const server = await app(household);
    await settled('alex');
    await rate('sam', ofSam);
    await own(favourite, pool[0]!);
    await mark(pool[1]!, pool[2]!);
    const heads = async (answered: string[] = []) => {
      for (const titleId of answered) await server.post('alex', { title: titleId, opinion: 'skip', at: Date.now() });
      const [discover, library] = [await asked(server, 'alex'), await asked(server, 'alex', 'library')];
      return [discover[0]!.id, library.map((card) => card.id)] as const;
    };
    // The latest mark leads Discover, and the marked close the library list, the oldest mark first
    expect(await heads()).toEqual([pool[2], [favourite, pool[0], pool[1], pool[2]]]);
    expect(await heads([favourite, pool[0]!])).toEqual([pool[2], [pool[1], pool[2]]]);
    expect(await heads([pool[1]!])).toEqual([pool[2], [pool[2]]]);
  });

  it('keeps every second card for the rest where the other rated most of the pool', async () => {
    const server = await app();
    await settled('alex');
    await rate('sam', pool.slice(0, 45).map((titleId) => [titleId, 'loved']));
    const cards = await asked(server, 'alex');
    expect(cards).toHaveLength(24);
    expect(cards.map((card) => !!card.ratedBy)).toEqual(cards.map((_, at) => at % 2 === 0));
  });

  it('asks still where the skip was given for the viewer, and not the one who gave it', async () => {
    await own(loved);
    const giver = await createAccount('alex', 'admin', (await viewerIds()).get('alex'));
    await rate('alex', [[loved, 'loved']]);
    await rate('sam', [[loved, 'skip']]);
    await db.update(titleOpinions).set({ givenBy: giver }).where(eq(titleOpinions.opinion, 'skip'));
    const viewer = { id: (await viewerIds()).get('sam')!, slug: 'sam' };
    const listed = async (forThem: boolean) =>
      (await rateQuestions(db, viewer, 'library', [], new Date(), forThem)).questions.map((card) => [card.id, card.ratedBy]);
    expect(await listed(false)).toEqual([[loved, ['Alex']]]);
    expect(await listed(true)).toEqual([]);
  });

  it('gives a new viewer the opening block as before', async () => {
    const server = await app();
    const before = await asked(server, 'alex');
    await rate('sam', ofSam);
    const after = await asked(server, 'alex');
    expect(after.map((card) => card.id)).toEqual(before.map((card) => card.id));
    expect(after.every((card) => pool.includes(card.id))).toBe(true);
  });

  it('asks a household of one nothing more', async () => {
    const server = await app([alex]);
    await settled('alex');
    const found = await asked(server, 'alex');
    expect(found.every((card) => pool.includes(card.id) && !card.ratedBy)).toBe(true);
  });

  it('sends nothing of the other’s answer before one’s own', async () => {
    const server = await app();
    await settled('alex');
    // Words that appear nowhere else in a reply
    await rate('sam', [[favourite, 'favourite'], [disliked, 'disliked']]);
    const paths = [
      '/api/rate/alex/questions?list=discover',
      '/api/rate/alex/questions?list=library',
      '/api/rate/alex/questions?list=again',
      '/api/rate/alex/answers',
      '/api/rate/alex/search?q=Film%2061',
      `/api/rate/alex/title/${favourite}`,
      `/api/title/${favourite}`,
    ];
    for (const path of paths) {
      const text = await (await server.get(path)).text();
      expect(text, path).not.toMatch(/"favourite"|"disliked"|"others"/);
    }
    // A skip is no answer of one's own, and taking an answer back says nothing either
    const skipped = await (await server.post('alex', { title: favourite, opinion: 'skip', at: 1 })).json();
    expect(skipped).not.toHaveProperty('others');
    expect(await (await server.post('alex', { title: favourite, opinion: null, at: 2 })).json()).not.toHaveProperty('others');
    expect(await (await server.post('alex', { title: favourite, opinion: 'loved', at: Date.now() })).json()).toMatchObject({
      others: [{ name: 'Sam', opinion: 'favourite' }],
    });
    // Once answered, the card still says nothing of the other's
    expect(await (await server.get(`/api/rate/alex/title/${favourite}`)).text()).not.toContain('ratedBy');
  });
});

const page = async (server: App, query = '') => (await (await server.get(`/api/in-common${query}`)).json()) as z.infer<typeof inCommonSchema>;
const groupsOf = (found: z.infer<typeof inCommonSchema>) =>
  Object.fromEntries(found.groups.map(({ key, titles: held }) => [key, held.map((one) => one.id)]));

describe('the page In common', () => {
  it('puts each title both answered in its group', async () => {
    const server = await app();
    await rate('alex', [[favourite, 'loved'], [disliked, 'disliked'], [loved, 'fine'], [liked, 'interested'], [fine, 'fine'], [would, 'loved'], [both, 'skip']]);
    await rate('sam', ofSam);
    const found = await page(server);
    expect(found.pair.map((one) => one.slug)).toEqual(['alex', 'sam']);
    expect(groupsOf(found)).toEqual({
      bothLiked: [favourite],
      bothDisliked: [disliked],
      firstLikedSecondNot: [],
      secondLikedFirstNot: [loved],
      firstLikedSecondWould: [would],
      secondLikedFirstWould: [liked],
    });
    // Fine and fine is in none of the groups shown, and a skip is no answer
    expect(found.answered).toBe(6);
  });

  it('names the genres and people that stand out in a group', async () => {
    const server = await app();
    const liking = pool.slice(0, 10);
    const other = pool.slice(10, 50);
    await db.insert(genres).values([{ id: 35, name: 'Comedy' }]);
    await db.insert(titleGenres).values(liking.slice(0, 6).map((titleId) => ({ titleId, genreId: 35 })));
    await db.insert(people).values([{ id: 1, name: 'Invented Director' }]);
    await db.insert(titlePeople).values(liking.slice(0, 4).map((titleId) => ({ titleId, personId: 1, role: 'director' as const })));
    const all = [...liking.map((titleId): [string, Opinion] => [titleId, 'loved']), ...other.map((titleId): [string, Opinion] => [titleId, 'fine'])];
    await rate('alex', all);
    await rate('sam', all);
    const [first] = (await page(server)).groups;
    expect(first).toMatchObject({ key: 'bothLiked', genres: ['Comedy'], people: ['Invented Director'] });
  });

  it('compares a chosen pair of three, one’s own first', async () => {
    const server = await app([alex, sam, robin]);
    await rate('sam', [[loved, 'loved']]);
    await rate('robin', [[loved, 'disliked']]);
    expect((await page(server)).pair.map((one) => one.slug)).toEqual(['alex', 'sam']);
    const chosen = await page(server, '?first=robin&second=sam');
    expect(chosen.viewers.map((one) => one.slug)).toEqual(['alex', 'sam', 'robin']);
    expect(groupsOf(chosen).secondLikedFirstNot).toEqual([loved]);
    expect((await server.get('/api/in-common?first=sam&second=sam')).status).toBe(400);
    expect((await server.get('/api/in-common?first=nobody')).status).toBe(400);
  });

  it('says how many of the answers compared the other gave', async () => {
    const server = await app();
    const ids = await viewerIds();
    // The first request makes the account it is sent by
    await page(server);
    const alexs = await createAccount('alex', 'user', ids.get('alex'));
    await createAccount('sam', 'user', ids.get('sam'));
    await rate('alex', [[loved, 'loved'], [liked, 'fine']]);
    await rate('sam', [[loved, 'loved'], [liked, 'liked'], [fine, 'fine']]);
    expect((await page(server)).given).toEqual([0, 0]);
    // Two for Sam, one of them on a title that Alex has not answered
    await db.update(titleOpinions).set({ givenBy: alexs }).where(inArray(titleOpinions.titleId, [loved, fine]));
    await db.update(titleOpinions).set({ givenBy: null }).where(eq(titleOpinions.viewerId, ids.get('alex')!));
    expect((await page(server)).given).toEqual([0, 1]);
    expect((await page(server, '?first=sam&second=alex')).given).toEqual([1, 0]);
  });

  it('does not exist for one viewer', async () => {
    const server = await app([alex]);
    expect((await server.get('/in-common')).status).toBe(404);
    expect((await server.get('/api/in-common')).status).toBe(404);
  });
});
