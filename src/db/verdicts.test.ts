import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { recommendationItems, recommendationRuns, titles, verdicts, viewers } from './schema/index.js';
import { useTestDb } from './test-db.js';
import { addVerdict, readStandingVerdicts, readVerdictHistory } from './verdicts.js';
import { ensureViewers } from './viewers.js';

const db = useTestDb();

const film = 'tt9900001';
const runAt = new Date('2026-03-02T06:00:00.123Z');
const answeredAt = new Date('2026-03-02T20:00:00.000Z');
let base: typeof verdicts.$inferInsert;

beforeEach(async () => {
  await ensureViewers({ viewers: [{ slug: 'alex', name: 'Alex' }] });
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
    expect(await readVerdictHistory()).toMatchObject([{ rowId: 'picks', runAt }]);
  });

  it('keep a given time and row where they belong to no run here, and need both', async () => {
    await db.insert(verdicts).values({ ...base, runId: null, rowId: 'because', runAt });
    expect(await readVerdictHistory()).toMatchObject([{ runId: null, rowId: 'because', runAt }]);
    await refused(db.insert(verdicts).values({ ...base, runId: null }), '23502');
  });

  it('name a title the run holds', async () => {
    await expect(db.insert(verdicts).values({ ...base, titleId: 'tt9900002' })).rejects.toThrow();
    expect(await readVerdictHistory()).toEqual([]);
  });

  it('are only added to: the latest counts, and no row is changed or deleted', async () => {
    await addVerdict(base);
    await addVerdict({ ...base, verdict: 'no', answeredAt: new Date(answeredAt.getTime() + 1) });
    expect(await readVerdictHistory()).toHaveLength(2);
    expect((await readStandingVerdicts()).map((row) => row.verdict)).toEqual(['no']);
    await refused(db.execute(sql`update verdicts set verdict = 'yes'`), '23001');
    await refused(db.execute(sql`delete from verdicts`), '23001');
    expect(await readVerdictHistory()).toHaveLength(2);
  });

  it('count for nothing once taken back', async () => {
    await addVerdict(base);
    await addVerdict({ ...base, verdict: null, answeredAt: new Date(answeredAt.getTime() + 1) });
    expect(await readStandingVerdicts()).toEqual([]);
  });

  it('add nothing when sent again', async () => {
    expect(await addVerdict(base)).toBe(true);
    expect(await addVerdict(base)).toBe(false);
    expect(await readVerdictHistory()).toHaveLength(1);
  });
});
