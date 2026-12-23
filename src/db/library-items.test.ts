import { describe, expect, it, beforeEach } from 'vitest';
import { libraryItems, librarySnapshots, titles } from './schema/index.js';
import { useTestDb } from './test-db.js';

const db = useTestDb();

const titleId = 'tt9900001';
const snapshot = (timesWatched: number, capturedAt: string): typeof librarySnapshots.$inferInsert => ({
  titleId,
  name: 'First Film',
  stremioType: 'movie',
  removed: false,
  temp: false,
  mtime: new Date(Date.UTC(2026, 0, 1)),
  timeWatched: 0,
  timeOffset: 0,
  duration: 0,
  overallTimeWatched: 0,
  timesWatched,
  flaggedWatched: 0,
  capturedAt: new Date(capturedAt),
});
const current = async () => (await db.select().from(libraryItems)).map((item) => item.timesWatched);

beforeEach(async () => {
  await db.insert(titles).values({ imdbId: titleId, name: 'First Film', type: 'movie' });
});

describe('library_items', () => {
  it('shows the latest snapshot of a title, whatever the order of insertion', async () => {
    await db.insert(librarySnapshots).values(snapshot(2, '2026-02-02T00:00:00Z'));
    await db.insert(librarySnapshots).values(snapshot(1, '2026-02-01T00:00:00Z'));
    expect(await current()).toEqual([2]);
  });

  it('shows the later insertion of two snapshots that share a time', async () => {
    for (const times of [1, 2]) await db.insert(librarySnapshots).values(snapshot(times, '2026-02-01T00:00:00Z'));
    expect(await current()).toEqual([2]);
  });

  it('cannot be written', async () => {
    await db.insert(librarySnapshots).values(snapshot(1, '2026-02-01T00:00:00Z'));
    const writes = [
      `insert into library_items (title_id) values ('${titleId}')`,
      'update library_items set times_watched = 9',
      'delete from library_items',
    ];
    // PostgreSQL does not write through a DISTINCT ON view
    for (const statement of writes) await expect(db.execute(statement)).rejects.toMatchObject({ cause: { code: '55000' } });
    expect(await current()).toEqual([1]);
  });
});
