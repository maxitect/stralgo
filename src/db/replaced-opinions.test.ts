import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { planMarks } from '../jobs/mark-watched.js';
import { planLikes } from '../jobs/send-likes.js';
import { NOBODY } from './audiences.js';
import { activeViewers, writeLabel } from './labels.js';
import { deleteOpinion, writeOpinion } from './opinions.js';
import { addItems, addSource, applyMarks, applyRatings, type ReadItem, removeSource, settleItem } from './outside.js';
import { externalWatches, outsideItems, outsideReplacedOpinions, titleOpinions, titles, users } from './schema/index.js';
import { useTestDb } from './test-db.js';
import { ensureViewers } from './viewers.js';
import { removeSourceMark, removeViewer } from './who.js';

const db = useTestDb();

const FILM = 'tt9900001';
const day = (n: number) => new Date(Date.UTC(2025, 0, n));
let alex: number;
let sam: number;

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers(db, { viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }] });
  [alex, sam] = (await activeViewers(db)).map(({ id }) => id) as [number, number];
  await db.insert(titles).values({ imdbId: FILM, name: 'A Film', type: 'movie' });
});

const film = (rating?: number, n = 1): ReadItem => ({
  name: 'A Film',
  imdbId: FILM,
  plays: [{ watchedAt: day(n) }],
  rating: rating === undefined ? undefined : { rating, ratedAt: day(n) },
});

/** A source of the viewer, matched by hand and applied, as the job would. */
async function source(rating?: number, n = 1, viewerId = alex) {
  const id = await addSource(db, { kind: 'netflix_file', viewerId, name: 'an account' }, [film(rating, n)]);
  for (const item of await db.select().from(outsideItems).where(eq(outsideItems.sourceId, id))) await settleItem(db, item.id, item.imdbId);
  await run();
  return id;
}
const run = async () => {
  await applyMarks(db);
  await applyRatings(db);
};
const changes = async (sourceId: number, rating: number, n: number) => {
  await db.transaction((tx) => addItems(tx, sourceId, [film(rating, n)]));
  await run();
};

const answer = async (viewerId = alex) =>
  (await db.select().from(titleOpinions).where(and(eq(titleOpinions.titleId, FILM), eq(titleOpinions.viewerId, viewerId))))[0];
const said = (opinion: 'liked' | 'fine' | 'interested', n: number, viewerId = alex) =>
  writeOpinion(db, { titleId: FILM, viewerId, opinion, updatedAt: day(n), givenBy: null });
const marks = async () => (await db.select().from(externalWatches)).map(({ viewerId, outsideSourceId }) => ({ viewerId, outsideSourceId }));

describe('what a rating replaced', () => {
  it('comes back with the removal, dates and all, and so does who gave it', async () => {
    const [admin] = await db.insert(users).values({ id: 'admin', name: 'admin', email: 'a@example.com', emailVerified: false, username: 'admin' }).returning();
    await writeOpinion(db, { titleId: FILM, viewerId: alex, opinion: 'liked', updatedAt: day(2), confirmedAt: null, givenBy: admin!.id });
    const before = await answer();
    const id = await source(2, 5);
    expect((await answer())!.opinion).toBe('disliked');
    await removeSource(db, alex, id);
    expect(await answer()).toEqual(before);
    expect(await db.$count(outsideReplacedOpinions)).toBe(0);
  });

  it('records nothing where nothing was replaced, nor where a later answer stood', async () => {
    await source(8, 3);
    await said('liked', 9, sam);
    await source(2, 4, sam);
    expect(await db.$count(outsideReplacedOpinions)).toBe(0);
  });

  it.each([
    ['changed', () => said('fine', 20)],
    ['deleted', () => deleteOpinion(db, { titleId: FILM, viewerId: alex }, new Date())],
  ])('does not come back over an answer the viewer %s since', async (_, act) => {
    await said('liked', 2);
    const id = await source(2, 5);
    await act();
    const left = await answer();
    await removeSource(db, alex, id);
    expect(await answer()).toEqual(left);
  });

  it('is kept when the rating changes at its source and is applied again', async () => {
    await said('liked', 2);
    const before = await answer();
    const id = await source(2, 5);
    await changes(id, 10, 8);
    await changes(id, 5, 9);
    expect((await answer())!.opinion).toBe('fine');
    await removeSource(db, alex, id);
    expect(await answer()).toEqual(before);
  });

  it.each([
    ['the first first', [0, 1]],
    ['the second first', [1, 0]],
  ])('two sources removed, %s, end where the viewer was before both', async (_, order) => {
    for (const person of [true, false]) {
      await db.delete(titleOpinions);
      if (person) await said('liked', 2);
      const before = await answer();
      const ids = [await source(2, 5), await source(9, 8)];
      for (const which of order) await removeSource(db, alex, ids[which]!);
      expect(await answer()).toEqual(before);
    }
  });

  it('is another source’s answer while that source is there', async () => {
    await said('liked', 2);
    await source(2, 5);
    const second = await source(9, 8);
    await removeSource(db, alex, second);
    expect(await answer()).toMatchObject({ opinion: 'disliked', updatedAt: day(5) });
  });

  it('follows a rating of the source it came from that changes later', async () => {
    await said('liked', 2);
    const before = await answer();
    const first = await source(2, 5);
    const second = await source(9, 8);
    await changes(first, 5, 6);
    await removeSource(db, alex, second);
    expect(await answer()).toMatchObject({ opinion: 'fine', updatedAt: day(6) });
    await removeSource(db, alex, first);
    expect(await answer()).toEqual(before);
  });

  it.each([
    ['the first first', [0, 1]],
    ['the second first', [1, 0]],
  ])('two sources that take turns, %s removed, end at the first answer', async (_, order) => {
    await said('liked', 2);
    const before = await answer();
    const ids = [await source(2, 5), await source(9, 8)];
    await changes(ids[0]!, 5, 9);
    await changes(ids[1]!, 7, 10);
    for (const which of order) await removeSource(db, alex, ids[which]!);
    expect(await answer()).toEqual(before);
  });

  // Two sources that saw one title: the answer is held by both, and the one that goes hands on what it replaced
  it.each([
    ['the writer first', [0, 1]],
    ['the other first', [1, 0]],
  ])('the same rating in two sources, %s removed, ends at the first answer', async (_, order) => {
    await said('liked', 2);
    const before = await answer();
    const ids = [await source(9, 5), await source(9, 5)];
    await removeSource(db, alex, ids[order[0]!]!);
    expect((await answer())!.opinion).toBe('loved');
    await removeSource(db, alex, ids[order[1]!]!);
    expect(await answer()).toEqual(before);
  });

  it.each([
    ['removes the source that wrote', 0],
    ['removes the source underneath', 1],
  ])('a removal while the job applies another source’s rating %s', async (_, gone) => {
    await said('liked', 2);
    const before = await answer();
    const first = await source(2, 5);
    const second = await addSource(db, { kind: 'netflix_file', viewerId: alex, name: 'b' }, [film(9, 8)]);
    for (const item of await db.select().from(outsideItems).where(eq(outsideItems.sourceId, second))) await settleItem(db, item.id, item.imdbId);
    const ids = [second, first];
    await Promise.all([applyRatings(db), removeSource(db, alex, ids[gone]!)]);
    await removeSource(db, alex, ids[1 - gone]!);
    expect(await answer()).toEqual(before);
    expect(await db.$count(outsideReplacedOpinions)).toBe(0);
  });

  it('is not lost to a third rating over two of the same day', async () => {
    await said('liked', 2);
    const before = await answer();
    const ids = [await source(10, 3), await source(4, 3), await source(9, 4)];
    for (const id of ids) await removeSource(db, alex, id);
    expect(await answer()).toEqual(before);
  });

  it('is not lost when a rating changes over an answer of a day another source shares', async () => {
    await said('liked', 2);
    const before = await answer();
    const ids = [await source(3, 4), await source(3, 4)];
    await changes(ids[0]!, 6, 5);
    for (const id of ids) await removeSource(db, alex, id);
    expect(await answer()).toEqual(before);
  });

  it('keeps what was not its own when only the value changes', async () => {
    await said('liked', 2);
    const before = await answer();
    const id = await source(9, 5);
    await changes(id, 2, 5);
    expect(await answer()).toMatchObject({ opinion: 'disliked', updatedAt: day(5) });
    await removeSource(db, alex, id);
    expect(await answer()).toEqual(before);
  });

  it('leaves what stralgo would send to Stremio as it was', async () => {
    await said('liked', 2);
    await db.insert(externalWatches).values({ titleId: FILM, viewerId: sam, createdAt: day(1) });
    const plans = async () => [await planLikes(db), await planMarks(db, undefined, true)];
    const before = await plans();
    await removeSource(db, alex, await source(2, 5));
    expect(await plans()).toEqual(before);
  });

  it('keeps a person’s answer from being marked as a source’s', async () => {
    await source(8, 1);
    const [item] = await db.select().from(outsideItems);
    const row = { itemId: item!.id, opinion: 'liked' as const, createdAt: day(1), updatedAt: day(1) };
    const insert = (values: Partial<typeof outsideReplacedOpinions.$inferInsert>) =>
      db.insert(outsideReplacedOpinions).values({ ...row, ...values });
    await expect(insert({ fromItemId: item!.id })).rejects.toMatchObject({ cause: { constraint: 'outside_replaced_opinions_from_check' } });
    await expect(insert({ confirmedAt: day(0) })).rejects.toMatchObject({ cause: { constraint: 'outside_replaced_opinions_confirmed_check' } });
    await insert({});
  });
});

describe('a source’s mark taken back', () => {
  it('goes with the answer the same source wrote, and another viewer’s stays', async () => {
    const id = await source(9, 4);
    const other = await source(9, 4, sam);
    await removeSourceMark(db, FILM, alex);
    expect(await marks()).toEqual([{ viewerId: sam, outsideSourceId: other }]);
    expect(await answer()).toBeUndefined();
    expect(await answer(sam)).toBeDefined();
    await run();
    expect(await marks()).toHaveLength(1);
    expect(await answer()).toBeUndefined();
    expect(id).toBeDefined();
  });

  it('leaves an answer a person gave, and gives back one that was replaced', async () => {
    await said('interested', 2);
    const wish = await answer();
    await source(9, 4);
    const { undo } = await removeSourceMark(db, FILM, alex);
    expect(await answer()).toEqual(wish);
    await undo!();
    expect(await answer()).toMatchObject({ opinion: 'loved', updatedAt: day(4) });
    await removeSourceMark(db, FILM, alex);
    await said('liked', 20);
    await run();
    expect(await answer()).toMatchObject({ opinion: 'liked', updatedAt: day(20) });
  });

  it('does not bring back another source’s answer under it', async () => {
    await source(2, 3);
    const second = await source(9, 4);
    // The mark is the first source's, the answer the second's
    await removeSourceMark(db, FILM, alex);
    expect(await answer()).toMatchObject({ opinion: 'loved' });
    expect(second).toBeDefined();
  });

  it('is restored by the undo with its answer, and not once the source is removed', async () => {
    const id = await source(9, 4);
    const before = await answer();
    const first = await removeSourceMark(db, FILM, alex);
    await first.undo!();
    expect(await marks()).toEqual([{ viewerId: alex, outsideSourceId: id }]);
    expect(await answer()).toEqual(before);

    const again = await removeSourceMark(db, FILM, alex);
    await removeSource(db, alex, id);
    await again.undo!();
    expect(await marks()).toEqual([]);
    expect(await answer()).toBeUndefined();
  });

  it('takes nothing where the mark is a person’s', async () => {
    await db.insert(externalWatches).values({ titleId: FILM, viewerId: alex });
    expect(await removeSourceMark(db, FILM, alex)).toEqual({});
    expect(await marks()).toHaveLength(1);
  });
});

describe('the Label page’s save', () => {
  it('leaves the source’s mark of a viewer it does not name', async () => {
    const id = await source(undefined, 1, sam);
    await writeLabel(db, FILM, [alex], [alex]);
    expect(await marks()).toEqual(
      expect.arrayContaining([
        { viewerId: sam, outsideSourceId: id },
        { viewerId: alex, outsideSourceId: null },
      ]),
    );
    await writeLabel(db, FILM, [alex], []);
    expect(await marks()).toEqual([{ viewerId: sam, outsideSourceId: id }]);
  });

  it('takes it from a viewer it names with the box unticked, for good', async () => {
    await source(undefined, 1, sam);
    await writeLabel(db, FILM, [sam], []);
    await run();
    expect(await marks()).toEqual([]);
  });

  it('makes it the person’s with the box ticked', async () => {
    await source(undefined, 1, sam);
    await writeLabel(db, FILM, [alex, sam], [alex, sam]);
    expect((await marks()).map(({ outsideSourceId }) => outsideSourceId)).toEqual([null, null]);
  });

  it('takes every mark when nobody watched it', async () => {
    await source(undefined, 1, sam);
    await writeLabel(db, FILM, NOBODY, []);
    expect(await marks()).toEqual([]);
  });
});

describe('a rating whose value changed on the same date (SPEC §4.7)', () => {
  const written = () => applyRatings(db);
  const restored = (sourceId: number, rating: number, n = 4) => db.transaction((tx) => addItems(tx, sourceId, [film(rating, n)]));

  it('replaces the answer the source wrote, once', async () => {
    const id = await source(9, 4);
    await restored(id, 2);
    expect(await written()).toBe(1);
    expect(await answer()).toMatchObject({ opinion: 'disliked', createdAt: day(4), updatedAt: day(4), confirmedAt: day(4) });
    await restored(id, 2);
    expect(await written()).toBe(0);
  });

  it('writes nothing where the answer is the same', async () => {
    const id = await source(9, 4);
    const before = await answer();
    await restored(id, 10);
    expect(await written()).toBe(0);
    expect(await answer()).toEqual(before);
  });

  it.each([
    ['given', () => said('fine', 20), 'fine'],
    ['deleted', () => deleteOpinion(db, { titleId: FILM, viewerId: alex }, new Date()), undefined],
    ['looked at and kept', () => writeOpinion(db, { titleId: FILM, viewerId: alex, opinion: 'loved', updatedAt: day(20), givenBy: null }, true), 'loved'],
  ])('leaves a person’s word where they have %s an answer since', async (_, act, left) => {
    const id = await source(9, 4);
    await act();
    const before = await answer();
    await restored(id, 2);
    expect(await written()).toBe(0);
    expect(await answer()).toEqual(before);
    expect(before?.opinion).toBe(left);
    expect(await written()).toBe(0);
  });

  it('leaves a later answer that stood in its way, and one since taken back', async () => {
    await said('liked', 10);
    const id = await source(9, 4);
    await restored(id, 2);
    expect(await written()).toBe(0);
    await deleteOpinion(db, { titleId: FILM, viewerId: alex }, new Date());
    await restored(id, 3);
    expect(await written()).toBe(0);
    expect(await answer()).toBeUndefined();
  });

  it('leaves what another source of the same day wrote', async () => {
    await said('liked', 2);
    await source(9, 4);
    const second = await source(9, 4);
    await restored(second, 2);
    expect(await written()).toBe(0);
    expect((await answer())!.opinion).toBe('loved');
  });

  // A film logged twice, whose later log is no longer in the feed
  it('leaves out a rating of an earlier date, whatever its value', async () => {
    const id = await source(9, 4);
    const before = await answer();
    await restored(id, 2, 3);
    expect(await written()).toBe(0);
    expect(await answer()).toEqual(before);
    await restored(id, 5);
    expect(await written()).toBe(1);
    expect(await answer()).toMatchObject({ opinion: 'fine', updatedAt: day(4) });
  });
});

describe('a person’s word through longer histories', () => {

  it('is the later one, where two sources wrote over it on one day', async () => {
    await said('liked', 2);
    const first = await source(2, 3);
    await said('fine', 4);
    const last = await answer();
    const second = await source(9, 6);
    await changes(first, 9, 6);
    await removeSource(db, alex, second);
    await removeSource(db, alex, first);
    expect(await answer()).toEqual(last);
  });

  it('stays deleted, where two sources wrote after that on one day', async () => {
    await said('liked', 2);
    const first = await source(2, 3);
    await deleteOpinion(db, { titleId: FILM, viewerId: alex }, new Date());
    const second = await source(9, 6);
    await changes(first, 9, 6);
    await removeSource(db, alex, first);
    await removeSource(db, alex, second);
    expect(await answer()).toBeUndefined();
  });

  it('comes back from under two sources when the mark is taken back', async () => {
    await said('interested', 2);
    const wish = await answer();
    // The mark is the first source's, whose rating comes last
    const first = await source(undefined, 1);
    const second = await source(2, 3);
    await changes(first, 9, 4);
    const { undo } = await removeSourceMark(db, FILM, alex);
    expect(await answer()).toEqual(wish);
    await undo!();
    expect(await answer()).toMatchObject({ opinion: 'loved', updatedAt: day(4) });
    await removeSource(db, alex, first);
    expect(await answer()).toMatchObject({ opinion: 'disliked', updatedAt: day(3) });
    await removeSource(db, alex, second);
    expect(await answer()).toEqual(wish);
  });

  it('comes back where the source of the mark is not the one that recorded it', async () => {
    await said('interested', 2);
    const wish = await answer();
    const first = await source(undefined, 1);
    const second = await source(9, 4);
    await changes(first, 9, 4);
    const { undo } = await removeSourceMark(db, FILM, alex);
    expect(await answer()).toEqual(wish);
    // The one that recorded it goes before the undo
    await removeSource(db, alex, second);
    await undo!();
    expect(await answer()).toMatchObject({ opinion: 'loved' });
    await removeSource(db, alex, first);
    expect(await answer()).toEqual(wish);
  });

  it('stays deleted through the undo of a mark taken back', async () => {
    await said('interested', 2);
    const id = await source(9, 4);
    const { undo } = await removeSourceMark(db, FILM, alex);
    await deleteOpinion(db, { titleId: FILM, viewerId: alex }, new Date());
    await undo!();
    expect(await answer()).toMatchObject({ opinion: 'loved' });
    await removeSource(db, alex, id);
    expect(await answer()).toBeUndefined();
  });

  it.each([1, 2])('comes back with the undo for a played title, once its %i sources are removed', async (count) => {
    await said('liked', 2);
    const before = await answer();
    const ids = [await source(9, 4)];
    if (count > 1) ids.push(await source(9, 4));
    const { undo } = await removeViewer(db, FILM, alex, [sam], new Date());
    expect(await answer()).toBeUndefined();
    await removeSource(db, alex, ids[0]!);
    await undo!();
    if (count > 1) {
      expect(await answer()).toMatchObject({ opinion: 'loved' });
      await removeSource(db, alex, ids[1]!);
    }
    expect(await answer()).toEqual(before);
  });
});
