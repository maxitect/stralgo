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
import type { ViewerTaste } from '../engine/score.js';

/** One viewer's taste for every candidate, rescaled over them (SPEC §6.2). */
export type TasteOf = (
  profile: ReturnType<typeof buildProfile>,
  vectors: ReadonlyMap<string, ArrayLike<number>>,
  candidateIds: readonly string[],
) => ViewerTaste;

/** Writes a new recommendation run holding the rows of the day in the configured time zone (SPEC §2.3). */
export async function rebuild({
  now = new Date(),
  timezone = loadConfig().timezone,
  tasteOf = (() => new Map()) as TasteOf,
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
  // Only what some row could hold: the whole catalogue's vectors would not fit in the container with room to spare
  const candidates = catalogue.filter((title) => eligible(title, { ...context, viewerIds: [] }, today).eligible);
  const candidateIds = candidates.map((candidate) => candidate.imdbId);
  const vectors = new Map<string, ArrayLike<number>>(await readPackedVectors(candidateIds));
  for (const { titleId, vector } of inputs.titles) if (vector) vectors.set(titleId, vector);

  const household = inputs.viewers.map((viewer) => ({
    id: viewer.id,
    slug: viewer.slug,
    taste: tasteOf(buildProfile(viewer, inputs, today), vectors, candidateIds),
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
