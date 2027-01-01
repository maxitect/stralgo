import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recommendationItems, recommendationRuns, titles, verdicts, viewers } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { readVerdictHistory } from '../db/verdicts.js';
import { ensureViewers } from '../db/viewers.js';
import { exportVerdicts, importVerdicts } from './verdicts.js';
import { instanceDb } from '../db/index.js';

const db = useTestDb();

const film = 'tt9900001';
const header = 'imdb_id,viewer,run_at,row_id,verdict,answered_at';
const [runAt, first, second] = ['2026-03-02T06:00:00.123Z', '2026-03-02T20:00:00.000Z', '2026-03-02T20:00:01.000Z'];
let directory: string;

const file = async (...lines: string[]) => {
  const path = join(directory, 'verdicts.csv');
  await writeFile(path, `${lines.join('\n')}\n`);
  return path;
};
// The command writes below the working directory
const exported = async () => {
  const home = process.cwd();
  process.chdir(directory);
  await exportVerdicts(db).finally(() => process.chdir(home));
  const out = join(directory, '.private/labels');
  const [name] = (await readdir(out)).sort().slice(-1);
  return join(out, name!);
};
// As another database: its runs and verdicts are its own
const elsewhere = () => instanceDb().execute(sql`truncate verdicts, recommendation_items, recommendation_runs restart identity cascade`);
const shown = async () => (await readVerdictHistory(db)).map(({ titleId, viewerId, runAt, rowId, verdict, answeredAt }) => ({
    titleId,
    viewerId,
    runAt,
    rowId,
    verdict,
    answeredAt,
  }));

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  directory = await mkdtemp(join(tmpdir(), 'verdicts-'));
  await ensureViewers(db, { viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }] });
  await db.insert(titles).values({ imdbId: film, name: 'Film', type: 'movie' });
});

describe('verdicts export and import', () => {
  it('carries the history into a database that does not have the run', async () => {
    const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded', createdAt: new Date(runAt) }).returning();
    await db.insert(recommendationItems).values({ runId: run!.id, rowId: 'picks', rank: 1, titleId: film, reason: 'Because' });
    const [viewer] = await db.select().from(viewers);
    const base = { viewerId: viewer!.id, titleId: film, runId: run!.id };
    await db.insert(verdicts).values([
      { ...base, verdict: 'seen', answeredAt: new Date(first) },
      { ...base, verdict: null, answeredAt: new Date(second) },
    ]);
    const before = await shown();
    const path = await exported();
    expect(await readFile(path, 'utf8')).toBe(
      `${header}\n${film},alex,${runAt},picks,seen,${first}\n${film},alex,${runAt},picks,,${second}\n`,
    );

    await elsewhere();
    await importVerdicts(db, [path]);
    expect(await shown()).toEqual(before);
    expect((await readVerdictHistory(db)).map((row) => row.runId)).toEqual([null, null]);
    await importVerdicts(db, [path]);
    expect(await shown()).toEqual(before);
    expect(console.log).toHaveBeenLastCalledWith(expect.stringContaining('2 lines read, 0 written'));
  });

  it('adds nothing to the database it came from, whose runs have times to the microsecond', async () => {
    const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' }).returning();
    await db.execute(sql`update recommendation_runs set created_at = '2026-03-02T06:00:00.123789Z'`);
    await db.insert(recommendationItems).values({ runId: run!.id, rowId: 'picks', rank: 1, titleId: film, reason: 'Because' });
    const [viewer] = await db.select().from(viewers);
    await db.insert(verdicts).values({ viewerId: viewer!.id, titleId: film, runId: run!.id, verdict: 'yes', answeredAt: new Date(first) });
    await importVerdicts(db, [await exported()]);
    expect(await readVerdictHistory(db)).toMatchObject([{ runId: run!.id }]);
  });

  it('skips a title this database does not hold, with a count', async () => {
    await importVerdicts(db, [await file(header, `tt9999999,sam,${runAt},because,no,${first}`)]);
    expect(console.log).toHaveBeenLastCalledWith(expect.stringContaining('0 written, 1 for titles not in this database'));
  });

  it.each([
    ['an unknown viewer', `${film},jo,${runAt},picks,yes,${first}`],
    ['an unknown verdict', `${film},alex,${runAt},picks,liked,${first}`],
    ['an unknown row', `${film},alex,${runAt},top-picks,yes,${first}`],
    ['a time in the future', `${film},alex,${runAt},picks,yes,2999-01-01T00:00:00.000Z`],
    ['a missing column', `${film},alex,${runAt},picks,yes`],
  ])('writes nothing where a line has %s', async (_, line) => {
    await expect(importVerdicts(db, [await file(header, `${film},alex,${runAt},picks,yes,${first}`, line)])).rejects.toThrow('line 3');
    expect(await readVerdictHistory(db)).toEqual([]);
  });

  it('refuses another file', async () => {
    await expect(importVerdicts(db, [await file('imdb_id,viewer,opinion')])).rejects.toThrow('Line 1');
  });
});
