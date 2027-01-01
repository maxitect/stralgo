import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { opinion, titleOpinions, titles } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { exportOpinions, importOpinions } from './opinions.js';

const db = useTestDb();

const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const [first, second] = ['tt9900001', 'tt9900002'] as const;
const before = 'imdb_id,viewer,opinion,created_at,updated_at';
const header = `${before},confirmed_at`;
const [early, late] = ['2026-01-01T00:00:00.123Z', '2026-02-02T00:00:00.456Z'];
let directory: string;

const rows = () => db.select().from(titleOpinions).orderBy(asc(titleOpinions.titleId), asc(titleOpinions.viewerId));
const file = async (...lines: string[]) => {
  const path = join(directory, 'opinions.csv');
  await writeFile(path, `${lines.join('\n')}\n`);
  return path;
};
// The command writes below the working directory
const exported = async () => {
  const home = process.cwd();
  process.chdir(directory);
  await exportOpinions(db).finally(() => process.chdir(home));
  const out = join(directory, '.private/labels');
  const [name] = (await readdir(out)).sort().slice(-1);
  return join(out, name!);
};

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  directory = await mkdtemp(join(tmpdir(), 'opinions-'));
  await ensureViewers(db, { viewers: [alex, sam] });
  await db.insert(titles).values([first, second].map((imdbId) => ({ imdbId, name: imdbId, type: 'movie' as const })));
});

describe('opinions export and import', () => {
  const answers = [
    { titleId: first, viewerId: 1, opinion: 'favourite' as const, createdAt: new Date(early), updatedAt: new Date(late) },
    { titleId: first, viewerId: 2, opinion: 'skip' as const, createdAt: new Date(early), updatedAt: new Date(early) },
    { titleId: second, viewerId: 1, opinion: 'not_interested' as const, createdAt: new Date(late), updatedAt: new Date(late) },
  ];

  it('round-trips every answer with its times', async () => {
    await db.insert(titleOpinions).values(answers);
    const held = await rows();
    const path = await exported();
    expect(await readFile(path, 'utf8')).toContain(`${first},alex,favourite,${early},${late}`);
    await db.delete(titleOpinions);
    await importOpinions(db, [path]);
    expect(await rows()).toEqual(held);
    await importOpinions(db, [path]);
    expect(await rows()).toEqual(held);
    expect(console.log).toHaveBeenLastCalledWith(expect.stringContaining('3 answers read, 0 written'));
  });

  it('round-trips every level, those looked at again and those not', async () => {
    const ids = opinion.enumValues.flatMap((_, i) => [`tt99001${10 + i}`, `tt99002${10 + i}`]);
    await db.insert(titles).values(ids.map((imdbId) => ({ imdbId, name: imdbId, type: 'movie' as const })));
    await db.insert(titleOpinions).values(
      ids.map((titleId, i) => ({
        titleId,
        viewerId: 1,
        opinion: opinion.enumValues[Math.floor(i / 2)]!,
        createdAt: new Date(early),
        updatedAt: new Date(early),
        confirmedAt: i % 2 ? new Date(late) : null,
      })),
    );
    const held = await rows();
    const path = await exported();
    await db.delete(titleOpinions);
    await importOpinions(db, [path]);
    expect(await rows()).toEqual(held);
  });

  it('takes a file from before the present levels, whose answers wait to be looked at again', async () => {
    await importOpinions(db, [await file(before, `${first},alex,liked,${early},${late}`)]);
    expect(await rows()).toMatchObject([{ opinion: 'liked', createdAt: new Date(early), updatedAt: new Date(late), confirmedAt: null }]);
  });

  it('keeps an answer that was looked at again after the file was written', async () => {
    const looked = { ...answers[0]!, opinion: 'loved' as const, confirmedAt: new Date('2026-04-04T00:00:00Z') };
    await db.insert(titleOpinions).values(looked);
    await importOpinions(db, [await file(before, `${first},alex,liked,${early},2026-03-03T00:00:00.000Z`)]);
    expect(await rows()).toMatchObject([looked]);
  });

  it('keeps a newer answer and replaces an older one', async () => {
    await db.insert(titleOpinions).values(answers);
    await importOpinions(db, [await file(before, `${first},alex,disliked,${early},${early}`, `${second},alex,liked,${early},2026-03-03T00:00:00.000Z`)]);
    expect((await rows()).map((row) => row.opinion)).toEqual(['favourite', 'skip', 'liked']);
  });

  it.each([
    ['an unknown viewer', `${second},jo,liked,${early},${early},`],
    ['an unknown answer', `${second},alex,adored,${early},${early},`],
    ['a time in the future', `${second},alex,liked,${early},2999-01-01T00:00:00.000Z,`],
    ['a look before the answer', `${second},alex,liked,${early},${late},${early}`],
    ['a repeated title and viewer', `${first},alex,liked,${early},${early},`],
  ])('writes nothing for %s', async (_, line) => {
    const path = await file(header, `${first},alex,liked,${early},${early},`, line);
    await expect(importOpinions(db, [path])).rejects.toThrow(/line 3/i);
    expect(await rows()).toEqual([]);
  });

  it('leaves out a title this database does not hold', async () => {
    await importOpinions(db, [await file(before, `tt9999999,alex,liked,${early},${early}`, `${first},sam,liked,${early},${early}`)]);
    expect(await rows()).toHaveLength(1);
    expect(console.log).toHaveBeenLastCalledWith(expect.stringContaining('1 written, 1 for titles not in this database'));
  });
});
