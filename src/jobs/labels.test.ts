import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { externalWatches, librarySnapshots, titleAudiences, titleAudienceViewers, titles, viewers } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { writeLabel } from '../db/labels.js';
import { exportLabels, importLabels } from './labels.js';

const db = useTestDb();

const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const [first, second] = ['tt9900001', 'tt9900002'] as const;
let directory: string;

const state = async () => ({
  audiences: (await db.select().from(titleAudiences)).map(({ titleId, source }) => `${titleId} ${source}`).sort(),
  members: (await db.select().from(titleAudienceViewers)).map((row) => `${row.titleId} ${row.viewerId}`).sort(),
  seen: (await db.select().from(externalWatches)).map((row) => `${row.titleId} ${row.viewerId}`).sort(),
});
const clear = async () => {
  await db.delete(externalWatches);
  await db.delete(titleAudiences);
};
const file = async (...lines: string[]) => {
  const path = join(directory, 'labels.csv');
  await writeFile(path, `${lines.join('\n')}\n`);
  return path;
};

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  directory = await mkdtemp(join(tmpdir(), 'labels-'));
  await ensureViewers(db, { viewers: [alex, sam] });
  await db.insert(titles).values([first, second].map((imdbId) => ({ imdbId, name: imdbId, type: 'movie' as const })));
  await db.insert(librarySnapshots).values(
    [first, second].map((titleId) => ({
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
});

describe('labels', () => {
  it('round-trips manual audiences and their watches outside Stremio', async () => {
    const [a, s] = (await db.select().from(viewers).orderBy(viewers.position)).map(({ id }) => id);
    await writeLabel(db, first, [a!, s!], [a!, s!]);
    await writeLabel(db, second, [s!], []);
    const before = await state();

    const cwd = process.cwd();
    process.chdir(directory);
    try {
      await exportLabels(db);
      const [name] = await readdir('.private/labels');
      const path = join('.private/labels', name!);
      expect(await readFile(path, 'utf8')).toBe(
        `imdb_id,viewer,seen_before\n${first},alex,true\n${first},sam,true\n${second},sam,false\n`,
      );
      await clear();
      await importLabels(db, [path]);
    } finally {
      process.chdir(cwd);
    }
    expect(await state()).toEqual(before);
  });

  it('round-trips a title that nobody watched, as a line with no viewer', async () => {
    const [a] = (await db.select().from(viewers).orderBy(viewers.position)).map(({ id }) => id);
    await writeLabel(db, first, 'nobody', []);
    await writeLabel(db, second, [a!], []);
    const before = await state();

    const cwd = process.cwd();
    process.chdir(directory);
    try {
      await exportLabels(db);
      const [name] = await readdir('.private/labels');
      const path = join('.private/labels', name!);
      expect(await readFile(path, 'utf8')).toBe(`imdb_id,viewer,seen_before\n${first},,false\n${second},alex,false\n`);
      await clear();
      await importLabels(db, [path]);
      expect(await state()).toEqual(before);
      expect((await db.select().from(titleAudiences)).filter(({ nobody }) => nobody).map(({ titleId }) => titleId)).toEqual([first]);
      await importLabels(db, [path]);
    } finally {
      process.chdir(cwd);
    }
    expect(console.log).toHaveBeenLastCalledWith('labels:import: 2 titles read, 0 written, 0 not in this database');
  });

  it.each([
    ['a viewer beside nobody', [`${first},,false`, `${first},alex,false`]],
    ['nobody beside a viewer', [`${first},alex,false`, `${first},,false`]],
    ['nobody marked as having seen it', [`${second},alex,false`, `${first},,true`]],
  ])('rejects %s and writes nothing', async (_, lines) => {
    const path = await file('imdb_id,viewer,seen_before', ...lines);
    await expect(importLabels(db, [path])).rejects.toThrow(/line 3/i);
    expect(await state()).toEqual({ audiences: [], members: [], seen: [] });
  });

  it('writes nothing when nothing changed', async () => {
    const path = await file('imdb_id,viewer,seen_before', `${first},alex,true`);
    await importLabels(db, [path]);
    const decided = await db.select().from(titleAudiences);
    await importLabels(db, [path]);
    expect(await db.select().from(titleAudiences)).toEqual(decided);
  });

  it('skips a title the database does not hold', async () => {
    await importLabels(db, [await file('imdb_id,viewer,seen_before', 'tt9999999,alex,false', `${first},alex,false`)]);
    expect((await state()).audiences).toEqual([`${first} manual`]);
    expect(console.log).toHaveBeenLastCalledWith('labels:import: 2 titles read, 1 written, 1 not in this database');
  });

  it.each([
    ['an unknown slug', `${second},nobody,false`],
    ['a repeated line', `${first},alex,false`],
    ['a flag that is neither true nor false', `${second},alex,yes`],
    ['a non-IMDb id', 'kitsu:1,alex,false'],
    ['a missing column', `${second},alex`],
  ])('rejects %s and writes nothing', async (_, line) => {
    const path = await file('imdb_id,viewer,seen_before', `${first},alex,false`, line);
    await expect(importLabels(db, [path])).rejects.toThrow(/line 3/i);
    expect(await state()).toEqual({ audiences: [], members: [], seen: [] });
  });

  it('refuses with one viewer', async () => {
    await ensureViewers(db, { viewers: [alex] });
    await expect(exportLabels(db)).rejects.toThrow('nothing to label');
    await expect(importLabels(db, [await file('imdb_id,viewer,seen_before')])).rejects.toThrow('nothing to label');
  });
});
