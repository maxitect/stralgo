import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { writeManualAudience } from '../db/audiences.js';
import { dismissForUs, dismissForViewer, markSeenElsewhere } from '../db/dismissals.js';
import { withJobRun } from '../db/job-run.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import { latestRun, latestRunItems } from '../db/latest-run.js';
import {
  curatorPicks,
  conceptTastes,
  titleNetworks,
  networks,
  keywords,
  titleKeywords,
  titleCompanies,
  companies,
  collections,
  curatorRuns,
  currentModel,
  genres,
  homeRows,
  titleCountries,
  titleGenres,
  titleImdbGenres,
  embeddingModels,
  personTastes,
  imdbRatings,
  impressions,
  people,
  pickedTitles,
  titlePeople,
  jobRunCounts,
  jobRuns,
  librarySnapshots,
  neverCandidates,
  recommendationRuns,
  titleEmbeddings,
  titleOpinions,
  titles,
  verdicts,
  viewers,
} from '../db/schema/index.js';
import { readOffer } from '../api/taste-offers.js';
import { changeNever, deleteConceptTaste, keepTasteOffer, showNeverCheck, showTasteOffer, writeConceptTaste } from '../db/tastes.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';
import { buildProfile } from '../engine/profile.js';
import { viewerTaste } from '../engine/score.js';
import { rebuild } from './rebuild.js';
import { instanceDb } from '../db/index.js';

vi.mock('../engine/score.js', async (actual) => {
  const score = await actual<typeof import('../engine/score.js')>();
  return { ...score, viewerTaste: vi.fn(score.viewerTaste) };
});

const db = useTestDb();

const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const SEED = 'tt9900001';
const range = (from: number, type: 'movie' | 'series') =>
  Array.from({ length: 130 }, (_, index) => ({ imdbId: `tt99${from}${String(index).padStart(4, '0')}`, type }));
const pool = [...range(2, 'movie'), ...range(3, 'series')];

const options = {
  timezone: 'UTC',
  now: new Date('2026-06-15T12:00:00Z'),
  curator: { enabled: false, runtime: 'api' as const },
  releaseRegions: ['GB'],
};

/** A vector at the given angle to the seed's: the smaller, the more similar. */
const vectorAt = (angle: number) =>
  Array.from({ length: currentModel.dimension }, (_, index) => [Math.cos(angle), Math.sin(angle)][index] ?? 0);

/** The higher a candidate's place in the pool, the closer to the seed, and the seed itself closest. */
const angle = (imdbId: string) => (imdbId === SEED ? 0 : 1 - pool.findIndex((title) => title.imdbId === imdbId) / 300);

async function add(all: { imdbId: string; type: 'movie' | 'series' }[], rating = 8, at = angle) {
  await db.insert(titles).values(all.map((title) => ({ ...title, name: `Name ${title.imdbId}`, releaseDate: '2015-01-01' })));
  await db.insert(imdbRatings).values(all.map(({ imdbId }) => ({ imdbId, averageRating: rating, voteCount: 50_000 })));
  await db.insert(titleEmbeddings).values(
    all.map(({ imdbId }) => ({
      titleId: imdbId,
      modelId: currentModel.id,
      documentHash: imdbId,
      embedding: vectorAt(at(imdbId)),
    })),
  );
}

async function watch(titleId: string, plays: { timesWatched: number; flaggedWatched: number } = { timesWatched: 1, flaggedWatched: 1 }) {
  await db.insert(librarySnapshots).values({
    titleId,
    name: titleId,
    stremioType: 'movie',
    removed: false,
    temp: false,
    mtime: new Date(Date.UTC(2026, 5, 1)),
    timeWatched: 0,
    timeOffset: 0,
    duration: 0,
    overallTimeWatched: 0,
    ...plays,
  });
}

beforeEach(async () => {
  vi.mocked(viewerTaste).mockClear();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers(db, { viewers: [alex, sam] });
  await db.insert(embeddingModels).values(currentModel).onConflictDoNothing();
  await add([{ imdbId: SEED, type: 'movie' }, ...pool]);
  await watch(SEED);
});

const rowsOf = async () => Map.groupBy((await latestRunItems(db))!.items, (item) => item.rowId);

describe('rebuild', () => {
  it('writes the shared rows and a pair per viewer, each title once, with breakdowns and reasons', async () => {
    await rebuild(db, options);
    const rows = await rowsOf();
    for (const key of ['us', 'alex', 'sam']) {
      for (const type of ['movie', 'series']) {
        const items = rows.get(`for-${key}-${type}`)!;
        expect(items.map((item) => item.rank)).toEqual(Array.from({ length: items.length }, (_, index) => index + 1));
        expect(items.length).toBeGreaterThan(0);
        expect(items.length).toBeLessThanOrEqual(40);
      }
    }
    const items = [...rows.values()].flat();
    expect(new Set(items.map((item) => item.titleId)).size).toBe(items.length);
    expect(items.map((item) => item.titleId)).not.toContain(SEED);
    for (const item of items) {
      const { score, taste, quality, freshness, intent, curator, decay } = item;
      expect(taste! + quality! + freshness! + intent! + curator! + decay!).toBeCloseTo(score!, 10);
      expect(item.reason).not.toBe('');
    }
    expect(rows.get('for-alex-movie')![0]!.reason).toBe(`Because you liked Name ${SEED}`);
    expect(await db.select().from(recommendationRuns)).toMatchObject([{ engine: 'hybrid', outcome: 'succeeded' }]);
  });

  it('writes the same rows whatever the verdicts on the last ones', async () => {
    const written = async () => {
      await rebuild(db, options);
      const { run, items } = (await latestRunItems(db))!;
      // The scores may differ in the last digit from one rebuild to the next, verdicts or not
      return { runId: run.id, rows: items.map(({ rowId, rank, titleId, reason }) => ({ rowId, rank, titleId, reason })) };
    };
    const before = await written();
    const household = await db.select().from(viewers);
    await db.insert(verdicts).values(
      household.flatMap(({ id: viewerId }) =>
        before.rows.map(({ titleId, rank }) => ({
          viewerId,
          titleId,
          runId: before.runId,
          verdict: rank % 2 ? ('no' as const) : ('yes' as const),
          answeredAt: options.now,
        })),
      ),
    );
    const after = await written();
    expect(after.runId).not.toBe(before.runId);
    expect(after.rows).toEqual(before.rows);
  });

  // SPEC §9.5: what "I've seen it" stores is a rating
  it('takes a title rated on the spot out of the rows that serve the viewer, and learns from it', async () => {
    await rebuild(db, options);
    const [first] = (await rowsOf()).get('for-alex-movie')!;
    const household = await db.select().from(viewers).orderBy(viewers.position);
    await db.insert(titleOpinions).values({ titleId: first!.titleId, viewerId: household[0]!.id, opinion: 'loved' });
    await rebuild(db, options);
    const serving = (await latestRunItems(db))!.items.filter((item) => !item.rowId.startsWith('for-sam-'));
    expect(serving.map((item) => item.titleId)).not.toContain(first!.titleId);
    const profile = buildProfile(household[0]!, await loadProfileInputs(db), options.now);
    expect(profile.exemplars.map((one) => one.titleId)).toContain(first!.titleId);
  });

  it('writes Because You Watched last, named after the title watched', async () => {
    await rebuild(db, options);
    const because = (await rowsOf()).get('because')!;
    expect(because.length).toBeGreaterThan(0);
    expect(new Set(because.map((item) => item.reason))).toEqual(new Set([`Because you watched Name ${SEED}`]));
    expect(because.map((item) => item.taste)).toEqual(because.map((item) => item.score));
  });

  it('names a favourite in the reason of a title that owes them its place', async () => {
    // The least similar film, so it is in no row without its person
    const [worst] = pool;
    await db.update(imdbRatings).set({ averageRating: 7 }).where(sql`${imdbRatings.imdbId} = ${worst!.imdbId}`);
    await db.insert(people).values({ id: 1, name: 'Robin' });
    await db.insert(titlePeople).values({ titleId: worst!.imdbId, personId: 1, role: 'director' });
    const household = await db.select().from(viewers);
    await db.insert(personTastes).values(household.map(({ id }) => ({ viewerId: id, personId: 1 })));
    const weight = params.w_people;
    // Heavy enough that the person alone lifts the title into a row
    Object.assign(params, { w_people: 1 });
    try {
      await rebuild(db, options);
    } finally {
      Object.assign(params, { w_people: weight });
    }
    const item = (await latestRunItems(db))!.items.find((found) => found.titleId === worst!.imdbId)!;
    expect(item.reason).toBe('Directed by Robin');
    expect(item.people).toBeGreaterThan(0);
  });

  it('places no title of a concept or a person a viewer said `never` to in the rows that serve them', async () => {
    await db.insert(genres).values({ id: 27, name: 'Horror' });
    // The most similar films: without the answers they lead the rows
    const [byGenre, byPerson] = [pool[129]!.imdbId, pool[128]!.imdbId];
    await db.insert(titleGenres).values({ titleId: byGenre, genreId: 27 });
    await db.insert(people).values({ id: 1, name: 'Robin' });
    await db.insert(titlePeople).values({ titleId: byPerson, personId: 1, role: 'director' });
    const [first] = await db.select().from(viewers).orderBy(viewers.position);
    await db.insert(conceptTastes).values({ viewerId: first!.id, concept: 'horror', answer: 'never' });
    await db.insert(personTastes).values({ viewerId: first!.id, personId: 1, answer: 'never' });
    await rebuild(db, options);
    const placed = (await latestRunItems(db))!.items.filter((item) => [byGenre, byPerson].includes(item.titleId));
    expect(placed.map((item) => item.rowId).filter((rowId) => !rowId.startsWith('for-sam-'))).toEqual([]);
    expect(placed).toHaveLength(2);
  });

  it('writes the rows it wrote before while an offer stands and once it was declined', async () => {
    await db.insert(keywords).values({ id: 7, name: 'invented place' });
    // Two at the head of the rows, which a `never` would take out, and those the viewer turned down
    const refused = pool.slice(0, 8).map(({ imdbId }) => imdbId);
    const held = [pool[129]!.imdbId, pool[128]!.imdbId];
    await db.insert(titleKeywords).values([...refused, ...held].map((titleId) => ({ titleId, keywordId: 7 })));
    const [first] = await db.select().from(viewers).orderBy(viewers.position);
    const viewerId = first!.id;
    await db.insert(titleOpinions).values([
      ...refused.map((titleId) => ({ titleId, viewerId, opinion: 'not_interested' as const })),
      ...pool.slice(130, 138).map(({ imdbId }) => ({ titleId: imdbId, viewerId, opinion: 'interested' as const })),
    ]);
    const rows = async () => {
      await rebuild(db, options);
      return (await latestRunItems(db))!.items.map(({ rowId, titleId, rank, score }) => ({ rowId, titleId, rank, score }));
    };
    const before = await rows();
    expect(before.some(({ titleId }) => held.includes(titleId))).toBe(true);
    const day = '2026-01-06';
    expect(await readOffer(db, viewerId, 'rate', day, new Date(`${day}T12:00:00Z`))).toMatchObject({ key: 'keyword-7', refused: 8, asked: 8 });
    const offer = { viewerId, offeredOn: day, concept: 'keyword-7' };
    await showTasteOffer(db, offer, 'rate', new Date());
    expect(await rows()).toEqual(before);
    await keepTasteOffer(db, offer, new Date());
    expect(await rows()).toEqual(before);
    // A tap is what changes them
    await writeConceptTaste(db, { viewerId, concept: 'keyword-7', answer: 'never', answeredAt: new Date() });
    const after = (await rows()).filter(({ titleId }) => held.includes(titleId)).map(({ rowId }) => rowId);
    expect(after.filter((rowId) => !rowId.startsWith('for-sam-'))).toEqual([]);
  });

  it('finds a title to check a never by, for its viewer alone, and writes the same rows', async () => {
    await db.insert(keywords).values([{ id: 7, name: 'invented place' }, { id: 8, name: 'another place' }]);
    // The series lie closest
    const best = pool.slice(255, 260).map(({ imdbId }) => imdbId);
    const [first] = await db.select().from(viewers).orderBy(viewers.position);
    const found = async () => {
      await rebuild(db, options);
      return db.select({ viewerId: neverCandidates.viewerId, titleId: neverCandidates.titleId }).from(neverCandidates).orderBy(neverCandidates.titleId);
    };
    await db.insert(titleKeywords).values([...best, ...pool.slice(0, 5).map(({ imdbId }) => imdbId)].map((titleId) => ({ titleId, keywordId: 7 })));
    expect(await found()).toEqual([]);
    await writeConceptTaste(db, { viewerId: first!.id, concept: 'keyword-7', answer: 'never', answeredAt: new Date() });
    expect(await found()).toEqual([{ viewerId: first!.id, titleId: best[4] }]);
    const run = async () => (await latestRunItems(db))!.items.map(({ rowId, titleId, rank, score }) => ({ rowId, titleId, rank, score }));
    const rows = await run();
    expect(rows.filter(({ rowId, titleId }) => best.includes(titleId) && !rowId.startsWith('for-sam-'))).toEqual([]);
    expect(await found()).toEqual([{ viewerId: first!.id, titleId: best[4] }]);
    expect(await run()).toEqual(rows);

    // Answered, asked about before, behind another never, and below the rating
    await db.insert(titleOpinions).values({ titleId: best[4]!, viewerId: first!.id, opinion: 'skip' });
    await showNeverCheck(db, { viewerId: first!.id, titleId: best[3]!, key: 'keyword-7' }, new Date());
    await db.insert(titleKeywords).values({ titleId: best[2]!, keywordId: 8 });
    await writeConceptTaste(db, { viewerId: first!.id, concept: 'keyword-8', answer: 'never', answeredAt: new Date() });
    await db.update(imdbRatings).set({ averageRating: 6.5 }).where(eq(imdbRatings.imdbId, best[1]!));
    expect(await found()).toEqual([{ viewerId: first!.id, titleId: best[0] }]);
    const [{ releaseDate }] = (await db.select().from(titles).where(eq(titles.imdbId, best[0]!))) as [typeof titles.$inferSelect];
    const releasedOn = (date: string | null) => db.update(titles).set({ releaseDate: date }).where(eq(titles.imdbId, best[0]!));
    await releasedOn('2027-01-01');
    expect(await found()).toEqual([]);
    await releasedOn(releaseDate);
    expect(await found()).toHaveLength(1);
    // Saved in the library, where Discover does not ask
    await db.insert(librarySnapshots).values({
      titleId: best[0]!, name: 'saved', stremioType: 'series', removed: false, temp: false, mtime: options.now,
      timesWatched: 0, flaggedWatched: 0, timeWatched: 0, overallTimeWatched: 0, timeOffset: 0, duration: 0,
    });
    expect(await found()).toEqual([]);
  });

  it('places nothing of a never whose check was answered "I’d watch it" and that an offer doubts, until it is taken back', async () => {
    await db.insert(keywords).values({ id: 7, name: 'invented place' });
    const liked = pool.slice(0, 3).map(({ imdbId }) => imdbId);
    const [top, check] = [pool[129]!.imdbId, pool[128]!.imdbId];
    await db.insert(titleKeywords).values([...liked, top, check].map((titleId) => ({ titleId, keywordId: 7 })));
    const [first] = await db.select().from(viewers).orderBy(viewers.position);
    const viewerId = first!.id;
    const longAgo = new Date(options.now.getTime() - 60 * 86_400_000);
    await writeConceptTaste(db, { viewerId, concept: 'keyword-7', answer: 'never', answeredAt: longAgo });
    await showNeverCheck(db, { viewerId, titleId: check, key: 'keyword-7' }, new Date(options.now.getTime() - 86_400_000));
    await db.insert(titleOpinions).values([
      ...liked.map((titleId) => ({ titleId, viewerId, opinion: 'loved' as const })),
      { titleId: check, viewerId, opinion: 'interested' },
    ]);
    expect(await readOffer(db, viewerId, 'rate', '2026-06-15', options.now)).toMatchObject({ kind: 'doubted', key: 'keyword-7', liked: 3, wanted: 1 });
    const placed = async () => {
      await rebuild(db, options);
      return (await latestRunItems(db))!.items.filter(({ titleId, rowId }) => [...liked, top, check].includes(titleId) && !rowId.startsWith('for-sam-'));
    };
    expect(await placed()).toEqual([]);
    await changeNever(db, viewerId, 'keyword-7', null, new Date(), null);
    expect((await placed()).map(({ titleId }) => titleId).sort()).toEqual([check, top].sort());
  });

  it.each(['love', 'fine'] as const)('keeps a British comedy in the rows of who says `never` to comedies and `%s` to British ones', async (answer) => {
    await db.insert(genres).values({ id: 35, name: 'Comedy' });
    const [british, other] = [pool[129]!.imdbId, pool[128]!.imdbId];
    await db.insert(titleGenres).values([british, other].map((titleId) => ({ titleId, genreId: 35 })));
    await db.insert(titleImdbGenres).values([british, other].map((titleId) => ({ titleId, genre: 'Comedy' })));
    await db.insert(titleCountries).values([{ titleId: british, countryCode: 'GB' }, { titleId: other, countryCode: 'US' }]);
    const household = await db.select().from(viewers);
    const say = (concept: string, said: 'never' | typeof answer) =>
      db.insert(conceptTastes).values(household.map(({ id }) => ({ viewerId: id, concept, answer: said })));
    const held = async () => {
      await rebuild(db, options);
      const placed = new Set((await latestRunItems(db))!.items.map(({ titleId }) => titleId));
      return [british, other].filter((titleId) => placed.has(titleId));
    };
    expect(await held()).toEqual([british, other]);
    await say('comedy', 'never');
    expect(await held()).toEqual([]);
    await say('british-comedy', answer);
    expect(await held()).toEqual([british]);
  });

  it.each([
    ['universe', 'star-wars', 'Star Wars', 129],
    ['studio', 'studio-5', 'Invented Studio', 129],
    ['channel', 'channel-6', 'Invented Channel', 259],
    ['keyword', 'keyword-7', 'invented place', 129],
  ])('acts on a %s as on a concept, with one viewer and with two', async (_, key, name, place) => {
    const { imdbId } = pool[place]!;
    await db.insert(collections).values({ id: 10, name: 'Invented Collection' });
    await db.update(titles).set({ collectionId: 10 }).where(sql`${titles.imdbId} = ${pool[129]!.imdbId}`);
    await db.insert(companies).values({ id: 5, name: 'Invented Studio' });
    await db.insert(titleCompanies).values({ titleId: pool[129]!.imdbId, companyId: 5 });
    await db.insert(networks).values({ id: 6, name: 'Invented Channel' });
    await db.insert(titleNetworks).values({ titleId: pool[259]!.imdbId, networkId: 6 });
    await db.insert(keywords).values({ id: 7, name: 'invented place' });
    await db.insert(titleKeywords).values({ titleId: pool[129]!.imdbId, keywordId: 7 });

    for (const household of [[alex, sam], [alex]]) {
      await ensureViewers(db, { viewers: household });
      const active = await db.select().from(viewers).where(eq(viewers.active, true));
      const say = async (answer: 'never' | 'love' | 'less') => {
        for (const { id } of active) await writeConceptTaste(db, { viewerId: id, concept: key, answer, answeredAt: new Date() });
        await rebuild(db, options);
        return (await latestRunItems(db))!.items.filter((item) => item.titleId === imdbId);
      };
      const conceptPart = (item: Awaited<ReturnType<typeof say>>[number]) =>
        item.score! - item.taste! - item.quality! - item.freshness! - item.intent! - item.curator! - item.people! - item.decay!;

      expect(await say('never')).toEqual([]);
      const [less] = await say('less');
      expect(conceptPart(less!)).toBeLessThan(-params.w_concept / 2);
      const [loved] = await say('love');
      expect(conceptPart(loved!)).toBeGreaterThan(params.w_concept / 2);

      const weight = params.w_concept;
      Object.assign(params, { w_concept: 1 });
      try {
        // The least similar of its type is in no row without the love
        await db.update(titleEmbeddings).set({ embedding: vectorAt(1.5) }).where(eq(titleEmbeddings.titleId, imdbId));
        expect((await say('love'))[0]?.reason).toBe(`Because you love ${name}`);
      } finally {
        Object.assign(params, { w_concept: weight });
        await db.update(titleEmbeddings).set({ embedding: vectorAt(angle(imdbId)) }).where(eq(titleEmbeddings.titleId, imdbId));
      }
    }
  });

  it('scores what the viewers said `less` to lower, for a concept and a person', async () => {
    await db.insert(genres).values({ id: 27, name: 'Horror' });
    await db.insert(people).values({ id: 1, name: 'Robin' });
    const [ofPerson, ofConcept] = [pool[128]!.imdbId, pool[129]!.imdbId];
    await db.insert(titleGenres).values({ titleId: ofConcept, genreId: 27 });
    await db.insert(titlePeople).values({ titleId: ofPerson, personId: 1, role: 'director' });
    const scores = async () => {
      await rebuild(db, options);
      // Because You Watched is in order of similarity, so its score is no viewer's
      const items = (await latestRunItems(db))!.items.filter((item) => item.rowId !== 'because');
      return [ofPerson, ofConcept].map((titleId) => items.find((item) => item.titleId === titleId)?.score ?? -Infinity);
    };
    const before = await scores();
    expect(before.every(Number.isFinite)).toBe(true);
    const household = await db.select().from(viewers);
    await db.insert(conceptTastes).values(household.map(({ id }) => ({ viewerId: id, concept: 'horror', answer: 'less' as const })));
    await db.insert(personTastes).values(household.map(({ id }) => ({ viewerId: id, personId: 1, answer: 'less' as const })));
    const after = await scores();
    after.forEach((score, index) => expect(score).toBeLessThan(before[index]!));
  });

  it('names a loved concept in the reason of a title that owes it its place', async () => {
    const [worst] = pool;
    await db.update(imdbRatings).set({ averageRating: 7 }).where(sql`${imdbRatings.imdbId} = ${worst!.imdbId}`);
    await db.insert(genres).values({ id: 27, name: 'Horror' });
    await db.insert(titleGenres).values({ titleId: worst!.imdbId, genreId: 27 });
    const household = await db.select().from(viewers);
    await db.insert(conceptTastes).values(household.map(({ id }) => ({ viewerId: id, concept: 'horror', answer: 'love' as const })));
    const weight = params.w_concept;
    Object.assign(params, { w_concept: 1 });
    try {
      await rebuild(db, options);
    } finally {
      Object.assign(params, { w_concept: weight });
    }
    const item = (await latestRunItems(db))!.items.find((found) => found.titleId === worst!.imdbId)!;
    expect(item.reason).toBe('Because you love Horror');
  });

  it('places nothing that the household put on the TV, and fills its place, unless that row is off', async () => {
    await rebuild(db, options);
    const before = await latestRun(db, 'for-us-movie');
    const taken = before[0]!.titleId;
    await db.insert(pickedTitles).values({ titleId: taken });
    await rebuild(db, options);
    expect((await latestRunItems(db))!.items.map((item) => item.titleId)).not.toContain(taken);
    expect(await latestRun(db, 'for-us-movie')).toHaveLength(before.length);
    await db.insert(homeRows).values({ rowId: 'picked', shown: false });
    await rebuild(db, options);
    expect((await latestRun(db, 'for-us-movie'))[0]!.titleId).toBe(taken);
  });

  it('leaves a title out while it cools after being shown', async () => {
    await rebuild(db, options);
    const [shown] = await latestRun(db, 'for-us-movie');
    await db.insert(impressions).values(
      Array.from({ length: params.cooldown_after_days }, (_, day) => ({
        titleId: shown!.titleId,
        rowId: 'for-us-movie',
        position: 1,
        shownOn: `2026-06-${String(day + 1).padStart(2, '0')}`,
      })),
    );
    await rebuild(db, options);
    expect((await latestRunItems(db))!.items.map((item) => item.titleId)).not.toContain(shown!.titleId);
  });

  it('puts a title one loves and the other would see into For Us, and says so by the names that are set', async () => {
    const theirs = 'tt9900999';
    await add([{ imdbId: theirs, type: 'movie' }], 8, () => 1.2);
    const household = await db.select().from(viewers).orderBy(viewers.position);
    const [first, second] = household;
    await db.update(viewers).set({ name: 'Robin', nameChosen: true }).where(eq(viewers.id, first!.id));
    await db.insert(titleOpinions).values([
      { titleId: theirs, viewerId: first!.id, opinion: 'loved' },
      { titleId: theirs, viewerId: second!.id, opinion: 'interested' },
    ]);
    await rebuild(db, options);
    const why = 'Robin loves this, and Sam wants to see it.';
    const places = (await latestRunItems(db))!.items.filter((item) => item.titleId === theirs);
    expect(places).toMatchObject([{ rowId: 'for-us-movie', rank: params.loved_by_one_ranks[0], reason: why }]);

    const token = 'b'.repeat(64);
    const config = configSchema.parse({ viewers: [alex, sam], region: 'GB' });
    const app = signedInApp({ token, config });
    const catalog = (await (await app.request(`/${token}/catalog/movie/for-us-movie.json`)).json()) as {
      metas: { id: string; description: string }[];
    };
    expect(catalog.metas.find((meta) => meta.id === theirs)?.description).toBe(why);
    expect(await (await app.request(`/api/rows/title/${theirs}`)).json()).toMatchObject({ place: { reason: why } });

    // Once the other has seen it, it goes
    await db
      .update(titleOpinions)
      .set({ opinion: 'fine' })
      .where(and(eq(titleOpinions.titleId, theirs), eq(titleOpinions.viewerId, second!.id)));
    await rebuild(db, options);
    expect((await latestRunItems(db))!.items.map((item) => item.titleId)).not.toContain(theirs);
  });

  it('puts the pick to show another in This Week’s Picks, and its page gives the reason and no note', async () => {
    const theirs = 'tt9900999';
    await add([{ imdbId: theirs, type: 'movie' }], 8, () => 1.2);
    const [first, second] = await db.select().from(viewers).orderBy(viewers.position);
    await db.insert(titleOpinions).values({ titleId: theirs, viewerId: first!.id, opinion: 'loved' });
    const why = 'Alex would love to show this to Sam.';
    const at = options.now;
    const [made] = await db
      .insert(curatorRuns)
      .values({ startedAt: at, finishedAt: at, status: 'succeeded', raw: '' })
      .returning();
    await db.insert(curatorPicks).values({
      runId: made!.id,
      position: 1,
      title: 'Shown',
      year: 2025,
      type: 'movie',
      reason: why,
      titleId: theirs,
      outcome: 'valid',
      forOther: true,
    });
    const enabled = { ...options, curator: { enabled: true, runtime: 'api' as const } };

    await rebuild(db, enabled);

    const places = (await latestRunItems(db))!.items.filter((item) => item.titleId === theirs);
    expect(places).toMatchObject([{ rowId: 'picks', reason: why }]);
    const app = signedInApp({ token: 'c'.repeat(64), config: configSchema.parse({ viewers: [alex, sam], region: 'GB' }) });
    const page = (await (await app.request(`/api/rows/title/${theirs}`)).json()) as { note?: string };
    expect(page).toMatchObject({ place: { reason: why } });
    expect(JSON.stringify(page)).not.toContain('Seen, so it is not recommended');
    const note = async () =>
      ((await (await app.request(`/api/rate/alex/title/${theirs}`)).json()) as { card: { note?: string } }).card.note;
    expect(await note()).toBeUndefined();

    // With the row off, or the curator, it is in no row
    await db.insert(homeRows).values({ rowId: 'picks', position: 1, shown: false });
    expect(await note()).toBe('Seen, so it is not recommended.');
    await db.delete(homeRows);
    await rebuild(db, options);
    expect(await note()).toBe('Seen, so it is not recommended.');

    // Once the other says they would not watch it, it goes
    await db.insert(titleOpinions).values({ titleId: theirs, viewerId: second!.id, opinion: 'not_interested' });
    await rebuild(db, enabled);
    expect((await latestRunItems(db))!.items.map((item) => item.titleId)).not.toContain(theirs);
  });

  it('writes no shared row for one viewer', async () => {
    await ensureViewers(db, { viewers: [alex] });
    await rebuild(db, options);
    expect([...(await rowsOf()).keys()].filter((id) => id.startsWith('for-')).sort()).toEqual([
      'for-alex-movie',
      'for-alex-series',
    ]);
  });

  it('drops a title from every row once it is watched', async () => {
    await rebuild(db, options);
    const [placed] = await latestRun(db, 'for-us-movie');
    await watch(placed!.titleId);
    await rebuild(db, options);
    expect((await latestRunItems(db))!.items.map((item) => item.titleId)).not.toContain(placed!.titleId);
  });

  const rowsWith = async (titleId: string) =>
    (await latestRunItems(db))!.items.flatMap((item) => (item.titleId === titleId ? [item.rowId] : []));
  const viewerId = async (slug: string) => (await db.select().from(viewers)).find((viewer) => viewer.slug === slug)!.id;
  /** The first title of the shared films, which every other row would take after it. */
  const firstShared = async () => {
    await rebuild(db, options);
    return (await latestRun(db, 'for-us-movie'))[0]!.titleId;
  };

  it('takes a title dismissed for Alex out of For Us and Alex\'s rows, and leaves it to Sam', async () => {
    const titleId = await firstShared();
    await dismissForViewer(db, { titleId, viewerId: await viewerId('alex') }, new Date('2026-06-15T11:00:00Z'));
    await rebuild(db, options);
    expect(await rowsWith(titleId)).toEqual(['for-sam-movie']);
  });

  it('takes a title dismissed for us out of For Us, and leaves it to a viewer', async () => {
    const titleId = await firstShared();
    await dismissForUs(db, titleId, new Date('2026-06-15T11:00:00Z'));
    await rebuild(db, options);
    expect(await rowsWith(titleId)).toEqual(['for-alex-movie']);
  });

  it('leaves a title only Sam watched to Alex, who would watch it', async () => {
    const titleId = await firstShared();
    await watch(titleId);
    await writeManualAudience(db, titleId, [await viewerId('sam')]);
    await db.insert(titleOpinions).values({ titleId, viewerId: await viewerId('alex'), opinion: 'interested' });
    await rebuild(db, options);
    expect(await rowsWith(titleId)).toEqual(['for-alex-movie']);
  });

  it('takes a title marked on the Dismiss page, outside the library, out of every row', async () => {
    const titleId = await firstShared();
    await markSeenElsewhere(db, titleId, [await viewerId('alex')], new Date('2026-06-15T11:00:00Z'));
    await rebuild(db, options);
    expect(await rowsWith(titleId)).toEqual([]);
    expect((await latestRunItems(db))!.items.length).toBeGreaterThan(0);
  });

  it('records its job run with no counter', async () => {
    await withJobRun(db, 'rebuild', () => rebuild(db, options));
    expect(await db.select().from(jobRunCounts)).toEqual([]);
  });

  it('takes each taste percentile among the eligible titles alone, as the backtest does', async () => {
    // Closer to the seed than any candidate, and removed by the quality floor
    const poor = range(4, 'movie');
    await add(poor, 3, () => 0.01);
    await rebuild(db, options);
    const items = (await latestRunItems(db))!.items;
    const best = items.find((item) => item.titleId === pool.at(-1)!.imdbId)!;
    // The best title is in the shared row, whose entries carry the bonus (SPEC §6.5)
    expect(best.taste).toBeCloseTo(params.w_taste * (1 + params.shared_bonus), 10);
    for (const call of vi.mocked(viewerTaste).mock.calls) {
      const ids = [...call[2]];
      expect(ids).toHaveLength(pool.length);
      expect(ids).not.toContain(SEED);
    }
  });

  it('keeps the previous run when the engine throws', async () => {
    await rebuild(db, options);
    const before = await latestRun(db, 'for-us-movie');
    vi.mocked(viewerTaste).mockImplementationOnce(() => {
      throw new Error('ranking failed');
    });
    await expect(rebuild(db, options)).rejects.toThrow('ranking failed');
    expect(await latestRun(db, 'for-us-movie')).toEqual(before);
    expect(await db.select().from(recommendationRuns)).toHaveLength(1);
  });

  it.each([
    ['no title is rated', () => db.delete(imdbRatings)],
    ['no title is embedded', () => db.delete(titleEmbeddings)],
  ])('fails, and keeps the previous run, when %s', async (_, lose) => {
    await rebuild(db, options);
    const before = await latestRun(db, 'for-us-movie');
    await lose();
    await expect(withJobRun(db, 'rebuild', () => rebuild(db, options))).rejects.toThrow('no title to place');
    expect(await latestRun(db, 'for-us-movie')).toEqual(before);
    expect(await db.select().from(recommendationRuns)).toHaveLength(1);
    expect(await db.select().from(jobRuns)).toMatchObject([{ outcome: 'failed' }]);
  });

  it('keeps the previous run when the write fails half way', async () => {
    await rebuild(db, options);
    const before = await latestRun(db, 'for-us-movie');
    await instanceDb().execute(sql`create function refuse_rank() returns trigger language plpgsql as
      $$ begin if new.rank = 20 then raise exception 'refused'; end if; return new; end $$`);
    await instanceDb().execute(sql`create trigger refuse_rank before insert on recommendation_items
      for each row execute function refuse_rank()`);
    try {
      await expect(rebuild(db, options)).rejects.toThrow();
    } finally {
      await instanceDb().execute(sql`drop function refuse_rank cascade`);
    }
    expect(await latestRun(db, 'for-us-movie')).toEqual(before);
    expect(await db.select().from(recommendationRuns)).toHaveLength(1);
  });

  it('writes the rows of three viewers, one of them with no history', async () => {
    await ensureViewers(db, { viewers: [alex, sam, { slug: 'kim', name: 'Kim' }] });
    const [first] = await db.select().from(viewers).where(sql`${viewers.slug} = 'alex'`);
    await writeManualAudience(db, SEED, [first!.id]);
    await rebuild(db, options);
    const rows = await rowsOf();
    for (const key of ['us', 'alex', 'sam', 'kim']) expect(rows.get(`for-${key}-movie`)!.length).toBeGreaterThan(0);
    const items = [...rows.values()].flat();
    expect(new Set(items.map((item) => item.titleId)).size).toBe(items.length);
    expect(rows.get('for-alex-movie')![0]!.reason).toBe(`Because you liked Name ${SEED}`);
    for (const key of ['sam', 'kim']) {
      expect(new Set(rows.get(`for-${key}-movie`)!.map((item) => item.reason))).toEqual(new Set(['Highly rated on IMDb']));
    }
  });

  it.each([
    ['on the watchlist and never played', { timesWatched: 0, flaggedWatched: 0 }, undefined],
    ['answered want to watch', { timesWatched: 1, flaggedWatched: 1 }, 'interested' as const],
  ])('names no title that is only %s', async (_, library, opinion) => {
    const other = { imdbId: 'tt9900002', type: 'movie' as const };
    await add([other], 8, () => 0);
    await watch(other.imdbId, library);
    if (opinion) {
      const household = await db.select().from(viewers);
      await db.insert(titleOpinions).values(household.map(({ id }) => ({ titleId: other.imdbId, viewerId: id, opinion })));
    }
    await rebuild(db, options);
    const items = (await latestRunItems(db))!.items;
    // Because You Watched says "watched", so it may name a title that was
    expect(items.filter((item) => item.rowId !== 'because' && item.reason.includes(other.imdbId))).toEqual([]);
    expect(items.some((item) => item.reason === `Because you liked Name ${SEED}`)).toBe(true);
  });

  describe('with the curator', () => {
    const enabled = { ...options, curator: { enabled: true, runtime: 'api' as const } };
    // The two closest to the seed, and one far down. Sam turns all three down, which keeps them from the shared rows
    // and leaves them to the picks made for Alex
    const [best, next, offTaste] = [pool[259]!, pool[258]!, pool[5]!];

    async function curatorRun(startedAt: string, status: 'succeeded' | 'failed', picked: typeof pool) {
      const [run] = await db
        .insert(curatorRuns)
        .values({ startedAt: new Date(startedAt), finishedAt: new Date(startedAt), status, failureReason: status === 'failed' ? 'short' : null, raw: '' })
        .returning();
      const [first] = await db.select().from(viewers).where(sql`${viewers.slug} = 'alex'`);
      await db.insert(curatorPicks).values(
        picked.map(({ imdbId, type }, index) => ({
          runId: run!.id,
          position: index + 1,
          title: imdbId,
          year: 2015,
          type,
          viewerId: first!.id,
          reason: `Sentence ${imdbId}`,
          titleId: imdbId,
          outcome: 'valid' as const,
        })),
      );
    }

    beforeEach(async () => {
      const [other] = await db.select().from(viewers).where(sql`${viewers.slug} = 'sam'`);
      await db.insert(titleOpinions).values(
        [best, next, offTaste].map(({ imdbId }) => ({ titleId: imdbId, viewerId: other!.id, opinion: 'not_interested' as const })),
      );
      await curatorRun('2026-06-14T06:30:00Z', 'succeeded', [best, next, offTaste]);
    });

    it('fills the picks row with the sentences and records the pick it leaves out as off taste', async () => {
      await rebuild(db, enabled);
      const row = (await rowsOf()).get('picks')!;
      expect(row.map((item) => item.titleId).toSorted()).toEqual([next.imdbId, best.imdbId]);
      for (const item of row) {
        expect(item.reason).toBe(`Sentence ${item.titleId}`);
        expect(item.curator).toBeGreaterThan(0);
      }
      expect((await latestRunItems(db))!.offTaste).toEqual([{ name: `Name ${offTaste.imdbId}` }]);
    });

    it('moves a pick to its viewer’s own row at the rebuild after another’s `never`, and back once that is taken back', async () => {
      const written = async () =>
        (await latestRunItems(db))!.items.map(({ rowId, rank, titleId, reason, score }) => ({ rowId, rank, titleId, reason, score }));
      await curatorRun('2026-06-07T06:30:00Z', 'succeeded', [pool[250]!]);
      await db.insert(keywords).values({ id: 7, name: 'heist' });
      await db.insert(titleKeywords).values({ titleId: best.imdbId, keywordId: 7 });
      await rebuild(db, enabled);
      const before = await written();
      expect(before.find(({ titleId }) => titleId === best.imdbId)!.rowId).toBe('picks');

      const [other] = await db.select().from(viewers).where(sql`${viewers.slug} = 'sam'`);
      const never = { viewerId: other!.id, concept: 'keyword-7' };
      await writeConceptTaste(db, { ...never, answer: 'never', answeredAt: new Date('2026-06-15T10:00:00Z') });
      await rebuild(db, enabled);
      const moved = (await written()).filter(({ titleId }) => titleId === best.imdbId);
      expect(moved).toMatchObject([{ rowId: `for-alex-${best.type}`, reason: `Sentence ${best.imdbId}` }]);
      expect(moved[0]!.rank).toBeLessThanOrEqual(params.explore_top_n);
      expect((await latestRun(db, 'picks')).map(({ titleId }) => titleId).toSorted()).toEqual([pool[250]!.imdbId, next.imdbId].toSorted());

      await deleteConceptTaste(db, never, new Date());
      await rebuild(db, enabled);
      expect(await written()).toEqual(before);
    });

    it('keeps the last successful run’s picks after a failed one', async () => {
      await rebuild(db, enabled);
      const before = (await latestRun(db, 'picks')).map((item) => item.titleId);
      await curatorRun('2026-06-15T06:30:00Z', 'failed', [pool[257]!]);
      await rebuild(db, enabled);
      expect((await latestRun(db, 'picks')).map((item) => item.titleId)).toEqual(before);
    });

    /** The title shown, and not opened, on ten days of June: by default those before the run of the 14th. */
    const rest = (titleId: string, from = 1) =>
      db.insert(impressions).values(
        Array.from({ length: params.cooldown_after_days }, (_, day) => ({
          titleId,
          rowId: 'for-alex-movie',
          position: 1,
          shownOn: `2026-06-${String(day + from).padStart(2, '0')}`,
        })),
      );
    const placedIds = async () => (await latestRunItems(db))!.items.map((item) => item.titleId);

    it('places a resting title the current run picks, until a newer successful run drops it', async () => {
      await rest(best.imdbId);
      await rebuild(db, enabled);
      expect((await latestRun(db, 'picks')).map((item) => item.titleId)).toContain(best.imdbId);
      await curatorRun('2026-06-15T06:00:00Z', 'failed', [next]);
      await rebuild(db, enabled);
      expect((await latestRun(db, 'picks')).map((item) => item.titleId)).toContain(best.imdbId);
      await curatorRun('2026-06-15T07:00:00Z', 'succeeded', [next]);
      await rebuild(db, enabled);
      expect(await placedIds()).not.toContain(best.imdbId);
    });

    it('counts the showings of a pick from the day of the run in the configured time zone', async () => {
      // The run of 14 June at 06:30 UTC started on the 13th there, so the tenth day shown is the 22nd
      await rest(best.imdbId, 13);
      await rebuild(db, { ...enabled, timezone: 'America/Los_Angeles', now: new Date('2026-06-23T12:00:00Z') });
      const picks = (await latestRun(db, 'picks')).map((item) => item.titleId);
      expect(picks).toContain(next.imdbId);
      expect(picks).not.toContain(best.imdbId);
    });

    it('writes no picks row with the curator disabled', async () => {
      await rebuild(db, options);
      expect((await rowsOf()).has('picks')).toBe(false);
      expect((await latestRunItems(db))!.offTaste).toEqual([]);
    });

    it('writes the other rows as with the curator enabled and no pick stored', async () => {
      const written = async () =>
        (await latestRunItems(db))!.items.map(({ rowId, rank, titleId, reason, score }) => ({
          rowId,
          rank,
          titleId,
          reason,
          score: score!.toFixed(9),
        }));
      // Stored picks, which a disabled curator must not read
      await rebuild(db, options);
      const disabled = await written();
      // The stored rows cannot be changed or deleted, but a truncate empties them
      await instanceDb().execute(sql`truncate curator_runs cascade`);
      await rebuild(db, enabled);
      expect(await written()).toEqual(disabled);
    });
  });
});
