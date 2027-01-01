import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { authSecret, createAccount, sessionCookie, signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { recommendationItems, recommendationOffTastePicks, recommendationRuns, titles } from '../db/schema/index.js';
import { activeViewers } from '../db/labels.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { rowsPageSchema, titlePlaceSchema } from './schema/rows.js';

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

const why = async (id: string, hono = app) => {
  const response = await hono.request(`/api/rows/title/${id}`);
  expect(response.status).toBe(200);
  return titlePlaceSchema.parse(await response.json()).place;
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
  await ensureViewers(db, config);
  await db
    .insert(titles)
    .values([1, 2, 3].map((n) => ({ imdbId: `tt990000${n}`, name: `Film ${n}`, type: 'movie' as const })));
});

describe('the rows of the latest run', () => {
  it('says that there is no run yet', async () => {
    expect((await app.request('/watch')).status).toBe(200);
    expect((await app.request('/rows')).headers.get('location')).toBe('/watch');
    expect(await page()).toBeNull();
    expect(await why('tt9900001')).toBeNull();
  });

  it('gives the admin each row in home-board order, and on a title’s page its reason with every component', async () => {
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
    expect(rows[0]!.items).toEqual([
      { titleId: 'tt9900002', name: 'Film 2', poster: 'https://images.metahub.space/poster/medium/tt9900002/img' },
    ]);
    // Reason and score are a title's page's to say
    expect(JSON.stringify(rows)).not.toMatch(/reason|score|Old/);

    const us = (await why('tt9900002'))!;
    expect(us).toMatchObject({ row: 'For Us: films', rank: 1, reason: 'Reason tt9900002', breakdown: { anchored: false, score: 0.5 } });
    expect(us.viewer).toBeUndefined();
    expect(us.breakdown!.parts).toEqual(
      expect.arrayContaining(
        Object.entries({ taste: 0.25, quality: 0.125, freshness: 0.05, intent: 0, curator: 0, people: 0.02, decay: -0.01 }).map(
          ([name, value]) => ({ name, value }),
        ),
      ),
    );
    // What the stored parts leave of the score
    expect(us.breakdown!.parts.find(({ name }) => name === 'concept')!.value).toBeCloseTo(0.065, 10);
    expect(await why('tt9900003')).toMatchObject({ row: 'For Sam: films', viewer: 'sam' });
    // The latest run holds it in "because" alone, so the old run's reason is not told
    expect(await why('tt9900001')).toMatchObject({ reason: 'Reason tt9900001', breakdown: { anchored: true, score: 0.5, parts: [] } });
  });

  it('gives a member the shared rows and their own, and no reason or score but of those', async () => {
    const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' }).returning();
    await db.insert(titles).values({ imdbId: 'tt9900004', name: 'Film 4', type: 'movie' });
    await db.insert(recommendationItems).values([
      { ...item('for-us-movie', 1, 'tt9900001'), runId: run!.id },
      { ...item('for-alex-movie', 1, 'tt9900002'), runId: run!.id },
      { ...item('for-sam-movie', 1, 'tt9900003'), runId: run!.id },
      // A row of a viewer no longer configured
      { ...item('for-kit-movie', 1, 'tt9900004'), runId: run!.id },
    ]);
    await db.insert(recommendationOffTastePicks).values({ runId: run!.id, titleId: 'tt9900003' });
    const alex = (await activeViewers(db)).find(({ slug }) => slug === 'alex')!;
    await createAccount('member', 'user', alex.id);
    const cookie = await sessionCookie('member');
    const theirs = createApp({ token, config, authSecret });
    const read = async (path: string) => (await theirs.request(path, { headers: { cookie } })).text();

    const reply = await read('/api/rows');
    expect(reply).not.toMatch(/Film [34]|tt9900003|tt9900004|Sam|reason|score/i);
    const { rows, offTaste } = rowsPageSchema.parse(JSON.parse(reply)).run!;
    expect(rows.map(({ id }) => id)).toEqual(['for-us-movie', 'for-alex-movie']);
    expect(offTaste).toEqual([]);

    expect(JSON.parse(await read('/api/rows/title/tt9900002'))).toEqual({
      place: { row: 'For Alex: films', viewer: 'alex', rank: 1, reason: 'Reason tt9900002' },
    });
    for (const id of ['tt9900003', 'tt9900004']) expect(await read(`/api/rows/title/${id}`)).toBe('{"place":null}');
  });

  it('gives each of three viewers their own rows, and somebody with no viewer the shared ones alone', async () => {
    const three = configSchema.parse({
      viewers: ['Alex', 'Sam', 'Kit'].map((name) => ({ slug: name.toLowerCase(), name })),
      region: 'GB',
    });
    await ensureViewers(db, three);
    const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' }).returning();
    await db.insert(titles).values({ imdbId: 'tt9900004', name: 'Film 4', type: 'movie' });
    await db.insert(recommendationItems).values(
      ['for-us-movie', 'for-alex-movie', 'for-sam-movie', 'for-kit-movie'].map((rowId, index) => ({
        ...item(rowId, 1, `tt990000${index + 1}`),
        runId: run!.id,
      })),
    );
    const theirs = createApp({ token, config: three, authSecret });
    const rowIds = async (username: string, viewerId?: number) => {
      await createAccount(username, 'user', viewerId);
      const response = await theirs.request('/api/rows', { headers: { cookie: await sessionCookie(username) } });
      return rowsPageSchema.parse(await response.json()).run!.rows.map(({ id }) => id);
    };
    for (const { slug, id } of await activeViewers(db)) {
      expect(await rowIds(slug, id)).toEqual(['for-us-movie', `for-${slug}-movie`]);
    }
    expect(await rowIds('guest')).toEqual(['for-us-movie']);
  });

  it('gives one viewer their one pair of rows', async () => {
    const alone = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB' });
    await ensureViewers(db, alone);
    const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' }).returning();
    await db.insert(titles).values({ imdbId: 'tt9900005', name: 'Series 5', type: 'series' });
    await db.insert(recommendationItems).values([
      { ...item('for-alex-movie', 1, 'tt9900001'), runId: run!.id },
      { ...item('for-alex-series', 1, 'tt9900005'), runId: run!.id },
    ]);
    const only = createApp({ token, config: alone, authSecret });
    await createAccount('member', 'user', (await activeViewers(db))[0]!.id);
    const response = await only.request('/api/rows', { headers: { cookie: await sessionCookie('member') } });
    expect(rowsPageSchema.parse(await response.json()).run!.rows.map(({ title }) => title)).toEqual(['For You: films', 'For You: series']);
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
    const concept = await Promise.all(
      ['tt9900001', 'tt9900002'].map(async (id) => (await why(id))!.breakdown!.parts.find(({ name }) => name === 'concept')!.value),
    );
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
    expect(rows[0]!.items).toHaveLength(1);
    expect((await why('tt9900001', withPicks))!.breakdown!.parts).toContainEqual({ name: 'curator', value: 0.05 });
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
