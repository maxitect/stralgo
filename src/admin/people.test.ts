import { asc } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { configSchema } from '../config.js';
import { favouritePeople, librarySnapshots, people, titlePeople, titles, viewers } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';

const db = useTestDb();

const token = 'd'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const first = 'tt9900001';
const second = 'tt9900002';
const ACTOR = 7001;
const NAMESAKE = 7002;

async function app(active: (typeof alex)[]) {
  const config = configSchema.parse({ viewers: active, region: 'GB' });
  await ensureViewers(config);
  return createApp({ token, config });
}

const post = async (active: (typeof alex)[], form: Record<string, string>, path = token) =>
  (await app(active)).request(`/${path}/admin/people`, { method: 'POST', body: new URLSearchParams(form) });

const get = async (active: (typeof alex)[], query = '') => (await app(active)).request(`/${token}/admin/people${query}`);

const stored = () => db.select().from(favouritePeople).orderBy(asc(favouritePeople.viewerId));

const add = { person: String(ACTOR), viewer: 'alex', action: 'add', q: 'robin' };

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers({ viewers: [alex, sam] });
  await db.insert(titles).values([
    { imdbId: first, name: 'First Film', type: 'movie' },
    { imdbId: second, name: 'Second Film', type: 'movie' },
  ]);
  await db.insert(people).values([
    { id: ACTOR, name: 'Robin Invented' },
    { id: NAMESAKE, name: 'Robin Invented' },
  ]);
  await db.insert(titlePeople).values([
    { titleId: first, personId: ACTOR, role: 'cast', billingOrder: 0 },
    { titleId: second, personId: ACTOR, role: 'cast', billingOrder: 0 },
    { titleId: second, personId: NAMESAKE, role: 'director' },
  ]);
});

describe.each([
  ['two viewers', [alex, sam]],
  ['one viewer', [alex]],
])('the People page with %s', (_name, active) => {
  it('finds a person by part of the name, with what tells namesakes apart', async () => {
    const response = await get(active, '?q=obin%20inv');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    const html = await response.text();
    expect(html).not.toContain(token);
    expect(html).toContain('2 titles');
    expect(html).toContain('1 title<');
    expect(html).toContain('Second Film');
    expect(html.includes('Add for Sam')).toBe(active.length > 1);
    expect(html.includes('<h2>Sam</h2>')).toBe(active.length > 1);
  });

  it('adds a favourite once and removes it', async () => {
    const response = await post(active, add);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`people?q=robin#p${ACTOR}`);
    const rows = await stored();
    expect(rows).toMatchObject([{ personId: ACTOR }]);
    expect((await post(active, add)).status).toBe(303);
    expect(await stored()).toEqual(rows);
    expect(await (await get(active, '?q=robin')).text()).toContain('✓ Alex: remove');

    expect((await post(active, { ...add, action: 'remove' })).status).toBe(303);
    expect(await stored()).toEqual([]);
  });

  it('rejects an unknown person or viewer', async () => {
    for (const form of [
      { ...add, person: '999999' },
      { ...add, person: 'x' },
      { ...add, viewer: 'jo' },
      { ...add, action: 'flip' },
    ]) {
      expect((await post(active, form)).status).toBe(400);
    }
    expect(await stored()).toEqual([]);
  });

  it('gives an empty 404 for a wrong token', async () => {
    const response = await post(active, add, 'e'.repeat(64));
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('');
    expect(await stored()).toEqual([]);
  });
});

describe('the People page', () => {
  it('lists the people learned from a viewer’s history, with the titles behind them', async () => {
    await db.insert(librarySnapshots).values(
      [first, second].map((titleId) => ({
        titleId,
        name: titleId,
        stremioType: 'movie',
        removed: false,
        temp: false,
        mtime: new Date(),
        timeWatched: 0,
        timeOffset: 0,
        duration: 0,
        overallTimeWatched: 0,
        timesWatched: 1,
        flaggedWatched: 1,
      })),
    );
    const html = await (await get([alex, sam])).text();
    expect(html).toContain('2 liked');
    expect(html).toContain('First Film');
  });

  it('says what to do when a name is not found, and escapes the search', async () => {
    const html = await (await get([alex], '?q=%3Cb%3E%25')).text();
    expect(html).toContain('Only the people of titles in the catalogue');
    expect(html).not.toContain('<b>%');
  });

  it('refuses a search with a NUL or over 100 characters', async () => {
    for (const query of ['%00', 'a'.repeat(101)]) {
      expect((await get([alex], `?q=${query}`)).status).toBe(400);
      expect((await post([alex], { ...add, q: decodeURIComponent(query) })).status).toBe(400);
    }
    expect(await stored()).toEqual([]);
  });

  it('takes a viewer who is no longer configured as unknown', async () => {
    expect((await post([alex], { ...add, viewer: 'sam' })).status).toBe(400);
    expect(await db.select().from(viewers)).toHaveLength(2);
  });
});
