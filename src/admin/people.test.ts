import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { configSchema } from '../config.js';
import { librarySnapshots, people, titlePeople, titles } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';

const db = useTestDb();

const token = 'd'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const first = 'tt9900001';
const second = 'tt9900002';

const get = async (active: (typeof alex)[], query = '') => {
  const config = configSchema.parse({ viewers: active, region: 'GB' });
  await ensureViewers(config);
  return createApp({ token, config }).request(`/${token}/admin/people${query}`);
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
  ])('lists the learned people and links each viewer’s tastes, with %s', async (_name, active) => {
    // Old links carry a search
    const response = await get(active, '?q=robin');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    const html = await response.text();
    expect(html).not.toContain(token);
    expect(html).toContain('2 liked');
    expect(html).toContain('First Film');
    expect(html).toContain('href="tastes/alex"');
    expect(html.includes('href="tastes/sam"')).toBe(active.length > 1);
  });
});
