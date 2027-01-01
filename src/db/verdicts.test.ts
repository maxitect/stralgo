import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { favouriteRowItems, recommendationItems, recommendationRuns, seenRatings, titles, verdicts, viewers } from './schema/index.js';
import { useTestDb } from './test-db.js';
import { addVerdict, readStandingVerdicts, readVerdictHistory } from './verdicts.js';
import { ensureViewers } from './viewers.js';

const db = useTestDb();

const film = 'tt9900001';
const runAt = new Date('2026-03-02T06:00:00.123Z');
const answeredAt = new Date('2026-03-02T20:00:00.000Z');
let base: typeof verdicts.$inferInsert;

beforeEach(async () => {
  await ensureViewers(db, { viewers: [{ slug: 'alex', name: 'Alex' }] });
  await db.insert(titles).values([film, 'tt9900002'].map((imdbId) => ({ imdbId, name: imdbId, type: 'movie' as const })));
  const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded', createdAt: runAt }).returning();
  await db.insert(recommendationItems).values({ runId: run!.id, rowId: 'picks', rank: 1, titleId: film, reason: 'Because' });
  const [viewer] = await db.select().from(viewers);
  base = { viewerId: viewer!.id, titleId: film, runId: run!.id, verdict: 'yes', answeredAt };
});

const refused = async (query: Promise<unknown>, code: string) => {
  await expect(query).rejects.toMatchObject({ cause: { code } });
};

describe('verdicts', () => {
  it('take the run’s time and the item’s row from the run, whatever is given', async () => {
    await db.insert(verdicts).values({ ...base, rowId: 'because', runAt: new Date(0) });
    expect(await readVerdictHistory(db)).toMatchObject([{ rowId: 'picks', runAt }]);
  });

  it('keep a given time and row where they belong to no run here, and need both', async () => {
    await db.insert(verdicts).values({ ...base, runId: null, rowId: 'because', runAt });
    expect(await readVerdictHistory(db)).toMatchObject([{ runId: null, rowId: 'because', runAt }]);
    await refused(db.insert(verdicts).values({ ...base, runId: null }), '23502');
  });

  it('keep the row they were asked under where it holds the title, and take a main row’s first where none is given', async () => {
    await db.insert(favouriteRowItems).values(
      ['fav-comedy', 'fav-drama'].map((rowId) => ({ runId: base.runId!, rowId, rank: 1, titleId: film, reason: 'Because' })),
    );
    await db.insert(verdicts).values([{ ...base, rowId: 'fav-drama' }, { ...base, answeredAt: new Date(0) }]);
    expect((await readVerdictHistory(db)).map((row) => row.rowId)).toEqual(['picks', 'fav-drama']);
  });

  it('keep the item they are on, in a main row or a favourite’s', async () => {
    const inShelf = { runId: base.runId!, rowId: 'fav-drama', rank: 1, titleId: film, reason: 'Because' };
    await db.insert(favouriteRowItems).values([inShelf, { ...inShelf, rowId: 'fav-comedy' }]);
    await db.insert(verdicts).values([{ ...base, rowId: 'fav-drama' }, { ...base, answeredAt: new Date(0) }]);
    await refused(db.execute(sql`delete from recommendation_items`), '23503');
    await refused(db.execute(sql`update favourite_row_items set title_id = 'tt9900002' where row_id = 'fav-drama'`), '23503');
    await db.execute(sql`delete from favourite_row_items where row_id = 'fav-comedy'`);
    await refused(db.insert(verdicts).values({ ...base, runId: 999 }), '23503');
  });

  it('name a title the run holds', async () => {
    await expect(db.insert(verdicts).values({ ...base, titleId: 'tt9900002' })).rejects.toThrow();
    expect(await readVerdictHistory(db)).toEqual([]);
  });

  it('are only added to: the latest counts, and no row is changed or deleted', async () => {
    await addVerdict(db, base);
    await addVerdict(db, { ...base, verdict: 'no', answeredAt: new Date(answeredAt.getTime() + 1) });
    expect(await readVerdictHistory(db)).toHaveLength(2);
    expect((await readStandingVerdicts(db)).map((row) => row.verdict)).toEqual(['no']);
    await refused(db.execute(sql`update verdicts set verdict = 'yes'`), '23001');
    await refused(db.execute(sql`delete from verdicts`), '23001');
    expect(await readVerdictHistory(db)).toHaveLength(2);
  });

  it('count for nothing once taken back', async () => {
    await addVerdict(db, base);
    await addVerdict(db, { ...base, verdict: null, answeredAt: new Date(answeredAt.getTime() + 1) });
    expect(await readStandingVerdicts(db)).toEqual([]);
  });

  it('add nothing when sent again', async () => {
    expect(await addVerdict(db, base)).toBe(true);
    expect(await addVerdict(db, base)).toBe(false);
    expect(await readVerdictHistory(db)).toHaveLength(1);
  });
});

describe('the record of a rating given with “seen”', () => {
  it('holds an earlier answer with its dates, or none of it', async () => {
    const row = { titleId: film, viewerId: base.viewerId, saidAt: answeredAt };
    const earlier = { previousOpinion: 'interested' as const, previousCreatedAt: runAt, previousUpdatedAt: runAt };
    for (const part of Object.keys(earlier)) {
      await refused(db.insert(seenRatings).values({ ...row, ...earlier, [part]: null }), '23514');
    }
    await db.insert(seenRatings).values(row);
    await db.update(seenRatings).set(earlier);
    expect(await db.select().from(seenRatings)).toMatchObject([earlier]);
  });
});
