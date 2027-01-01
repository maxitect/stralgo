import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { writeManualAudience } from '../db/audiences.js';
import { addDossierVersion } from '../db/dossiers.js';
import { activeViewers } from '../db/labels.js';
import { writeOpinion } from '../db/opinions.js';
import { librarySnapshots, titles } from '../db/schema/index.js';
import { proposeAudience, useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { householdSchema, sessionSchema, summarySchema } from './schema/session.js';

const db = useTestDb();

const token = 'b'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const ids = ['tt9900001', 'tt9900002', 'tt9900003', 'tt9900004'];

async function app(configured: (typeof alex)[]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB' });
  await ensureViewers(db, config);
  const hono = signedInApp({ token, config });
  return async (path: string) => {
    const response = await hono.request(path);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    return (await response.json()) as unknown;
  };
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers(db, { viewers: [alex, sam] });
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
  const viewerIds = (await activeViewers(db)).map(({ id }) => id);
  await writeManualAudience(db, ids[0]!, viewerIds);
  await proposeAudience(db, ids[1]!, viewerIds, 'guess');
  await proposeAudience(db, ids[2]!, viewerIds, 'auto', 0.9);
});

describe('the home page’s data', () => {
  it('counts library, manual and queued titles', async () => {
    const get = await app([alex, sam]);
    expect(householdSchema.parse(await get('/api/household'))).toEqual({ library: 4, labelledByHand: 1, queued: 2 });
  });

  it('says whether there is anything to label', async () => {
    for (const [configured, labelled] of [
      [[alex, sam], true],
      [[alex], false],
    ] as const) {
      const get = await app([...configured]);
      expect(sessionSchema.parse(await get('/api/session'))).toMatchObject({ isAdmin: true, viewer: null, labelled });
    }
  });

  it('counts a viewer’s answers and dates their dossier', async () => {
    const get = await app([alex, sam]);
    expect(summarySchema.parse(await get('/api/summary/alex'))).toEqual({ rated: 0, tastes: 0, tastesToAnswer: 0, dossier: null });

    const [viewer] = await activeViewers(db);
    await writeOpinion(db, { titleId: ids[0]!, viewerId: viewer!.id, opinion: 'liked', updatedAt: new Date() });
    // A skip is no rating, here as on the setup page
    await writeOpinion(db, { titleId: ids[1]!, viewerId: viewer!.id, opinion: 'skip', updatedAt: new Date() });
    await addDossierVersion(db, { viewerId: viewer!.id, body: 'Likes films.', note: '', source: 'manual' });
    const found = summarySchema.parse(await get('/api/summary/alex'));
    expect(found).toMatchObject({ rated: 1, tastes: 0 });
    expect(found.dossier).toEqual(expect.any(String));
  });
});
