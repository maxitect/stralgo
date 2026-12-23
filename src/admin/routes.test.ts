import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { configSchema } from '../config.js';
import { writeManualAudience, writeProposedAudience } from '../db/audiences.js';
import { librarySnapshots, titles, viewers } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';

const db = useTestDb();

const token = 'b'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };

async function index(viewers: (typeof alex)[]) {
  const config = configSchema.parse({ viewers, region: 'GB' });
  await ensureViewers(config);
  const response = await createApp({ token, config }).request(`/${token}/admin/`);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toMatch(/^text\/html/);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const html = await response.text();
  expect(html).toContain('<meta name="viewport"');
  expect(html).not.toContain(token);
  expect(html).toContain('This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.');
  expect(html).toContain('Information courtesy of IMDb (https://www.imdb.com). Used with permission.');
  return Object.fromEntries([...html.matchAll(/<dt>([^<]+)<\/dt><dd>(\d+)<\/dd>/g)].map(([, name, count]) => [name, Number(count)]));
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers({ viewers: [alex, sam] });
  const ids = ['tt9900001', 'tt9900002', 'tt9900003', 'tt9900004'];
  await db.insert(titles).values(ids.map((imdbId) => ({ imdbId, name: imdbId, type: 'movie' as const })));
  await db.insert(librarySnapshots).values(
    ids.map((titleId) => ({
      titleId,
      name: titleId,
      stremioType: 'movie',
      removed: false,
      temp: false,
      mtime: new Date(Date.UTC(2026, 0, 1)),
      timeWatched: 0,
      timeOffset: 0,
      duration: 0,
      overallTimeWatched: 0,
      timesWatched: 0,
      flaggedWatched: 0,
    })),
  );
  const viewerIds = (await db.select().from(viewers)).map(({ id }) => id);
  await writeManualAudience(ids[0]!, viewerIds);
  await writeProposedAudience(ids[1]!, viewerIds, 'guess');
  await writeProposedAudience(ids[2]!, viewerIds, 'auto', 0.9);
});

describe('admin index', () => {
  it('counts library, manual and queued titles', async () => {
    expect(await index([alex, sam])).toEqual({ 'Library titles': 4, 'Labelled by hand': 1, 'Waiting in the queue': 1 });
  });

  it('shows the library count alone for one viewer', async () => {
    expect(await index([alex])).toEqual({ 'Library titles': 4 });
  });
});
