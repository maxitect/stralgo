import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { titles, versionRuns, versionTitles, versionVerdicts, viewers } from './schema/index.js';
import { useTestDb } from './test-db.js';
import { addVersionRun, addVersionVerdict, latestVersionRun, readVersionAnswers } from './versions.js';
import { ensureViewers } from './viewers.js';

const db = useTestDb();

const film = 'tt9900001';
const answeredAt = new Date('2026-03-02T20:00:00.000Z');
let viewerId: number;

beforeEach(async () => {
  await ensureViewers(db, { viewers: [{ slug: 'alex', name: 'Alex' }] });
  await db.insert(titles).values([film, 'tt9900002'].map((imdbId) => ({ imdbId, name: imdbId, type: 'movie' as const })));
  viewerId = (await db.select().from(viewers))[0]!.id;
  await addVersionRun(db, 'standard', [{ viewerId, titleId: film, side: 'version' }]);
});

const answer = async (verdict: 'yes' | 'no' | null, at = answeredAt) =>
  addVersionVerdict(db, { versionRunId: (await latestVersionRun(db))!.id, viewerId, titleId: film, verdict, answeredAt: at });

describe('the history of versions', () => {
  it('counts the verdict tapped last, with the side of its comparison, and none once taken back', async () => {
    await answer('yes');
    await answer('yes');
    await answer('no', new Date(answeredAt.getTime() + 1));
    expect(await db.select().from(versionVerdicts)).toHaveLength(2);
    expect(await readVersionAnswers(db, [viewerId])).toMatchObject([{ version: 'standard', side: 'version', verdict: 'no' }]);
    await answer(null, new Date(answeredAt.getTime() + 2));
    expect(await readVersionAnswers(db, [viewerId])).toEqual([]);
  });

  it('keeps one answer a title and version over comparisons, on the side that held it then', async () => {
    await answer('yes');
    await addVersionRun(db, 'standard', [{ viewerId, titleId: film, side: 'present' }]);
    await answer('no', new Date(answeredAt.getTime() + 1));
    expect(await readVersionAnswers(db, [viewerId])).toMatchObject([{ side: 'present', verdict: 'no' }]);
    expect(await db.select().from(versionRuns)).toHaveLength(2);
  });

  it('takes a verdict only on a title the comparison asks the viewer about', async () => {
    const run = (await latestVersionRun(db))!.id;
    await expect(
      addVersionVerdict(db, { versionRunId: run, viewerId, titleId: 'tt9900002', verdict: 'yes', answeredAt }),
    ).rejects.toMatchObject({ cause: { code: '23503' } });
  });

  it.each(['version_runs', 'version_titles', 'version_verdicts'])('refuses a change to %s', async (table) => {
    await answer('yes');
    for (const statement of [sql`delete from ${sql.identifier(table)}`, sql`update ${sql.identifier(table)} set ${sql.identifier(table === 'version_runs' ? 'created_at' : 'title_id')} = ${sql.identifier(table === 'version_runs' ? 'created_at' : 'title_id')}`]) {
      await expect(db.execute(statement)).rejects.toMatchObject({ cause: { code: '23001' } });
    }
    expect(await db.select().from(versionTitles)).toHaveLength(1);
  });
});
