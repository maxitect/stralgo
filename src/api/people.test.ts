import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAccount, signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { activeViewers } from '../db/labels.js';
import { librarySnapshots, people, personRoleTallies, titlePeople, titles, users } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { peopleSchema } from './schema/people.js';

const db = useTestDb();

const token = 'd'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const first = 'tt9900001';
const second = 'tt9900002';

const app = async (active: (typeof alex)[]) => {
  const config = configSchema.parse({ viewers: active, region: 'GB' });
  await ensureViewers(db, config);
  return signedInApp({ token, config });
};

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await db.insert(titles).values([
    { imdbId: first, name: 'First Film', type: 'movie' },
    { imdbId: second, name: 'Second Film', type: 'movie' },
  ]);
  await db.insert(people).values({ id: 7001, name: 'Robin Invented' });
  await db.insert(titlePeople).values([
    { titleId: first, personId: 7001, role: 'cast', billingOrder: 0 },
    { titleId: second, personId: 7001, role: 'cast', billingOrder: 0 },
  ]);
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
});

describe('the People page', () => {
  it.each([
    ['two viewers', [alex, sam]],
    ['one viewer', [alex]],
  ])('lists the learned people and the viewers whose tastes to open, with %s', async (_name, active) => {
    const hono = await app(active);
    // Old links carry a search
    const shell = await hono.request('/people?q=robin');
    expect(shell.status).toBe(200);
    expect(shell.headers.get('cache-control')).toBe('no-store');
    expect(shell.headers.get('referrer-policy')).toBe('same-origin');

    const response = await hono.request('/api/people');
    const body = await response.text();
    expect(body).not.toContain(token);
    const found = peopleSchema.parse(JSON.parse(body));
    expect(found.viewers.map(({ slug }) => slug)).toEqual(active.map(({ slug }) => slug));
    expect(found.learned[0]!.people).toEqual([
      { name: 'Robin Invented', count: 2, titles: expect.arrayContaining(['First Film', 'Second Film']) },
    ]);
  });

  it('gives a person’s id on IMDb and what they do, where known', async () => {
    await db.update(people).set({ imdbId: 'nm0000001', knownFor: 'Acting', factsFetchedAt: new Date() }).where(eq(people.id, 7001));
    await db.insert(personRoleTallies).values([
      { personId: 7001, role: 'director', titles: 6, weight: 900 },
      { personId: 7001, role: 'actor', titles: 9, weight: 1000 },
    ]);
    const hono = await app([alex]);
    const found = peopleSchema.parse(await (await hono.request('/api/people')).json());
    expect(found.learned[0]!.people[0]).toMatchObject({ imdbId: 'nm0000001', roles: 'Actor, Director' });
  });

  it('links the tastes of a viewer with an account only while they let the admin answer for them', async () => {
    const hono = await app([alex, sam]);
    const [, second] = await activeViewers(db);
    await createAccount('boss', 'admin');
    await createAccount('sam', 'user', second!.id);
    const listed = async () =>
      peopleSchema.parse(await (await hono.request('/api/people')).json()).viewers.map(({ slug }) => slug);
    expect(await listed()).toEqual(['alex']);
    await db.update(users).set({ adminMayAnswer: true }).where(eq(users.username, 'sam'));
    expect(await listed()).toEqual(['alex', 'sam']);
  });
});
