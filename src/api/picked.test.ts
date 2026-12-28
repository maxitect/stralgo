import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import {
  homeRows,
  householdSettings,
  impressions,
  librarySnapshots,
  pickedTitles,
  recommendationItems,
  recommendationRuns,
  titleOpinions,
  titles,
  users,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { clearWatchedPicks } from '../jobs/picks.js';
import { pickedSchema } from './schema/picked.js';
import { rowsPageSchema } from './schema/rows.js';

const db = useTestDb();

const token = 'b'.repeat(64);
const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }], region: 'GB' });
const app = signedInApp({ token, config });

const put = (title: string, on = true) =>
  app.request('/api/picked', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, on }) });
const catalog = async (id: string) => {
  const response = await app.request(`/${token}/catalog/movie/${id}.json`);
  const { metas } = (await response.json()) as { metas: { id: string; description?: string }[] };
  return { ids: metas.map((meta) => meta.id), metas, cache: response.headers.get('cache-control') };
};
const list = async () => pickedSchema.parse(await (await app.request('/api/picked')).json());

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers(config);
  await db.insert(titles).values([1, 2, 3].map((n) => ({ imdbId: `tt990000${n}`, name: `Film ${n}`, type: 'movie' as const })));
});

const ran = async () => {
  const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' }).returning();
  await db.insert(recommendationItems).values(
    [1, 2].map((n) => ({ runId: run!.id, rowId: 'for-us-movie', rank: n, titleId: `tt990000${n}`, reason: 'Why' })),
  );
};

describe('the household’s own row', () => {
  it('holds what was added, the latest first and each once, until it is taken off', async () => {
    expect((await catalog('picked')).ids).toEqual([]);
    expect((await put('tt9900001')).status).toBe(204);
    expect((await catalog('picked')).ids).toEqual(['tt9900001']);
    await put('tt9900002');
    await put('tt9900001');
    const row = await catalog('picked');
    expect(row.ids).toEqual(['tt9900001', 'tt9900002']);
    // The client asks again each time, and reads the title's own description
    expect(row.cache).toBe('no-cache');
    expect(row.metas[0]).not.toHaveProperty('description');
    await put('tt9900001', false);
    expect((await catalog('picked')).ids).toEqual(['tt9900002']);
  });

  it('keeps its titles out of the other rows, from the next request', async () => {
    await ran();
    await put('tt9900001');
    expect((await catalog('for-us-movie')).ids).toEqual(['tt9900002']);
    const page = rowsPageSchema.parse(await (await app.request('/api/rows')).json());
    expect(page.picked).toMatchObject({ id: 'picked', title: 'Picked by us', items: [{ titleId: 'tt9900001' }] });
    expect(page.run!.rows.flatMap((row) => row.items.map((item) => item.titleId))).toEqual(['tt9900002']);
    // A row switched off hides nothing
    await db.insert(homeRows).values({ rowId: 'picked', shown: false });
    expect((await catalog('for-us-movie')).ids).toEqual(['tt9900001', 'tt9900002']);
    expect((await list()).on).toBe(false);
  });

  it('says who added a title, and keeps it when that account goes', async () => {
    await put('tt9900001');
    const [admin] = await db.select().from(users);
    expect((await list()).items).toEqual([expect.objectContaining({ titleId: 'tt9900001', type: 'movie', addedBy: admin!.name })]);
    await db.delete(users);
    expect((await list()).items[0]).not.toHaveProperty('addedBy');
  });

  it('takes no empty name for itself', async () => {
    await expect(db.insert(householdSettings).values({ rowPicked: '' })).rejects.toThrow();
    await db.insert(householdSettings).values({ rowPicked: 'Ours' });
    expect((await list()).name).toBe('Ours');
  });

  it('takes no title that is not in the catalogue, and no other body', async () => {
    expect((await put('tt9999999')).status).toBe(404);
    expect((await put('nonsense')).status).toBe(400);
    expect(await db.select().from(pickedTitles)).toEqual([]);
    await expect(db.insert(pickedTitles).values({ titleId: 'tt9999999' })).rejects.toThrow();
  });

  it('is a choice and no opinion: a title a rule keeps out is in it all the same, and no answer is written', async () => {
    const [alex] = await db.select().from(viewers).where(eq(viewers.slug, 'alex'));
    // Never to be recommended
    await db.insert(titleOpinions).values({ titleId: 'tt9900001', viewerId: alex!.id, opinion: 'not_interested' });
    const answers = await db.select().from(titleOpinions);
    await put('tt9900001');
    expect((await catalog('picked')).ids).toEqual(['tt9900001']);
    await put('tt9900001', false);
    expect(await db.select().from(titleOpinions)).toEqual(answers);
  });

  it('logs no impression, so that it rests nothing and is not measured', async () => {
    await ran();
    await put('tt9900003');
    await catalog('picked');
    await catalog('for-us-movie');
    await vi.waitFor(async () => expect(await db.select().from(impressions)).not.toHaveLength(0));
    expect((await db.select().from(impressions)).map((one) => one.rowId)).not.toContain('picked');
  });

  it('logs no impression, so that it rests nothing and is not measured', async () => {
    await ran();
    await put('tt9900003');
    await catalog('picked');
    await catalog('for-us-movie');
    await vi.waitFor(async () => expect(await db.select().from(impressions)).not.toHaveLength(0));
    expect((await db.select().from(impressions)).map((one) => one.rowId)).not.toContain('picked');
  });

  it('loses a title once the library shows it watched', async () => {
    await put('tt9900001');
    await put('tt9900002');
    const soon = new Date(Date.now() + 60_000);
    const snapshot = (titleId: string, time: number) => ({
      titleId,
      name: 'Film',
      stremioType: 'movie',
      removed: false,
      temp: false,
      mtime: soon,
      lastWatched: soon,
      timeWatched: time,
      timeOffset: time,
      duration: 1000,
      overallTimeWatched: time,
      timesWatched: 0,
      flaggedWatched: 0,
    });
    await db.insert(librarySnapshots).values([snapshot('tt9900001', 950), snapshot('tt9900002', 50)]);
    await clearWatchedPicks();
    await clearWatchedPicks();
    expect((await catalog('picked')).ids).toEqual(['tt9900002']);
  });
});
