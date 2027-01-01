import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useTestDb } from './test-db.js';
import { markSeenElsewhere, recentActions, undoSeenElsewhere } from './dismissals.js';
import { activeViewers, writeLabel } from './labels.js';
import { NOBODY } from './audiences.js';
import { writeOpinion, deleteOpinion } from './opinions.js';
import { addItems, addSource, answerOf, applyMarks, applyRatings, listSources, type ReadItem, removeSource, settleItem } from './outside.js';
import {
  externalWatches,
  outsideItems,
  outsideMarks,
  outsidePlays,
  outsideRatings,
  outsideSources,
  titleOpinions,
  titles,
} from './schema/index.js';
import { removeViewer } from './who.js';
import { ensureViewers } from './viewers.js';
import { instanceDb } from './index.js';

const db = useTestDb();

const FILM = 'tt9900001';
const SERIES = 'tt9900002';
const OTHER = 'tt9900003';
const day = (n: number) => new Date(Date.UTC(2025, 0, n));
let alex: number;
let sam: number;

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers(db, { viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }] });
  [alex, sam] = (await activeViewers(db)).map(({ id }) => id) as [number, number];
  await db.insert(titles).values([
    { imdbId: FILM, name: 'A Film', type: 'movie' },
    { imdbId: SERIES, name: 'A Series', type: 'series' },
    { imdbId: OTHER, name: 'Another Film', type: 'movie' },
  ]);
});

/** A source of the viewer whose items are matched by hand, as the job would. */
async function source(items: ReadItem[], viewerId = alex, ratings = true) {
  const id = await addSource(db, { kind: 'netflix_file', viewerId, name: 'a file', ratings }, items);
  for (const item of await db.select().from(outsideItems).where(eq(outsideItems.sourceId, id))) {
    await settleItem(db, item.id, item.imdbId);
  }
  return id;
}
const film = (over: Partial<ReadItem> = {}): ReadItem => ({ name: 'A Film', imdbId: FILM, ...over });
const played = (...days: number[]) => days.map((n) => ({ watchedAt: day(n) }));
const episodes = (...numbers: number[]) => numbers.map((n) => ({ season: 1, episode: n, watchedAt: day(n) }));
const series = (...numbers: number[]): ReadItem => ({ name: 'A Series', imdbId: SERIES, plays: episodes(...numbers) });
const rated = (rating: number, n: number) => ({ rating, ratedAt: day(n) });

const marks = () => db.select().from(externalWatches);
const markOf = async (titleId: string, viewerId = alex) =>
  (await db.select().from(externalWatches).where(and(eq(externalWatches.titleId, titleId), eq(externalWatches.viewerId, viewerId))))[0];
const answerTo = async (titleId: string, viewerId = alex) =>
  (await db.select().from(titleOpinions).where(and(eq(titleOpinions.titleId, titleId), eq(titleOpinions.viewerId, viewerId))))[0];
const said = (opinion: 'liked' | 'loved' | 'interested', at: Date, titleId = FILM) =>
  writeOpinion(db, { titleId, viewerId: alex, opinion, updatedAt: at, givenBy: null });

const fails = async (query: PromiseLike<unknown>, constraint: string) =>
  expect(Promise.resolve(query)).rejects.toMatchObject({ cause: { constraint } });

describe('the model', () => {
  const item = async () => {
    const id = await addSource(db, { kind: 'imdb_file', viewerId: alex, name: 'f' }, [film({ plays: played(1), rating: rated(8, 1) })]);
    const [made] = await db.select().from(outsideItems).where(eq(outsideItems.sourceId, id));
    return { id, itemId: made!.id };
  };

  it('holds matched to a title, and a title to matched', async () => {
    const { itemId } = await item();
    const set = (values: Partial<typeof outsideItems.$inferInsert>) =>
      db.update(outsideItems).set(values).where(eq(outsideItems.id, itemId));
    await set({ outcome: 'matched', titleId: FILM });
    await set({ outcome: 'unmatched', titleId: null });
    await fails(set({ outcome: 'matched' }), 'outside_items_matched_check');
    await fails(set({ outcome: 'waiting', titleId: FILM }), 'outside_items_matched_check');
  });

  it('takes a season with an episode or neither, and no play twice', async () => {
    const { itemId } = await item();
    await db.insert(outsidePlays).values({ itemId, season: 1, episode: 1, watchedAt: day(2) });
    await fails(db.insert(outsidePlays).values({ itemId, season: 1, watchedAt: day(2) }), 'outside_plays_episode_check');
    await fails(db.insert(outsidePlays).values({ itemId, episode: 1, watchedAt: day(2) }), 'outside_plays_episode_check');
    await fails(db.insert(outsidePlays).values({ itemId, watchedAt: day(1) }), 'outside_plays_unique');
  });

  it('takes a rating of 1 to 10', async () => {
    const { itemId } = await item();
    const rate = (rating: number) => db.update(outsideRatings).set({ rating }).where(eq(outsideRatings.itemId, itemId));
    await rate(10);
    await fails(rate(11), 'outside_ratings_rating_check');
    await fails(rate(0), 'outside_ratings_rating_check');
  });

  it('takes a source’s mark that is not of the Dismiss page', async () => {
    const { id } = await item();
    await db.insert(externalWatches).values({ titleId: FILM, viewerId: alex, outsideSourceId: id });
    await db.insert(externalWatches).values({ titleId: FILM, viewerId: sam, fromDismiss: true });
    await fails(
      db.insert(externalWatches).values({ titleId: OTHER, viewerId: alex, outsideSourceId: id, fromDismiss: true }),
      'external_watches_source_check',
    );
  });

  it('holds one item a title as the source tells it apart', async () => {
    const id = await addSource(db, { kind: 'trakt', viewerId: alex, name: 'f' }, []);
    const items: ReadItem[] = [
      { name: 'x', imdbId: FILM },
      { name: 'x', tmdbId: 5, type: 'movie' },
      { name: 'x', tmdbId: 5, type: 'series' },
      { name: 'x' },
      { name: 'x', year: 2001 },
      { name: 'x', type: 'movie' },
    ];
    await db.transaction((tx) => addItems(tx, id, items.map((one) => ({ ...one, plays: played(1) }))));
    await db.transaction((tx) => addItems(tx, id, items.map((one) => ({ ...one, plays: played(1) }))));
    expect(await db.$count(outsideItems)).toBe(6);
    expect(await db.$count(outsidePlays)).toBe(6);
  });

  it('says nothing of what was read in an error', async () => {
    const wrong = addSource(db, { kind: 'imdb_file', viewerId: alex, name: 'f' }, [film({ rating: { rating: 5, ratedAt: new Date('0000-01-01') } })]);
    await expect(wrong).rejects.toThrow('What was read could not be stored (22008)');
    expect(await db.$count(outsideSources)).toBe(0);
  });

  it('leaves nothing of a deleted source, its marks among it', async () => {
    const id = await source([film({ plays: played(1), rating: rated(8, 1) })]);
    await db.insert(externalWatches).values({ titleId: OTHER, viewerId: alex });
    expect(await applyMarks(db)).toBe(1);
    await db.delete(outsideSources).where(eq(outsideSources.id, id));
    for (const table of [outsideItems, outsidePlays, outsideRatings, outsideMarks]) expect(await db.$count(table)).toBe(0);
    expect((await marks()).map((mark) => mark.titleId)).toEqual([OTHER]);
  });
});

describe('a feed and what it answered', () => {
  it('is one for a viewer and a member, however the name is written, and another kind may share the name', async () => {
    const feed = { kind: 'letterboxd_feed' as const, viewerId: alex, name: 'Quill' };
    await db.insert(outsideSources).values(feed);
    await fails(db.insert(outsideSources).values({ ...feed, name: 'quill' }), 'outside_sources_feed_unique');
    await db.insert(outsideSources).values({ ...feed, kind: 'letterboxd_file' });
  });

  it('is noted whole or not at all', async () => {
    await fails(
      db.insert(outsideSources).values({ kind: 'letterboxd_feed', viewerId: alex, name: 'q', refusedStatus: 403 }),
      'outside_sources_refused_check',
    );
  });
});

describe('marks', () => {
  it('writes one for a film by one play, dated by the latest, and nothing the second time', async () => {
    const id = await source([film({ plays: played(3, 5) })]);
    expect(await applyMarks(db)).toBe(1);
    expect(await markOf(FILM)).toMatchObject({ createdAt: day(5), fromDismiss: false, outsideSourceId: id });
    expect(await applyMarks(db)).toBe(0);
  });

  it('writes one for a series by three different episodes, not two, nor one three times', async () => {
    const id = await source([series(1, 2)]);
    await db.transaction((tx) => addItems(tx, id, [{ name: 'A Series', imdbId: SERIES, plays: [{ season: 1, episode: 1, watchedAt: day(9) }] }]));
    expect(await applyMarks(db)).toBe(0);
    await db.transaction((tx) => addItems(tx, id, [series(3)]));
    expect(await applyMarks(db)).toBe(1);
    expect((await markOf(SERIES))!.createdAt).toEqual(day(9));
  });

  it('moves the date with a later play while the source owns the mark, and not once a person saved it', async () => {
    const id = await source([film({ plays: played(1) })]);
    await applyMarks(db);
    await db.transaction((tx) => addItems(tx, id, [film({ plays: played(7) })]));
    expect(await applyMarks(db)).toBe(1);
    expect((await markOf(FILM))!.createdAt).toEqual(day(7));

    await writeLabel(db, FILM, [alex], [alex]);
    expect(await markOf(FILM)).toMatchObject({ outsideSourceId: null });
    const saved = (await markOf(FILM))!.createdAt;
    await db.transaction((tx) => addItems(tx, id, [film({ plays: played(20) })]));
    expect(await applyMarks(db)).toBe(0);
    expect((await markOf(FILM))!.createdAt).toEqual(saved);
  });

  it('leaves a mark that is there, a person’s or another source’s', async () => {
    await db.insert(externalWatches).values({ titleId: FILM, viewerId: alex, createdAt: day(1) });
    await source([film({ plays: played(9) })]);
    expect(await applyMarks(db)).toBe(0);
    expect(await markOf(FILM)).toMatchObject({ createdAt: day(1), outsideSourceId: null });
  });

  it('is not written again after “I didn’t watch this”', async () => {
    await source([film({ plays: played(1) })]);
    await applyMarks(db);
    await removeViewer(db, FILM, alex, [sam], new Date());
    expect(await markOf(FILM)).toBeUndefined();
    expect(await applyMarks(db)).toBe(0);
    expect(await markOf(FILM)).toBeUndefined();
  });

  it('comes back with the undo of “I didn’t watch this”, the source’s still', async () => {
    const id = await source([film({ plays: played(1) })]);
    await applyMarks(db);
    const { undo } = await removeViewer(db, FILM, alex, [sam], new Date());
    await undo!();
    expect(await markOf(FILM)).toMatchObject({ outsideSourceId: id });
  });

  it('is not undone into being once its source is removed', async () => {
    const id = await source([film({ plays: played(1) })]);
    await applyMarks(db);
    const { undo } = await removeViewer(db, FILM, alex, [sam], new Date());
    await removeSource(db, alex, id);
    await undo!();
    expect(await markOf(FILM)).toBeUndefined();
  });

  it('nor is the answer that the source wrote, while a person’s own comes back', async () => {
    const id = await source([film({ rating: rated(9, 4) }), { name: 'Another Film', imdbId: OTHER }]);
    await applyRatings(db);
    await writeOpinion(db, { titleId: OTHER, viewerId: alex, opinion: 'liked', updatedAt: day(3), givenBy: null });
    const undos = [await removeViewer(db, FILM, alex, [sam], new Date()), await removeViewer(db, OTHER, alex, [sam], new Date())];
    await removeSource(db, alex, id);
    for (const { undo } of undos) await undo!();
    expect(await answerTo(FILM)).toBeUndefined();
    expect(await answerTo(OTHER)).toMatchObject({ opinion: 'liked', updatedAt: day(3) });
  });

  it('goes when the household says nobody watched it, and stays gone', async () => {
    await source([film({ plays: played(1) })]);
    await applyMarks(db);
    await writeLabel(db, FILM, NOBODY, []);
    expect(await markOf(FILM)).toBeUndefined();
    expect(await applyMarks(db)).toBe(0);
  });

  it('is not brought back by the same history added again', async () => {
    await source([film({ plays: played(1) })]);
    await applyMarks(db);
    await removeViewer(db, FILM, alex, [sam], new Date());
    await source([film({ plays: played(1) })]);
    expect(await applyMarks(db)).toBe(0);
    expect(await markOf(FILM)).toBeUndefined();
    // Sam's is Sam's own
    await source([film({ plays: played(1) })], sam);
    expect(await applyMarks(db)).toBe(1);
  });

  it('is not among the recent actions of the Dismiss page', async () => {
    await source([film({ plays: played(1) })]);
    await applyMarks(db);
    expect(await recentActions(db, 10)).toEqual([]);
  });

  it('becomes a person’s with “Seen elsewhere”, whose undo leaves it', async () => {
    const id = await source([film({ plays: played(1) })]);
    await applyMarks(db);
    await markSeenElsewhere(db, FILM, [alex], day(10));
    expect(await markOf(FILM)).toMatchObject({ outsideSourceId: null, fromDismiss: false, createdAt: day(1) });
    await undoSeenElsewhere(db, FILM, day(10));
    await removeSource(db, alex, id);
    expect(await markOf(FILM)).toBeDefined();
  });
});

describe('ratings', () => {
  it('reads each rating out of ten as an answer, never all-time favourite', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(answerOf)).toEqual([
      'disliked', 'disliked', 'disliked', 'disliked', 'fine', 'fine', 'liked', 'liked', 'loved', 'loved',
    ]);
  });

  it('writes the answer with the date it was given, once', async () => {
    await source([film({ rating: rated(9, 4) })]);
    expect(await applyRatings(db)).toBe(1);
    expect(await answerTo(FILM)).toMatchObject({ opinion: 'loved', createdAt: day(4), updatedAt: day(4), confirmedAt: day(4), givenBy: null });
    expect(await applyRatings(db)).toBe(0);
  });

  it('takes none from a source whose ratings are not wanted', async () => {
    await source([film({ rating: rated(9, 4) })], alex, false);
    expect(await applyRatings(db)).toBe(0);
    expect(await answerTo(FILM)).toBeUndefined();
  });

  it('leaves a later answer of the viewer, and does not try again', async () => {
    await said('liked', day(10));
    await source([film({ rating: rated(2, 4) })]);
    expect(await applyRatings(db)).toBe(0);
    expect(await answerTo(FILM)).toMatchObject({ opinion: 'liked', updatedAt: day(10) });
    expect((await db.select().from(outsideRatings))[0]!.appliedAt).toEqual(day(4));
    // Also once their answer is gone
    await deleteOpinion(db, { titleId: FILM, viewerId: alex }, new Date());
    expect(await applyRatings(db)).toBe(0);
    expect(await answerTo(FILM)).toBeUndefined();
  });

  it('replaces an older answer of the viewer', async () => {
    await said('liked', day(1));
    await source([film({ rating: rated(2, 4) })]);
    expect(await applyRatings(db)).toBe(1);
    expect((await answerTo(FILM))!.opinion).toBe('disliked');
  });

  it('applies again a rating that changed at its source', async () => {
    const id = await source([film({ rating: rated(9, 4) })]);
    await applyRatings(db);
    await db.transaction((tx) => addItems(tx, id, [film({ rating: rated(5, 8) })]));
    expect(await applyRatings(db)).toBe(1);
    expect(await answerTo(FILM)).toMatchObject({ opinion: 'fine', updatedAt: day(8) });
  });

  it('does not write again an answer the viewer deleted, also when the same ratings are added again', async () => {
    await source([film({ rating: rated(9, 4) })]);
    await applyRatings(db);
    await deleteOpinion(db, { titleId: FILM, viewerId: alex }, new Date());
    expect(await applyRatings(db)).toBe(0);
    await source([film({ rating: rated(9, 4) })]);
    expect(await applyRatings(db)).toBe(0);
    expect(await answerTo(FILM)).toBeUndefined();
  });
});

describe('removing a source', () => {
  it('takes its marks and the answers nobody changed, and nothing else', async () => {
    const gone = await source([
      film({ plays: played(1), rating: rated(9, 2) }),
      { name: 'Another Film', imdbId: OTHER, rating: rated(3, 2) },
      series(1, 2, 3),
    ]);
    const kept = await source([{ name: 'Sam’s', imdbId: FILM, plays: played(1), rating: rated(8, 2) }], sam);
    await db.insert(externalWatches).values({ titleId: OTHER, viewerId: alex });
    await applyMarks(db);
    await applyRatings(db);
    await writeOpinion(db, { titleId: OTHER, viewerId: alex, opinion: 'liked', updatedAt: day(20), givenBy: null });

    expect(await removeSource(db, sam, gone)).toBe(false);
    expect(await removeSource(db, alex, gone)).toBe(true);
    expect(await answerTo(FILM)).toBeUndefined();
    expect(await answerTo(OTHER)).toMatchObject({ opinion: 'liked', updatedAt: day(20) });
    expect((await marks()).map(({ titleId, viewerId }) => [titleId, viewerId])).toEqual(
      expect.arrayContaining([
        [OTHER, alex],
        [FILM, sam],
      ]),
    );
    expect(await marks()).toHaveLength(2);
    expect(await answerTo(FILM, sam)).toMatchObject({ opinion: 'liked' });
    expect((await db.select().from(outsideSources)).map(({ id }) => id)).toEqual([kept]);
  });

  it('leaves a title that another source also saw to that one, unless the viewer took the mark back', async () => {
    const first = await source([film({ plays: played(1) }), series(1, 2, 3)]);
    const second = await source([film({ plays: played(2) }), series(1, 2, 3)]);
    await applyMarks(db);
    await removeViewer(db, SERIES, alex, [sam], new Date());
    await removeSource(db, alex, first);
    expect(await applyMarks(db)).toBe(1);
    expect(await marks()).toMatchObject([{ titleId: FILM, outsideSourceId: second, createdAt: day(2) }]);
  });

  it.each([
    ['marks', applyMarks],
    ['answers', applyRatings],
  ])('while the job writes leaves no %s behind', async (_, apply) => {
    const id = await source([film({ plays: played(1), rating: rated(9, 2) })]);
    let applied!: Promise<number>;
    await db.transaction(async (tx) => {
      await tx.select().from(outsideSources).where(eq(outsideSources.id, id)).for('update');
      applied = apply(db);
      // The job has read what waits by the time it stands behind the lock
      await vi.waitFor(async () => {
        const { rows } = await instanceDb().execute(sql`select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`);
        expect(rows).toHaveLength(1);
      }, 5_000);
      await tx.delete(outsideSources).where(eq(outsideSources.id, id));
    });
    expect(await applied).toBe(0);
    expect([await marks(), await answerTo(FILM)]).toEqual([[], undefined]);
  });

  it('keeps an answer that another source of the viewer holds too', async () => {
    const first = await source([film({ rating: rated(9, 2) })]);
    const second = await source([film({ rating: rated(9, 2) })]);
    await applyRatings(db);
    await removeSource(db, alex, first);
    expect((await answerTo(FILM))!.opinion).toBe('loved');
    await removeSource(db, alex, second);
    expect(await answerTo(FILM)).toBeUndefined();
  });

  it('tells the titles of two sources that are the same by id, by match and by name', async () => {
    const both: ReadItem[] = [{ name: 'x', imdbId: OTHER }, { name: 'x', tmdbId: 5, type: 'movie' }, { name: 'y', year: 2001 }];
    await source([...both, { name: 'z', tmdbId: 6, type: 'movie' }, { name: 'w', year: 2001 }]);
    await source([...both, { name: 'z', tmdbId: 6, type: 'series' }, { name: 'w', year: 2002 }]);
    await source(both, sam);
    expect((await listSources(db, alex)).map(({ elsewhere }) => elsewhere)).toEqual([3, 3]);
    expect((await listSources(db, sam)).map(({ elsewhere }) => elsewhere)).toEqual([0]);
  });

  it('counts what became of each source’s titles', async () => {
    await source([film({ plays: played(1), rating: rated(9, 2) })]);
    await source([film({ rating: rated(9, 2) }), { name: 'Nowhere' }]);
    await applyMarks(db);
    await applyRatings(db);
    const [second, first] = await listSources(db, alex);
    expect(first).toMatchObject({ matched: 1, unmatched: 0, waiting: 0, marks: 1, ratingsTaken: 1, elsewhere: 1 });
    expect(second).toMatchObject({ matched: 1, unmatched: 1, marks: 0, ratingsTaken: 1, elsewhere: 1 });
    expect(await listSources(db, sam)).toEqual([]);
  });
});
