import { eq } from 'drizzle-orm';
import { loadConfig } from '../config.js';
import { loadSettings } from '../db/settings.js';
import { localDate } from '../day.js';
import { latestPicks, picksSince } from '../db/curator.js';
import { readDismissals } from '../db/dismissals.js';
import { readPackedVectors } from '../db/embeddings.js';
import { getDb } from '../db/index.js';
import { readCredits, readNames } from '../db/people.js';
import { loadRowsInputs } from '../db/rows-inputs.js';
import { recommendationItems, recommendationOffTastePicks, recommendationRuns } from '../db/schema/index.js';
import { typeClusters } from '../engine/diversity.js';
import { eligible } from '../engine/eligibility.js';
import { engagement } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { peopleAffinity, viewerPeople } from '../engine/people.js';
import { answer, buildProfile } from '../engine/profile.js';
import { assembleRows, curatorSets, reason } from '../engine/rows.js';
import { viewerTaste } from '../engine/score.js';
import { neverTitles, viewerConcepts } from '../engine/tastes.js';

/** The current run's picks and those still in the window, dated by the day in the time zone. None without a curator. */
async function readPicks(enabled: boolean, timezone: string, today: Date) {
  if (!enabled) return { picks: [], recentPicks: [] };
  const dated = ({ titleId, viewerId, reason, pickedAt }: Awaited<ReturnType<typeof latestPicks>>[number]) => ({
    // A valid pick always has its title
    titleId: titleId!,
    viewerId,
    reason,
    pickedAt: localDate(timezone, pickedAt),
  });
  const since = new Date(today.getTime() - params.curator_window_weeks * 7 * 86_400_000);
  return {
    picks: (await latestPicks()).map(dated),
    recentPicks: (await picksSince(since)).map(dated),
  };
}

type Loaded = Awaited<ReturnType<typeof loadRowsInputs>>;

type HouseholdInput = {
  inputs: Loaded['inputs'];
  types: ReadonlyMap<string, Loaded['catalogue'][number]['type']>;
  vectors: ReadonlyMap<string, ArrayLike<number>>;
  credits: Awaited<ReturnType<typeof readCredits>>;
  favourites: readonly (Pick<Loaded['favourites'][number], 'viewerId' | 'personId'> & Partial<Pick<Loaded['favourites'][number], 'answer'>>)[];
  tastes: {
    less: readonly Pick<Loaded['tastes']['less'][number], 'viewerId' | 'personId'>[];
    concepts: readonly Pick<Loaded['tastes']['concepts'][number], 'viewerId' | 'concept' | 'answer'>[];
    byConcept: ReadonlyMap<string, ReadonlySet<string>>;
  };
  /** The titles each viewer's own rows may hold, cooling ones among them. */
  eligibleIds: (viewerId: number) => string[];
};

/** What `assembleRows` knows of each viewer on the day. */
export function household({ inputs, types, vectors, credits, favourites, tastes, eligibleIds }: HouseholdInput, today: Date) {
  return inputs.viewers.map((viewer) => {
    const profile = buildProfile(viewer, inputs, today);
    // Taste is a percentile among the titles the viewer's own rows may hold, as the backtest ranks it (SPEC §6.2)
    const taste = viewerTaste(
      profile,
      vectors,
      eligibleIds(viewer.id),
    );
    // A reason says "you liked", so it names only what the viewer watched or said they liked (SPEC §6.9)
    const interested = new Set(
      inputs.titles.flatMap((title) => (answer(title, viewer.id)?.opinion === 'interested' ? [title.titleId] : [])),
    );
    const nameable = new Set(
      profile.exemplars.flatMap(({ titleId, kind }) => (kind === 'watchlist' || interested.has(titleId) ? [] : [titleId])),
    );
    return {
      id: viewer.id,
      slug: viewer.slug,
      clusters: {
        ...typeClusters(profile.exemplars, (titleId) => types.get(titleId), vectors),
        mixed: profile.clusters,
      },
      people: viewerPeople(
        peopleAffinity(
          profile,
          credits,
          favourites.filter((favourite) => favourite.viewerId === viewer.id),
          tastes.less.filter((taste) => taste.viewerId === viewer.id),
        ),
        credits,
      ),
      concepts: viewerConcepts(
        tastes.concepts.filter((taste) => taste.viewerId === viewer.id),
        tastes.byConcept,
      ),
      taste: new Map(
        [...taste].map(([titleId, match]) => [
          titleId,
          { ...match, exemplars: match.exemplars.filter((exemplar) => nameable.has(exemplar.titleId)) },
        ]),
      ),
    };
  });
}

type Options = { now?: Date; timezone?: string; curator?: ReturnType<typeof loadConfig>['curator'] };

/** Writes a new recommendation run holding the rows of the day in the configured time zone (SPEC §2.3). */
export async function rebuild({ now = new Date(), timezone: zone, curator: given }: Options = {}) {
  // Both given, nothing is read: a caller with no configuration file has them
  const settings = zone && given ? undefined : await loadSettings();
  const timezone = zone ?? settings!.timezone;
  const curator = given ?? settings!.curator;
  const today = localDate(timezone, now);
  const { inputs, catalogue, poolMeans, favourites, tastes, impressions } = await loadRowsInputs();
  if (!inputs.viewers.length) throw new Error('No active viewer: nothing to rank for');

  const context = {
    library: new Map(
      inputs.titles.flatMap(({ titleId, item, snapshots, episodes }) =>
        item ? [[titleId, engagement(item, snapshots, episodes, today).kind] as const] : [],
      ),
    ),
    dismissals: await readDismissals(),
    never: neverTitles(tastes.never.people, tastes.never.concepts, tastes.never.credits, tastes.byConcept),
    seenElsewhere: inputs.titles.filter((title) => title.seen.length),
    opinions: inputs.titles.flatMap(({ titleId, opinions }) => (opinions ?? []).map((one) => ({ ...one, titleId }))),
    ...(await readPicks(curator.enabled, timezone, today)),
    poolMeans,
  };
  const { exempt, sentences } = curatorSets(context, today);
  // Cooldown is left to the assembly: a cooling title keeps its place among the taste percentiles
  const eligibleFor = (viewerIds: number[]) =>
    catalogue.filter((title) => eligible(title, { ...context, curatorPicks: exempt, viewerIds, cooling: new Set() }, today).eligible);
  // Only what some row could hold: the whole catalogue's vectors would not fit in the container with room to spare
  const candidates = eligibleFor([]);
  const vectors = new Map<string, ArrayLike<number>>(
    await readPackedVectors(candidates.map((candidate) => candidate.imdbId)),
  );
  for (const { titleId, vector } of inputs.titles) if (vector) vectors.set(titleId, vector);

  const types = new Map(catalogue.map((title) => [title.imdbId, title.type]));
  const credits = await readCredits([
    ...new Set([...candidates.map((candidate) => candidate.imdbId), ...inputs.titles.map((title) => title.titleId)]),
  ]);

  const viewers = household(
    { inputs, types, vectors, credits, favourites, tastes, eligibleIds: (viewerId) => eligibleFor([viewerId]).map((c) => c.imdbId) },
    today,
  );
  const rows = assembleRows(
    { ...context, viewers, candidates, titles: inputs.titles, vectors, impressions },
    today,
  );

  const names = new Map(catalogue.map((title) => [title.imdbId, title.name]));
  const subjectNames = new Map(tastes.concepts.map((taste) => [taste.concept, taste.name]));
  const personNames = await readNames(rows.flatMap(({ items }) => items.flatMap(({ person }) => person?.personId ?? [])));
  const placed = rows.flatMap(({ rowId, items }) =>
    items.map((item, index) => ({
      rowId,
      rank: index + 1,
      titleId: item.titleId,
      reason: reason(rowId, item, names, personNames, sentences, subjectNames),
      score: item.total,
      ...item.breakdown,
    })),
  );

  // A run with nothing in it would blank every row. The previous run stays the latest, and the job fails
  if (!placed.length) throw new Error('rebuild: no title to place. Are the ratings and the embeddings loaded?');

  const offTaste = rows.flatMap((row) => row.offTaste ?? []);
  const db = getDb();
  await db.transaction(async (tx) => {
    const [run] = await tx.insert(recommendationRuns).values({ engine: 'hybrid' }).returning();
    await tx.insert(recommendationItems).values(placed.map((item) => ({ ...item, runId: run!.id })));
    if (offTaste.length) {
      await tx.insert(recommendationOffTastePicks).values(offTaste.map((titleId) => ({ titleId, runId: run!.id })));
    }
    await tx.update(recommendationRuns).set({ outcome: 'succeeded' }).where(eq(recommendationRuns.id, run!.id));
  });

  console.log(`rebuild: ${rows.map(({ rowId, items }) => `${items.length} titles in row ${rowId}`).join(', ')}`);
  return { rowsRead: candidates.length, rowsWritten: placed.length };
}
