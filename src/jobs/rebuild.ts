import { eq } from 'drizzle-orm';
import { loadConfig } from '../config.js';
import { localDate } from '../day.js';
import { readPackedVectors } from '../db/embeddings.js';
import { getDb } from '../db/index.js';
import { loadRowsInputs } from '../db/rows-inputs.js';
import { recommendationItems, recommendationRuns } from '../db/schema/index.js';
import { eligible } from '../engine/eligibility.js';
import { engagement } from '../engine/engagement.js';
import { buildProfile } from '../engine/profile.js';
import { assembleRows, reason } from '../engine/rows.js';
import { viewerTaste } from '../engine/score.js';

/** Writes a new recommendation run holding the rows of the day in the configured time zone (SPEC §2.3). */
export async function rebuild({
  now = new Date(),
  timezone = loadConfig().timezone,
} = {}) {
  const today = localDate(timezone, now);
  const { inputs, catalogue, poolMeans } = await loadRowsInputs();
  if (!inputs.viewers.length) throw new Error('No active viewer: nothing to rank for');

  const context = {
    library: new Map(
      inputs.titles.flatMap(({ titleId, item, snapshots, episodes }) =>
        item ? [[titleId, engagement(item, snapshots, episodes, today).kind] as const] : [],
      ),
    ),
    dismissals: [],
    seenElsewhere: inputs.titles.filter((title) => title.seen.length),
    curatorPicks: new Set<string>(),
    poolMeans,
  };
  const eligibleFor = (viewerIds: number[]) =>
    catalogue.filter((title) => eligible(title, { ...context, viewerIds }, today).eligible);
  // Only what some row could hold: the whole catalogue's vectors would not fit in the container with room to spare
  const candidates = eligibleFor([]);
  const vectors = new Map<string, ArrayLike<number>>(
    await readPackedVectors(candidates.map((candidate) => candidate.imdbId)),
  );
  for (const { titleId, vector } of inputs.titles) if (vector) vectors.set(titleId, vector);

  const household = inputs.viewers.map((viewer) => ({
    id: viewer.id,
    slug: viewer.slug,
    // Taste is a percentile among the titles the viewer's own rows may hold, as the backtest ranks it (SPEC §6.2)
    taste: viewerTaste(
      buildProfile(viewer, inputs, today),
      vectors,
      eligibleFor([viewer.id]).map((candidate) => candidate.imdbId),
    ),
  }));
  const rows = assembleRows({ ...context, viewers: household, candidates }, today);

  const names = new Map(catalogue.map((title) => [title.imdbId, title.name]));
  const placed = rows.flatMap(({ rowId, items }) =>
    items.map((item, index) => ({
      rowId,
      rank: index + 1,
      titleId: item.titleId,
      reason: reason(rowId, item, names),
      score: item.total,
      ...item.breakdown,
    })),
  );

  const db = getDb();
  await db.transaction(async (tx) => {
    const [run] = await tx.insert(recommendationRuns).values({ engine: 'hybrid' }).returning();
    if (placed.length) {
      await tx.insert(recommendationItems).values(placed.map((item) => ({ ...item, runId: run!.id })));
    }
    await tx.update(recommendationRuns).set({ outcome: 'succeeded' }).where(eq(recommendationRuns.id, run!.id));
  });

  console.log(`rebuild: ${rows.map(({ rowId, items }) => `${items.length} titles in row ${rowId}`).join(', ')}`);
  return { rowsRead: candidates.length, rowsWritten: placed.length };
}
