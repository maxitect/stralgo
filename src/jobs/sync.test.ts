import { readFileSync } from 'node:fs';
import { asc, desc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { withJobRun } from '../db/job-run.js';
import { jobRuns, libraryItems, librarySnapshots, titles, titleSources } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { libraryItemSchema } from '../sources/stremio.js';
import { sync } from './sync.js';

const db = useTestDb();

const load = (file: string) =>
  z.array(libraryItemSchema).parse(JSON.parse(readFileSync(`fixtures/stremio/${file}`, 'utf8')));
const today = load('library.json');
const nextDay = load('library-next-day.json');
const imdbItems = today.filter((item) => item._id.startsWith('tt'));
const ids = imdbItems.map((item) => item._id).sort();

const run = (items: typeof today) => withJobRun(db, 'sync', () => sync(db, async () => items));

const lastRun = async () => (await db.select().from(jobRuns).orderBy(desc(jobRuns.id)).limit(1))[0];
const snapshots = () => db.select().from(librarySnapshots).orderBy(asc(librarySnapshots.id));
const contents = async () => ({
  titles: await db.select().from(titles).orderBy(asc(titles.imdbId)),
  sources: await db.select().from(titleSources).orderBy(asc(titleSources.titleId), asc(titleSources.source)),
  items: await db.select().from(libraryItems).orderBy(asc(libraryItems.titleId)),
  snapshots: await snapshots(),
});

beforeEach(() => {
  vi.stubEnv('STREMIO_AUTH_KEY', 'dummy-key');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('sync', () => {
  it('imports every IMDb item on the first run, removed ones included', async () => {
    await run(today);
    const after = await contents();

    expect(after.items.map((row) => row.titleId)).toEqual(ids);
    expect(after.snapshots.map((row) => row.titleId).sort()).toEqual(ids);
    expect(after.titles.map((row) => row.imdbId)).toEqual(ids);
    expect(after.sources.map((row) => [row.titleId, row.source])).toEqual(ids.map((id) => [id, 'library']));
    const removed = imdbItems.filter((item) => item.removed).length;
    expect(removed).toBeGreaterThan(0);
    expect(after.items.filter((row) => row.removed)).toHaveLength(removed);
    expect(await lastRun()).toMatchObject({
      outcome: 'succeeded',
      rowsRead: today.length,
      rowsWritten: ids.length,
      rowsSkipped: today.length - ids.length,
    });
  });

  it('writes nothing the second time', async () => {
    await run(today);
    const before = await contents();
    await run(today);

    expect(await contents()).toEqual(before);
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsRead: today.length, rowsWritten: 0 });
  });

  it('appends one snapshot for each changed or new item and keeps the earlier ones', async () => {
    await run(today);
    const before = await snapshots();
    await run(nextDay);
    const after = await snapshots();

    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(before.length).map((row) => row.titleId).sort()).toEqual(['tt9900006', 'tt9900015', 'tt9900031']);
    const [film] = await db.select().from(libraryItems).where(eq(libraryItems.titleId, 'tt9900006'));
    expect(film).toMatchObject({ timeOffset: 5280000, mtime: new Date('2026-12-21T20:00:00Z') });
    expect(await db.$count(libraryItems)).toBe(ids.length + 1);
    expect(await lastRun()).toMatchObject({ rowsWritten: 3 });
  });

  it('writes nothing when only mtime changes', async () => {
    await run(today);
    const before = await contents();
    await run(today.map((item) => ({ ...item, _mtime: '2026-12-22T20:00:00.000Z' })));

    expect(await contents()).toEqual(before);
  });

  it('fails without writing when fewer than half the stored items come back', async () => {
    await run(today);
    const before = await contents();
    // A tenth of the items, one of them changed
    const truncated = nextDay.filter((item) => item._id === 'tt9900006').concat(today.slice(0, 2));

    await expect(run(truncated)).rejects.toThrow(`3 items but ${ids.length} are stored`);
    expect(await contents()).toEqual(before);
    expect(await lastRun()).toMatchObject({ outcome: 'failed', rowsWritten: 0 });
  });

  it('fails on an empty response', async () => {
    await run(today);
    await expect(run([])).rejects.toThrow('nothing written');
  });

  it('leaves an item that is no longer returned, and logs how many', async () => {
    await run(today);
    const before = await contents();
    await run(today.filter((item) => item._id !== 'tt9900006'));

    expect(await contents()).toEqual(before);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('1 stored items'));
  });

  it('adds the library source to a known title without overwriting an enriched one', async () => {
    await db.insert(titles).values([
      { imdbId: 'tt9900001', name: 'Enriched name', type: 'series', enrichedAt: new Date() },
      { imdbId: 'tt9900002', name: 'Early name', type: 'series' },
    ]);
    await db.insert(titleSources).values({ titleId: 'tt9900001', source: 'tmdb_related' });
    await run(today);

    const rows = await db.select().from(titles).orderBy(asc(titles.imdbId)).limit(2);
    expect(rows).toMatchObject([
      { name: 'Enriched name', type: 'series' },
      { name: 'Harbour of Glass', type: 'movie' },
    ]);
    expect(await db.$count(titleSources, eq(titleSources.titleId, 'tt9900001'))).toBe(2);
    const [item] = await db.select().from(libraryItems).where(eq(libraryItems.titleId, 'tt9900001'));
    expect(item?.stremioType).toBe('movie');
  });

  it('does not overwrite the type of a title that has a TMDB id but is not enriched yet', async () => {
    await db.insert(titles).values({ imdbId: 'tt9900001', tmdbId: 1, name: 'TMDB name', type: 'series' });
    await run(today);

    const [row] = await db.select().from(titles).where(eq(titles.imdbId, 'tt9900001'));
    expect(row).toMatchObject({ name: 'TMDB name', type: 'series', tmdbId: 1, enrichedAt: null });
  });

  it('skips an IMDb item that is neither a film nor a series, logging its type alone', async () => {
    await run(today);
    const before = await contents();
    const [first, ...rest] = today;
    const added = { ...first!, _id: 'tt9900099', name: 'The Unlisted Channel', type: 'channel' };
    await run([{ ...first!, type: 'tv' }, ...rest, added]);

    expect(await contents()).toEqual(before);
    expect(await lastRun()).toMatchObject({
      outcome: 'succeeded',
      rowsRead: today.length + 1,
      rowsWritten: 0,
      rowsSkipped: today.length - ids.length + 2,
    });
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      'sync: 2 items with an IMDb id skipped, neither movie nor series: tv, channel',
    );
  });

  it('fails without writing when an item is malformed', async () => {
    const [first, ...rest] = today;
    const malformed = { ...first!, state: { ...first!.state, duration: '6600000' } };
    vi.stubGlobal('fetch', async () => Response.json({ result: [malformed, ...rest] }));

    await expect(withJobRun(db, 'sync', () => sync(db))).rejects.toThrow('duration');
    expect(await db.$count(titles)).toBe(0);
    expect(await lastRun()).toMatchObject({ outcome: 'failed' });
  });

  it('logs counts and no title', async () => {
    await run(today);
    expect(console.log).toHaveBeenCalledExactlyOnceWith(
      `sync: ${today.length} fetched, ${ids.length} new, 0 changed, 0 unchanged, 2 skipped (not an IMDb film or series)`,
    );
  });

  it('fails with a clear message without the auth key', async () => {
    vi.stubEnv('STREMIO_AUTH_KEY', undefined);
    const fetchItems = vi.fn(async () => today);

    await expect(withJobRun(db, 'sync', () => sync(db, fetchItems))).rejects.toThrow('STREMIO_AUTH_KEY is not set');
    expect(fetchItems).not.toHaveBeenCalled();
    expect(await lastRun()).toMatchObject({ outcome: 'failed' });
  });
});
