import { eq } from 'drizzle-orm';
import { loadConfig } from '../config.js';
import { loadSettings } from '../db/settings.js';
import { localDate } from '../day.js';
import { latestPicks, picksSince } from '../db/curator.js';
import { readDismissals } from '../db/dismissals.js';
import { readPackedVectors } from '../db/embeddings.js';
import type { HouseholdDb } from '../db/index.js';
import { readCredits, readNames } from '../db/people.js';
import { standingPicks } from '../db/picks.js';
import { loadRowsInputs } from '../db/rows-inputs.js';
import { readNeverChecks, writeNeverCandidates } from '../db/tastes.js';
import { favouriteRowItems, recommendationItems, recommendationOffTastePicks, recommendationRuns } from '../db/schema/index.js';
import { typeClusters } from '../engine/diversity.js';
import { eligible } from '../engine/eligibility.js';
import { params } from '../engine/params.js';
import { type LearnedOf, viewerLearned } from '../engine/learned.js';
import { peopleAffinity, viewerPeople } from '../engine/people.js';
import { answer, buildProfile, titleEngagement } from '../engine/profile.js';
import { assembleRows, curatorSets, reason } from '../engine/rows.js';
import { tasteMatcher, viewerTaste } from '../engine/score.js';
import { inLibrary, lovedByOne, wantedUnseen, worthShowing } from '../engine/seen.js';
import { favouriteShelves, isShelfRow } from '../engine/shelves.js';
import type { TasteOf, Version } from '../engine/scales.js';
import { checkCandidates } from '../engine/still-never.js';
import { neverGroups, neverTitles, viewerConcepts } from '../engine/tastes.js';

/** The current run's picks and those still in the window, dated by the day in the time zone. None without a curator. */
async function readPicks(db: HouseholdDb, enabled: boolean, timezone: string, today: Date) {
  if (!enabled) return { picks: [], recentPicks: [] };
  const dated = ({ titleId, viewerId, reason, pickedAt, forOther }: Awaited<ReturnType<typeof latestPicks>>[number]) => ({
    // A valid pick always has its title
    titleId: titleId!,
    viewerId,
    reason,
    forOther,
    pickedAt: localDate(timezone, pickedAt),
  });
  const since = new Date(today.getTime() - params.curator_window_weeks * 7 * 86_400_000);
  return {
    picks: (await latestPicks(db)).map(dated),
    recentPicks: (await picksSince(db, since)).map(dated),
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
  /** How taste is worked out. The rows that are served leave it to the engine's. */
  tasteOf?: TasteOf;
  learnedOf?: LearnedOf;
};

/** What `assembleRows` knows of each viewer on the day. */
export function household(
  { inputs, types, vectors, credits, favourites, tastes, eligibleIds, tasteOf = viewerTaste, learnedOf = viewerLearned }: HouseholdInput,
  today: Date,
) {
  return inputs.viewers.map((viewer) => {
    const profile = buildProfile(viewer, inputs, today);
    // Taste is a percentile among the titles the viewer's own rows may hold, as the backtest ranks it (SPEC §6.2)
    const eligible = eligibleIds(viewer.id);
    const taste = tasteOf(profile, vectors, eligible);
    const learned = params.w_learned === 0 ? undefined : learnedOf(profile, vectors, eligible);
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
      profile,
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
      learned,
      taste: new Map(
        [...taste].map(([titleId, match]) => [
          titleId,
          { ...match, exemplars: match.exemplars.filter((exemplar) => nameable.has(exemplar.titleId)) },
        ]),
      ),
    };
  });
}

/** Of the household's settings, what its rows go by. */
export type DaySettings = Pick<ReturnType<typeof loadConfig>, 'timezone' | 'curator' | 'releaseRegions'>;

/** Those that are not given are read. With all given nothing is, for a caller with no configuration file. */
export async function daySettings(db: HouseholdDb, { timezone, curator, releaseRegions }: Partial<DaySettings>): Promise<DaySettings> {
  if (timezone && curator && releaseRegions) return { timezone, curator, releaseRegions };
  const settings = await loadSettings(db);
  return { timezone: timezone ?? settings.timezone, curator: curator ?? settings.curator, releaseRegions: releaseRegions ?? settings.releaseRegions };
}

type Options = { now?: Date } & Partial<DaySettings>;

/** What the rows of a day are assembled from, read once, so that two versions of the engine can share it. */
export async function loadDay(db: HouseholdDb, today: Date, { timezone, curator, releaseRegions }: DaySettings) {
  const { inputs, catalogue, poolMeans, favourites, tastes, impressions } = await loadRowsInputs(db, releaseRegions);
  if (!inputs.viewers.length) throw new Error('No active viewer: nothing to rank for');

  const stored = await readPicks(db, curator.enabled, timezone, today);
  // Asked again each day: an answer given since the run takes the title out
  const fits = worthShowing(inputs);
  const showing = new Map(
    stored.picks.flatMap(({ titleId, forOther }) => {
      const who = forOther ? fits.get(titleId) : undefined;
      return who ? [[titleId, who] as const] : [];
    }),
  );
  const refused = [tastes.never.people, tastes.never.concepts, tastes.never.credits, tastes.byConcept, tastes.concepts] as const;
  const context = {
    library: new Map(
      inputs.titles.flatMap(({ item, ...title }) =>
        item ? [[title.titleId, titleEngagement({ ...title, item }, today).kind] as const] : [],
      ),
    ),
    dismissals: await readDismissals(db),
    never: neverTitles(...refused),
    seenElsewhere: inputs.titles.filter((title) => title.seen.length),
    wanted: wantedUnseen(inputs),
    lovedByOne: lovedByOne(inputs),
    opinions: inputs.titles.flatMap(({ titleId, opinions }) => (opinions ?? []).map((one) => ({ ...one, titleId }))),
    ...stored,
    showing,
    picked: await standingPicks(db),
    poolMeans,
  };
  const { exempt, sentences } = curatorSets(context, today);
  // Cooldown is left to the assembly: a cooling title keeps its place among the taste percentiles
  const eligibleFor = (viewerIds: number[], lifted = context.lovedByOne, never: typeof context.never = context.never) =>
    catalogue.filter(
      (title) =>
        eligible(title, { ...context, never, lovedByOne: lifted, curatorPicks: exempt, viewerIds, cooling: new Set() }, today).eligible,
    );
  // Only what some row could hold: the whole catalogue's vectors would not fit in the container with room to spare
  const candidates = eligibleFor([], new Map([...context.lovedByOne, ...showing]));
  const vectors = new Map<string, ArrayLike<number>>(
    await readPackedVectors(candidates.map((candidate) => candidate.imdbId)),
  );
  for (const { titleId, vector } of inputs.titles) if (vector) vectors.set(titleId, vector);

  const types = new Map(catalogue.map((title) => [title.imdbId, title.type]));
  const credits = await readCredits([
    ...new Set([...candidates.map((candidate) => candidate.imdbId), ...inputs.titles.map((title) => title.titleId)]),
  ]);

  const loved = <T extends { answer?: string }>(answers: readonly T[]) => answers.filter(({ answer }) => answer === 'favourite');
  const shelves = favouriteShelves(loved(favourites), loved(tastes.concepts), credits, tastes.byConcept);

  /** The viewers by the engine, or with another taste or learner. A version's settings are the caller's to apply. */
  const know = ({ taste, learned }: Version = {}) => {
    const eligibleIds = (viewerId: number) => eligibleFor([viewerId]).map((c) => c.imdbId);
    return household({ inputs, types, vectors, credits, favourites, tastes, eligibleIds, tasteOf: taste, learnedOf: learned }, today);
  };
  const assemble = (version?: Version, viewers = know(version)) =>
    assembleRows({ ...context, viewers, candidates, titles: inputs.titles, vectors, impressions, shelves }, today);

  /** The titles to check each viewer's `never`s by (SPEC §8.3). */
  const neverCandidates = async (viewers: ReturnType<typeof know>) => {
    const groups = neverGroups(...refused);
    const library = inputs.titles.filter(inLibrary).map(({ titleId }) => titleId);
    const found = [];
    for (const { id: viewerId, profile, taste } of viewers) {
      const nevers = groups.get(viewerId);
      if (!nevers) continue;
      const answered = context.opinions.flatMap((one) => (one.viewerId === viewerId ? [one.titleId] : []));
      const match = tasteMatcher(profile, vectors);
      const titleIds = checkCandidates({
        nevers,
        pool: eligibleFor([viewerId], context.lovedByOne, new Map()),
        taste,
        match: (titleId) => {
          const vector = vectors.get(titleId);
          return vector && match(vector, titleId).taste;
        },
        poolMeans,
        taken: new Set([...library, ...answered, ...(await readNeverChecks(db, viewerId)).map(({ titleId }) => titleId)]),
      });
      found.push(...titleIds.map((titleId) => ({ viewerId, titleId })));
    }
    return found;
  };
  return { viewers: inputs.viewers, catalogue, candidates, tastes, sentences, vectors, know, assemble, neverCandidates };
}

// PostgreSQL takes 65,535 values in one statement, which many favourites' rows would pass
const INSERT_ROWS = 1000;

/** Writes a new recommendation run holding the rows of the day in the configured time zone (SPEC §2.3). */
export async function rebuild(db: HouseholdDb, { now = new Date(), ...given }: Options = {}) {
  const settings = await daySettings(db, given);
  const { viewers, catalogue, candidates, tastes, sentences, know, assemble, neverCandidates } = await loadDay(db, localDate(settings.timezone, now), settings);
  const known = know();
  const rows = assemble(undefined, known);
  const toCheck = await neverCandidates(known);

  const names = new Map(catalogue.map((title) => [title.imdbId, title.name]));
  const subjectNames = new Map(tastes.concepts.map((taste) => [taste.concept, taste.name]));
  const personNames = await readNames(rows.flatMap(({ items }) => items.flatMap(({ person }) => person?.personId ?? [])));
  const viewerNames = new Map(viewers.map((viewer) => [viewer.id, viewer.name]));
  const placed = rows.flatMap(({ rowId, items }) =>
    items.map((item, index) => ({
      rowId,
      rank: index + 1,
      titleId: item.titleId,
      reason: reason(rowId, item, names, personNames, sentences, subjectNames, viewerNames),
      score: item.total,
      ...item.breakdown,
    })),
  );

  // A run with nothing in it would blank every row. The previous run stays the latest, and the job fails
  if (!placed.some((item) => !isShelfRow(item.rowId))) throw new Error('rebuild: no title to place. Are the ratings and the embeddings loaded?');

  const offTaste = rows.flatMap((row) => row.offTaste ?? []);
  await db.transaction(async (tx) => {
    const [run] = await tx.insert(recommendationRuns).values({ engine: 'hybrid' }).returning();
    const ofRun = placed.map((item) => ({ ...item, runId: run!.id }));
    const shelved = ofRun.filter((item) => isShelfRow(item.rowId));
    await tx.insert(recommendationItems).values(ofRun.filter((item) => !isShelfRow(item.rowId)));
    for (let from = 0; from < shelved.length; from += INSERT_ROWS) {
      await tx.insert(favouriteRowItems).values(shelved.slice(from, from + INSERT_ROWS));
    }
    if (offTaste.length) {
      await tx.insert(recommendationOffTastePicks).values(offTaste.map((titleId) => ({ titleId, runId: run!.id })));
    }
    await writeNeverCandidates(tx, toCheck);
    await tx.update(recommendationRuns).set({ outcome: 'succeeded' }).where(eq(recommendationRuns.id, run!.id));
  });

  const main = rows.filter(({ rowId }) => !isShelfRow(rowId));
  console.log(
    `rebuild: ${main.map(({ rowId, items }) => `${items.length} titles in row ${rowId}`).join(', ')}, and ${rows.length - main.length} rows of favourites`,
  );
  return { rowsRead: candidates.length, rowsWritten: placed.length };
}
