import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authSecret, createAccount, sessionCookie, signedInApp } from '../auth/test-session.js';
import { createApp } from '../addon/app.js';
import { configSchema } from '../config.js';
import {
  companies,
  conceptTastes,
  favouriteRowItems,
  homeRows,
  personTastes,
  people,
  recommendationItems,
  recommendationRuns,
  titles,
  verdicts,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';
import { homeRowsPageSchema } from './schema/home-rows.js';
import { rowsPageSchema, titlePlaceSchema } from './schema/rows.js';
import { verdictQuestionsSchema } from './schema/verdicts.js';

const db = useTestDb();

const token = 'b'.repeat(64);
const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }], region: 'GB' });
const app = signedInApp({ token, config });

const post = (body: unknown) =>
  app.request('/api/home-rows', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const read = async (response: Response) => {
  expect(response.status).toBe(200);
  return homeRowsPageSchema.parse(await response.json());
};
const page = async () => read(await app.request('/api/home-rows'));
const row = async (id: string) => (await page()).rows.find((one) => one.id === id)!;
const manifest = async () =>
  ((await (await app.request(`/${token}/manifest.json`)).json()) as { catalogs: { id: string; type: string; name: string }[] })
    .catalogs;
const catalog = async (type: string, id: string) =>
  ((await (await app.request(`/${token}/catalog/${type}/${id}.json`)).json()) as { metas: { id: string }[] }).metas;

const id = (n: number) => `tt99${String(n).padStart(5, '0')}`;
const many = Array.from({ length: params.favourite_row_min_titles }, (_, index) => index + 1);
const item = (runId: number, rowId: string, n: number, rank = n) => ({ runId, rowId, rank, titleId: id(n), reason: 'Why' });
let runId: number;

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers(db, config);
  const [alex] = await db.select().from(viewers).where(eq(viewers.slug, 'alex'));
  await db.insert(titles).values(
    Array.from({ length: 20 }, (_, index) => ({ imdbId: id(index + 1), name: `Film ${index + 1}`, type: 'movie' as const })),
  );
  await db.insert(people).values({ id: 7, name: 'Robin Vale' });
  await db.insert(companies).values({ id: 3, name: 'Little Lamp' });
  const before = new Date('2026-01-01');
  await db.insert(conceptTastes).values({ viewerId: alex!.id, concept: 'comedy', answer: 'favourite', answeredAt: before });
  await db.insert(personTastes).values({ viewerId: alex!.id, personId: 7, answer: 'favourite', answeredAt: before });
  const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' }).returning();
  runId = run!.id;
  await db.insert(recommendationItems).values(item(runId, 'for-us-movie', 20, 1));
  await db
    .insert(favouriteRowItems)
    .values([...many.map((n) => item(runId, 'fav-comedy', n)), item(runId, 'fav-person-7', 1)]);
});

describe('the page that arranges the rows', () => {
  it('offers every row, the favourites’ off and with what they hold', async () => {
    const { rows, upgrade } = await page();
    expect(rows.map(({ id, on }) => [id, on])).toEqual([
      ['picked', true],
      ['for-us-movie', true],
      ['for-us-series', true],
      ['for-alex-movie', true],
      ['for-alex-series', true],
      ['for-sam-movie', true],
      ['for-sam-series', true],
      ['because', true],
      ['fav-comedy', false],
      ['fav-person-7', false],
    ]);
    expect(rows[8]).toMatchObject({ title: 'Comedy for Alex', favourite: true });
    expect(rows[8]!.titles.map((one) => one.name)).toEqual(['Film 1', 'Film 2', 'Film 3', 'Film 4', 'Film 5', 'Film 6']);
    expect(rows[9]!.why).toMatch(/^1 title to recommend. A row needs 8/);
    // An installation from before lacks the household's own row, and nothing else
    expect(upgrade).toMatchObject({ needed: true, lacks: ['Picked by us'], reordered: false });
  });

  it('turns a row off and on and moves it, and the manifest and catalogs follow', async () => {
    const first = await manifest();
    expect(first.map((one) => one.id)).not.toContain('fav-comedy');
    expect(await catalog('movie', 'fav-comedy')).toEqual([]);

    expect((await read(await post({ change: 'show', id: 'fav-comedy', on: true }))).upgrade).toMatchObject({
      needed: true,
      // The household's own row came later than rows could be chosen, so it is lacked too
      lacks: ['Picked by us', 'Comedy for Alex'],
    });
    expect((await manifest()).at(-1)).toMatchObject({ id: 'fav-comedy', type: 'movie', name: 'Comedy for Alex' });
    expect(await catalog('movie', 'fav-comedy')).toHaveLength(many.length);

    await read(await post({ change: 'show', id: 'for-us-movie', on: false }));
    expect((await manifest()).map((one) => one.id)).not.toContain('for-us-movie');
    expect(await catalog('movie', 'for-us-movie')).toEqual([]);
    await read(await post({ change: 'show', id: 'for-us-movie', on: true }));
    expect(await catalog('movie', 'for-us-movie')).toHaveLength(1);

    await read(await post({ change: 'move', id: 'fav-comedy', by: -1 }));
    expect((await manifest()).map((one) => one.id).slice(-2)).toEqual(['fav-comedy', 'because']);
    expect((await read(await post({ change: 'installed' }))).upgrade.needed).toBe(false);
    expect((await read(await post({ change: 'move', id: 'fav-comedy', by: -1 }))).upgrade).toMatchObject({
      needed: true,
      reordered: true,
    });
  });

  it('turns on no row that has too little, and empties one that comes to have too little', async () => {
    expect((await post({ change: 'show', id: 'fav-person-7', on: true })).status).toBe(409);
    expect(await db.select().from(homeRows)).toEqual([]);
    await read(await post({ change: 'show', id: 'fav-comedy', on: true }));
    await db.delete(favouriteRowItems).where(eq(favouriteRowItems.titleId, id(1)));
    expect(await catalog('movie', 'fav-comedy')).toEqual([]);
    expect(await row('fav-comedy')).toMatchObject({ on: true, why: expect.stringMatching(/^7 titles/) });
  });

  it('says of a favourite answered after the run that its titles are to come', async () => {
    const [sam] = await db.select().from(viewers).where(eq(viewers.slug, 'sam'));
    await db
      .insert(conceptTastes)
      .values({ viewerId: sam!.id, concept: 'drama', answer: 'favourite', answeredAt: new Date(Date.now() + 60_000) });
    expect(await row('fav-drama')).toMatchObject({ title: 'Drama for Sam', why: 'Its titles come with the next rebuild of the rows.' });
  });

  it('counts a favourite from when it became one, where the answer kept an earlier date', async () => {
    const [sam] = await db.select().from(viewers).where(eq(viewers.slug, 'sam'));
    await db.insert(conceptTastes).values({
      viewerId: sam!.id,
      concept: 'drama',
      answer: 'favourite',
      answeredAt: new Date('2025-12-01'),
      confirmedAt: new Date(Date.now() + 60_000),
    });
    const { rows } = await page();
    expect(rows.at(-1)).toMatchObject({ title: 'Drama for Sam', why: 'Its titles come with the next rebuild of the rows.' });
  });

  it('does not move a row that is on when its favourite is answered again', async () => {
    await db.insert(favouriteRowItems).values(many.map((n) => item(runId, 'fav-person-7', n + 1)));
    await read(await post({ change: 'show', id: 'fav-comedy', on: true }));
    await read(await post({ change: 'show', id: 'fav-person-7', on: true }));
    const before = await manifest();
    await db.update(conceptTastes).set({ answeredAt: new Date(), confirmedAt: new Date() });
    expect(await manifest()).toEqual(before);
  });

  it('waits for no second connection while it changes a row', async () => {
    const all = Array.from({ length: 12 }, (_, n) => post({ change: 'move', id: 'because', by: n % 2 ? 1 : -1 }));
    expect((await Promise.all(all)).map((response) => response.status)).toEqual(all.map(() => 200));
  });

  it('refuses a change that is none, or of a row that is not there', async () => {
    expect((await post({ change: 'show', id: 'for-us-movie' })).status).toBe(400);
    expect((await post({ change: 'move', id: 'for-us-movie', by: 2 })).status).toBe(400);
    expect((await post({ change: 'show', id: 'fav-western', on: true })).status).toBe(404);
  });
});

describe('a favourite’s row elsewhere', () => {
  beforeEach(async () => {
    await read(await post({ change: 'show', id: 'fav-comedy', on: true }));
  });

  const watch = async (headers?: { cookie: string }) => {
    const hono = headers ? createApp({ token, config, authSecret }) : app;
    const { run } = rowsPageSchema.parse(await (await hono.request('/api/rows', { headers })).json());
    return run!.rows.map((one) => one.title);
  };

  it('is on Watch in the board’s order, and a row that is off is not', async () => {
    expect(await watch()).toEqual(['For Us: films', 'Comedy for Alex']);
    await read(await post({ change: 'show', id: 'for-us-movie', on: false }));
    expect(await watch()).toEqual(['Comedy for Alex']);
    await read(await post({ change: 'show', id: 'for-us-movie', on: true }));
    await read(await post({ change: 'move', id: 'fav-comedy', by: -1 }));
    await read(await post({ change: 'move', id: 'fav-comedy', by: -1 }));
    expect(await watch()).toEqual(['For Us: films', 'Comedy for Alex']);
  });

  it('shows on Watch to an admin looking as a viewer what that viewer has', async () => {
    // The admin, looking at the rows as each viewer has them
    const asHas = async (slug: string) =>
      rowsPageSchema.parse(await (await app.request(`/api/rows/${slug}`)).json()).run!.rows.map((one) => one.title);
    expect(await asHas('alex')).toEqual(['For Us: films', 'Comedy for Alex']);
    expect(await asHas('sam')).toEqual(['For Us: films']);
  });

  it('shows on Watch to the viewer whose favourite it is and to no other member', async () => {
    const people = await db.select().from(viewers);
    for (const { id: viewerId, slug } of people) await createAccount(slug, 'user', viewerId);
    const as = async (slug: string) => watch({ cookie: await sessionCookie(slug) });
    expect(await as('alex')).toEqual(['For Us: films', 'Comedy for Alex']);
    expect(await as('sam')).toEqual(['For Us: films']);
    const place = await app.request(`/api/rows/title/${id(2)}`);
    expect(await place.json()).toMatchObject({ place: { row: 'Comedy for Alex', viewer: 'alex', rank: 2 } });
  });

  it('is asked about on the verdicts page, a title once, and its verdict counts under the row', async () => {
    const questions = async (slug: string) =>
      verdictQuestionsSchema.parse(await (await app.request(`/api/verdicts/${slug}/questions`)).json()).questions;
    expect((await questions('alex')).map((one) => one.id.split(':')[1]).toSorted()).toEqual([...many, 20].map(id).toSorted());
    expect((await questions('sam')).map((one) => one.id.split(':')[1])).toEqual([id(20)]);
    const response = await app.request('/api/verdicts/alex', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ card: `${runId}:${id(2)}`, verdict: 'yes', at: Date.now() }),
    });
    expect(response.status).toBe(200);
    expect(await db.select({ rowId: verdicts.rowId }).from(verdicts)).toEqual([{ rowId: 'fav-comedy' }]);
  });

  it('takes a verdict under the viewer’s own row, though another’s main row holds the title, and after the row is off', async () => {
    await db.insert(recommendationItems).values(item(runId, 'for-sam-movie', 2, 1));
    await read(await post({ change: 'show', id: 'fav-comedy', on: false }));
    const response = await app.request('/api/verdicts/alex', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ card: `${runId}:${id(2)}`, verdict: 'yes', at: Date.now() }),
    });
    expect(response.status).toBe(200);
    expect(await db.select({ rowId: verdicts.rowId }).from(verdicts)).toEqual([{ rowId: 'fav-comedy' }]);
    const asked = await (await app.request('/api/verdicts/alex/questions')).json();
    expect(verdictQuestionsSchema.parse(asked).questions.map((one) => one.id)).toEqual([`${runId}:${id(20)}`]);
  });

  it('refuses a verdict on a title that is not of the run, and an item in a row that is no favourite’s', async () => {
    const [alex] = await db.select().from(viewers).where(eq(viewers.slug, 'alex'));
    await expect(
      db.insert(verdicts).values({ viewerId: alex!.id, titleId: id(19), runId, verdict: 'yes', answeredAt: new Date() }),
    ).rejects.toMatchObject({ cause: { code: '23503' } });
    await expect(db.insert(favouriteRowItems).values(item(runId, 'for-us-movie', 2))).rejects.toMatchObject({
      cause: { code: '23514' },
    });
  });
});

describe('why a title is there', () => {
  it('is said of the row it was opened from, and else of the first that holds it', async () => {
    await db.insert(recommendationItems).values(item(runId, 'for-alex-movie', 3, 4));
    await db.insert(homeRows).values({ rowId: 'fav-comedy', shown: true, position: 9, type: 'movie' });
    const place = async (row?: string) =>
      titlePlaceSchema.parse(await (await app.request(`/api/rows/title/${id(3)}${row ? `?row=${row}` : ''}`)).json()).place;
    expect(await place('fav-comedy')).toMatchObject({ row: 'Comedy for Alex', viewer: 'alex', rank: 3 });
    expect(await place('for-alex-movie')).toMatchObject({ row: 'For Alex: films', rank: 4 });
    // A row that does not hold it, or that the caller does not have, explains nothing
    for (const row of [undefined, 'picked', 'fav-person-7']) expect(await place(row)).toMatchObject({ row: 'For Alex: films' });
  });
});
