import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { recommendationItems, recommendationOffTastePicks, recommendationRuns, titles } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { rowsPageSchema } from './schema/rows.js';

const db = useTestDb();

const token = 'b'.repeat(64);
const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }], region: 'GB' });
const app = signedInApp({ token, config });
const page = async (hono = app) => {
  const response = await hono.request('/api/rows');
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('referrer-policy')).toBe('same-origin');
  const text = await response.text();
  expect(text).not.toContain(token);
  return rowsPageSchema.parse(JSON.parse(text)).run;
};

const item = (rowId: string, rank: number, titleId: string) => ({
  rowId,
  rank,
  titleId,
  reason: `Reason ${titleId}`,
  score: 0.5,
  taste: 0.25,
  quality: 0.125,
  freshness: 0.05,
  intent: 0,
  curator: 0,
  people: 0.02,
  decay: -0.01,
});

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers(config);
  await db
    .insert(titles)
    .values([1, 2, 3].map((n) => ({ imdbId: `tt990000${n}`, name: `Film ${n}`, type: 'movie' as const })));
});

describe('the Rows page', () => {
  it('says that there is no run yet', async () => {
    expect((await app.request('/rows')).status).toBe(200);
    expect(await page()).toBeNull();
  });

  it('shows each row of the latest run, in home-board order, with every component', async () => {
    const runs = await db
      .insert(recommendationRuns)
      .values([{ engine: 'hybrid', outcome: 'succeeded' }, { engine: 'hybrid', outcome: 'succeeded' }])
      .returning();
    await db.insert(recommendationItems).values([
      { ...item('for-alex-movie', 1, 'tt9900001'), runId: runs[0]!.id, reason: 'Old reason' },
      { ...item('because', 1, 'tt9900001'), runId: runs[1]!.id },
      { ...item('for-us-movie', 1, 'tt9900002'), runId: runs[1]!.id },
      { ...item('for-sam-movie', 1, 'tt9900003'), runId: runs[1]!.id },
    ]);
    const { rows } = (await page())!;
    expect(rows.map(({ title }) => title)).toEqual(['For Us: films', 'For Sam: films', 'Because You Watched']);
    const [us, , because] = rows;
    expect(us!.items).toMatchObject([{ rank: 1, name: 'Film 2', reason: 'Reason tt9900002', score: 0.5 }]);
    expect(us!.items[0]!.poster).toBe('https://images.metahub.space/poster/medium/tt9900002/img');
    expect(us!.items[0]!.parts).toEqual(
      expect.arrayContaining(
        Object.entries({ taste: 0.25, quality: 0.125, freshness: 0.05, intent: 0, curator: 0, people: 0.02, decay: -0.01 }).map(
          ([name, value]) => ({ name, value }),
        ),
      ),
    );
    // What the stored parts leave of the score
    expect(us!.items[0]!.parts.find(({ name }) => name === 'concept')!.value).toBeCloseTo(0.065, 10);
    expect(us!.anchored).toBe(false);
    expect(because).toMatchObject({ anchored: true, items: [{ score: 0.5, parts: [] }] });
    expect(JSON.stringify(rows)).not.toContain('Old reason');
  });

  it('shows no concept part where the stored parts make up the score, and none for a run without scores', async () => {
    const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' }).returning();
    // Their sum in floating point is not quite the score
    const whole = { taste: 0.1, quality: 0.2, freshness: 0, people: null, decay: 0, score: 0.3 };
    await db.insert(recommendationItems).values([
      { ...item('for-us-movie', 1, 'tt9900001'), ...whole, runId: run!.id },
      {
        ...item('for-us-movie', 2, 'tt9900002'),
        ...{ score: null, taste: null, quality: null, freshness: null, intent: null, curator: null, people: null, decay: null },
        runId: run!.id,
      },
    ]);
    const { rows } = (await page())!;
    const concept = rows[0]!.items.map(({ parts }) => parts.find(({ name }) => name === 'concept')!.value);
    expect(concept).toEqual([0, null]);
  });

  it('lists the picks the latest run left out as off taste, beside the picks row under its own name', async () => {
    const [old, run] = await db
      .insert(recommendationRuns)
      .values([{ engine: 'hybrid', outcome: 'succeeded' }, { engine: 'hybrid', outcome: 'succeeded' }])
      .returning();
    await db.insert(recommendationItems).values({ ...item('picks', 1, 'tt9900001'), curator: 0.05, runId: run!.id });
    await db.insert(recommendationOffTastePicks).values([
      { runId: old!.id, titleId: 'tt9900003' },
      { runId: run!.id, titleId: 'tt9900002' },
    ]);
    const withPicks = signedInApp({ token, config: { ...config, curator: { ...config.curator, enabled: true } } });
    const { rows, offTaste } = (await page(withPicks))!;
    expect(rows.map(({ title }) => title)).toEqual(['This Week\'s Picks']);
    expect(rows[0]!.items[0]!.parts).toContainEqual({ name: 'curator', value: 0.05 });
    expect(offTaste).toEqual(['Film 2']);
  });

  it('keeps one record of a pick left out of a run, for a run and a title that exist', async () => {
    const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid' }).returning();
    const left = { runId: run!.id, titleId: 'tt9900001' };
    await db.insert(recommendationOffTastePicks).values(left);
    for (const bad of [left, { ...left, runId: run!.id + 1 }, { ...left, titleId: 'tt9900009' }]) {
      await expect(db.insert(recommendationOffTastePicks).values(bad)).rejects.toThrow();
    }
  });
});
