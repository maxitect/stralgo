import { createHash } from 'node:crypto';
import { and, asc, count, desc, eq, exists, getTableColumns, gte, inArray, isNotNull, isNull, max, min, ne, or, sql } from 'drizzle-orm';
import type { Judged } from '../engine/categories.js';
import type { TitleFacts } from '../sources/categories.js';
import { knownCategory, knownGenre } from '../engine/wiki-names.js';
import { getDb, type HouseholdDb, type Queries } from './index.js';
import { inTurn } from './in-turn.js';
import {
  categoryCalls,
  categoryCallTitles,
  categoryCorrections,
  categoryDefinitions,
  categoryRunChanges,
  categoryRuns,
  categoryVersions,
  genres,
  imdbRatings,
  keywords,
  titleCategories,
  titleGenres,
  titleImdbGenres,
  titleJudgements,
  titleKeywords,
  titleProbabilities,
  titles,
  titleSources,
} from './schema/index.js';
import { readWikidataGenres, readWikipediaCategories } from './wiki.js';

export type Run = typeof categoryRuns.$inferSelect;
export type Call = typeof categoryCalls.$inferSelect;
type CallTitle = typeof categoryCallTitles.$inferSelect;
type Outcome = NonNullable<CallTitle['outcome']>;
type Named = Pick<typeof titleCategories.$inferSelect, 'category' | 'verdict' | 'reason'>;
export type Probability = Pick<typeof titleProbabilities.$inferSelect, 'category' | 'probability'>;
type Correction = Omit<typeof categoryCorrections.$inferSelect, 'householdId'>;
// PostgreSQL takes 65,535 values in one statement
const ROWS = 5000;
const chunks = <T>(rows: readonly T[]) =>
  Array.from({ length: Math.ceil(rows.length / ROWS) }, (_, i) => rows.slice(i * ROWS, (i + 1) * ROWS));

/**
 * What the models have said about the categories and what people have put right, for `categoryTitles`. `among`: of these
 * titles alone.
 */
export async function readJudged(db: HouseholdDb, categories: string[], among?: string[]): Promise<Judged> {
  const definitions = await db
    .select({ versionId: categoryDefinitions.versionId, category: categoryDefinitions.category })
    .from(categoryDefinitions);
  const ofVersion = new Map(
    [...Map.groupBy(definitions, (one) => one.versionId)].map(([id, rows]) => [id, new Set(rows.map((row) => row.category))]),
  );
  // What Jev answered puts a title in a category by the cut of the wording it was asked by
  const over = and(
    eq(titleProbabilities.titleId, titleJudgements.titleId),
    eq(categoryDefinitions.versionId, categoryRuns.versionId),
    gte(titleProbabilities.probability, categoryDefinitions.cut),
  );
  const wanted = among && inArray(titleJudgements.titleId, among);
  const sameCategory = eq(categoryDefinitions.category, titleProbabilities.category);
  const judged = await db
    .select({ titleId: titleJudgements.titleId, versionId: categoryRuns.versionId })
    .from(titleJudgements)
    .innerJoin(categoryCalls, eq(categoryCalls.id, titleJudgements.callId))
    .innerJoin(categoryRuns, eq(categoryRuns.id, categoryCalls.runId))
    .where(
      and(
        wanted,
        or(
          ne(categoryRuns.provider, 'jev'),
          // Every title is of some genre at least, so the rules do not give way to answers that put it in none
          exists(db.select({ one: sql`1` }).from(titleProbabilities).innerJoin(categoryDefinitions, sameCategory).where(over)),
        ),
      ),
    );
  const byJev = await db
    .select({ titleId: titleProbabilities.titleId, category: titleProbabilities.category })
    .from(titleJudgements)
    .innerJoin(categoryCalls, eq(categoryCalls.id, titleJudgements.callId))
    .innerJoin(categoryRuns, eq(categoryRuns.id, categoryCalls.runId))
    .innerJoin(titleProbabilities, eq(titleProbabilities.titleId, titleJudgements.titleId))
    .innerJoin(categoryDefinitions, sameCategory)
    .where(and(wanted, inArray(titleProbabilities.category, categories), over));
  return {
    covers: new Map(judged.map(({ titleId, versionId }) => [titleId, ofVersion.get(versionId)!])),
    named: [
      ...(await db
        .select({ titleId: titleCategories.titleId, category: titleCategories.category, verdict: titleCategories.verdict })
        .from(titleCategories)
        .where(
          and(
            among && inArray(titleCategories.titleId, among),
            inArray(titleCategories.category, categories),
            eq(titleCategories.verdict, 'about'),
          ),
        )),
      ...byJev.map((one) => ({ ...one, verdict: 'about' as const })),
    ],
    corrections: await readCorrections(db, categories),
  };
}

/** What a model said of the titles beside in or out: Claude's reason, or Jev's probability from `jev_min_kept` on. */
export async function readModelWords(titleIds: string[], categories: string[]) {
  const db = getDb();
  const reasons = await db
    .select({ titleId: titleCategories.titleId, category: titleCategories.category, reason: titleCategories.reason })
    .from(titleCategories)
    .where(and(inArray(titleCategories.titleId, titleIds), inArray(titleCategories.category, categories), eq(titleCategories.verdict, 'about')));
  const probabilities = await db
    .select()
    .from(titleProbabilities)
    .where(and(inArray(titleProbabilities.titleId, titleIds), inArray(titleProbabilities.category, categories)));
  return new Map<string, { reason?: string | null; probability?: number }>(
    [...reasons, ...probabilities].map(({ titleId, category, ...word }) => [`${titleId} ${category}`, word]),
  );
}

export const readCorrections = (db: HouseholdDb, categories: string[]) =>
  db.select().from(categoryCorrections).where(inArray(categoryCorrections.category, categories));

/** Stores what a person said of a title, over what was said before. */
export async function writeCorrection(db: HouseholdDb, correction: Omit<Correction, 'correctedAt'>) {
  const set = { belongs: correction.belongs, userId: correction.userId, correctedAt: sql`now()` };
  await inTurn(db, 'correction', (tx) =>
    tx
      .insert(categoryCorrections)
      .values(correction)
      .onConflictDoUpdate({ target: [categoryCorrections.householdId, categoryCorrections.titleId, categoryCorrections.category], set }),
  );
}

export async function deleteCorrection(db: HouseholdDb, { titleId, category }: Pick<Correction, 'titleId' | 'category'>) {
  await db
    .delete(categoryCorrections)
    .where(and(eq(categoryCorrections.titleId, titleId), eq(categoryCorrections.category, category)));
}

/** The row of a wording that was asked by before, with today's `cut` for its answers. */
export async function knownVersion(hash: string, cut: number): Promise<number | undefined> {
  const [found] = await getDb().select().from(categoryVersions).where(eq(categoryVersions.hash, hash));
  if (found) await setCut(found.id, cut);
  return found?.id;
}

const setCut = (id: number, cut: number) =>
  getDb()
    .update(categoryDefinitions)
    .set({ cut })
    .where(and(eq(categoryDefinitions.versionId, id), ne(categoryDefinitions.cut, cut)));

/** The row of a wording of the definitions, made when it is new. `cut`: for one that is answered with probabilities. */
export async function versionId(hash: string, definitions: Readonly<Record<string, string>>, cut?: number): Promise<number> {
  const known = cut === undefined ? undefined : await knownVersion(hash, cut);
  if (known) return known;
  return getDb().transaction(async (tx) => {
    const [made] = await tx.insert(categoryVersions).values({ hash }).onConflictDoNothing().returning();
    if (made) {
      const rows = Object.entries(definitions).map(([category, definition]) => ({ versionId: made.id, category, definition, cut }));
      await tx.insert(categoryDefinitions).values(rows);
      return made.id;
    }
    const [found] = await tx.select().from(categoryVersions).where(eq(categoryVersions.hash, hash));
    return found!.id;
  });
}

export const categoriesOfVersion = async (id: number) =>
  (await getDb().select().from(categoryDefinitions).where(eq(categoryDefinitions.versionId, id))).map((one) => one.category);

/** What a new judgement is called for by. The genres of IMDb, Wikidata and Wikipedia are left out: they reach a title later than
 * it is judged, and a change of theirs is not worth paying again. */
export const inputHash = (overview: string | null, genreIds: readonly number[]) =>
  createHash('sha256').update(JSON.stringify([overview, [...genreIds].sort((a, b) => a - b)])).digest('hex');

/**
 * Keeps what was said of a title whose description is about to change and whose genres are not: it then stands for the
 * new one, and is not paid for again (SPEC §4.1).
 */
export async function keepJudgement(tx: Queries, titleId: string, next: { overview: string | null; genreIds: readonly number[] }) {
  const [before] = await tx.select({ overview: titles.overview }).from(titles).where(eq(titles.imdbId, titleId));
  if (!before || before.overview === next.overview) return;
  const genreIds = (await tx.select().from(titleGenres).where(eq(titleGenres.titleId, titleId))).map(({ genreId }) => genreId);
  if (inputHash(null, genreIds) !== inputHash(null, next.genreIds)) return;
  await tx
    .update(categoryCallTitles)
    .set({ inputHash: inputHash(next.overview, genreIds) })
    .where(and(eq(categoryCallTitles.titleId, titleId), eq(categoryCallTitles.inputHash, inputHash(before.overview, genreIds))));
}

/** Every title, with what decides whether it is judged and when. `askedBy`: the wording whose failed tries count. */
export async function readStates(askedBy: number) {
  const db = getDb();
  const rows = await db
    .select({
      titleId: titles.imdbId,
      type: titles.type,
      overview: titles.overview,
      enrichedAt: titles.enrichedAt,
      averageRating: imdbRatings.averageRating,
      voteCount: imdbRatings.voteCount,
    })
    .from(titles)
    .leftJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId));
  const genreIds = Map.groupBy(await db.select().from(titleGenres), (one) => one.titleId);
  const sources = new Map(
    (
      await db
        .select({
          titleId: titleSources.titleId,
          firstSeenAt: min(titleSources.firstSeenAt),
          // Put into the catalogue by name, by the household or the curator, whatever its rating
          chosen: sql<boolean>`bool_or(${inArray(titleSources.source, ['library', 'curator', 'added'])})`,
        })
        .from(titleSources)
        .groupBy(titleSources.titleId)
    ).map((one) => [one.titleId, one]),
  );
  const judged = new Map(
    (
      await db
        .select({
          titleId: titleJudgements.titleId,
          inputHash: categoryCallTitles.inputHash,
          versionId: categoryRuns.versionId,
          provider: categoryRuns.provider,
        })
        .from(titleJudgements)
        .innerJoin(
          categoryCallTitles,
          and(eq(categoryCallTitles.callId, titleJudgements.callId), eq(categoryCallTitles.titleId, titleJudgements.titleId)),
        )
        .innerJoin(categoryCalls, eq(categoryCalls.id, titleJudgements.callId))
        .innerJoin(categoryRuns, eq(categoryRuns.id, categoryCalls.runId))
    ).map((one) => [one.titleId, one]),
  );
  const failed = new Map(
    (
      await db
        .select({ titleId: categoryCallTitles.titleId, inputHash: categoryCallTitles.inputHash, times: count() })
        .from(categoryCallTitles)
        .innerJoin(categoryCalls, eq(categoryCalls.id, categoryCallTitles.callId))
        .innerJoin(categoryRuns, eq(categoryRuns.id, categoryCalls.runId))
        .where(and(eq(categoryCallTitles.outcome, 'failed'), eq(categoryRuns.versionId, askedBy)))
        .groupBy(categoryCallTitles.titleId, categoryCallTitles.inputHash)
    ).map((one) => [`${one.titleId} ${one.inputHash}`, one.times]),
  );
  const open = new Set(
    (await db.select({ titleId: categoryCallTitles.titleId }).from(categoryCallTitles).where(isNull(categoryCallTitles.outcome))).map(
      (one) => one.titleId,
    ),
  );
  return rows.map(({ overview, ...row }) => {
    const hash = inputHash(overview, (genreIds.get(row.titleId) ?? []).map((one) => one.genreId));
    return {
      ...row,
      inputHash: hash,
      firstSeenAt: sources.get(row.titleId)?.firstSeenAt ?? null,
      chosen: sources.get(row.titleId)?.chosen ?? false,
      judged: judged.get(row.titleId),
      failures: failed.get(`${row.titleId} ${hash}`) ?? 0,
      open: open.has(row.titleId),
    };
  });
}

export type State = Awaited<ReturnType<typeof readStates>>[number];

/** The public catalogue facts of the titles, as the model gets them. */
export async function readFacts(titleIds: string[]): Promise<Map<string, TitleFacts>> {
  const db = getDb();
  const namesOf = (rows: { titleId: string; name: string }[]) => {
    const byTitle = Map.groupBy(rows, (row) => row.titleId);
    return (titleId: string) => (byTitle.get(titleId) ?? []).map((row) => row.name).sort();
  };
  const tmdb = namesOf(
    await db
      .select({ titleId: titleGenres.titleId, name: genres.name })
      .from(titleGenres)
      .innerJoin(genres, eq(genres.id, titleGenres.genreId))
      .where(inArray(titleGenres.titleId, titleIds)),
  );
  const imdb = namesOf(
    await db
      .select({ titleId: titleImdbGenres.titleId, name: titleImdbGenres.genre })
      .from(titleImdbGenres)
      .where(inArray(titleImdbGenres.titleId, titleIds)),
  );
  const words = namesOf(
    await db
      .select({ titleId: titleKeywords.titleId, name: keywords.name })
      .from(titleKeywords)
      .innerJoin(keywords, eq(keywords.id, titleKeywords.keywordId))
      .where(inArray(titleKeywords.titleId, titleIds)),
  );
  const wikidata = namesOf(await readWikidataGenres(knownGenre, titleIds));
  const wikipedia = namesOf(await readWikipediaCategories(knownCategory, titleIds));
  const rows = await db.select().from(titles).where(inArray(titles.imdbId, titleIds));
  return new Map(
    rows.map((row) => [
      row.imdbId,
      {
        name: row.name,
        year: row.releaseDate ? Number(row.releaseDate.slice(0, 4)) : null,
        type: row.type === 'movie' ? 'film' : 'series',
        genres: tmdb(row.imdbId),
        imdbGenres: imdb(row.imdbId),
        wikidataGenres: wikidata(row.imdbId),
        wikipediaCategories: wikipedia(row.imdbId),
        keywords: words(row.imdbId),
        overview: row.overview,
      },
    ]),
  );
}

export async function openRun(kind: Run['kind']): Promise<Run | undefined> {
  const [found] = await getDb()
    .select()
    .from(categoryRuns)
    .where(and(eq(categoryRuns.kind, kind), isNull(categoryRuns.finishedAt)));
  return found;
}

export async function startRun(run: Pick<Run, 'kind' | 'versionId' | 'model' | 'startedAt'> & Partial<Pick<Run, 'provider'>>): Promise<Run> {
  const [made] = await getDb().insert(categoryRuns).values(run).returning();
  return made!;
}

export async function endRun(id: Run['id'], now: Date) {
  await getDb()
    .update(categoryRuns)
    .set({ finishedAt: now })
    .where(and(eq(categoryRuns.id, id), isNull(categoryRuns.finishedAt)));
}

/** Whether a run over the whole catalogue was ever started here. */
export const catalogueRunStarted = async () => (await getDb().$count(categoryRuns, eq(categoryRuns.kind, 'all'))) > 0;

export async function latestRun(): Promise<Run | undefined> {
  const [found] = await getDb().select().from(categoryRuns).orderBy(desc(categoryRuns.id)).limit(1);
  return found;
}

const booked = sql`coalesce(${categoryCalls.costUsd}, ${categoryCalls.reservedUsd})`;

/** What the run and the month have cost, with the most an open call can still cost. */
export async function spent(runId: Run['id'], timezone: string, now: Date, db: Queries = getDb()) {
  const month = (time: unknown) => sql`date_trunc('month', ${time} at time zone ${timezone})`;
  const [found] = await db
    .select({
      run: sql<string>`coalesce(sum(${booked}) filter (where ${eq(categoryCalls.runId, runId)}), 0)`.mapWith(Number),
      month: sql<string>`coalesce(sum(${booked}) filter (where ${month(categoryCalls.openedAt)} = ${month(sql`${now.toISOString()}::timestamptz`)}), 0)`.mapWith(Number),
    })
    .from(categoryCalls);
  return found!;
}

type Limits = { perRun: number; perMonth: number };

/**
 * Books a call before it is sent, or nothing when the most it can cost passes a limit. One at a time over all
 * processes, so that two calls cannot both take the last of the money.
 */
export function openCall(
  call: Pick<Call, 'runId' | 'batched' | 'reservedUsd'>,
  requests: readonly (readonly Pick<CallTitle, 'titleId' | 'inputHash'>[])[],
  limits: Limits,
  timezone: string,
  now: Date,
): Promise<Call | undefined> {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('stralgo.categories-spending'))`);
    const so = await spent(call.runId, timezone, now, tx);
    const fits = so.run + call.reservedUsd <= limits.perRun && so.month + call.reservedUsd <= limits.perMonth;
    // Written so that a sum that is no number stops it too
    if (!fits) return undefined;
    const [made] = await tx.insert(categoryCalls).values({ ...call, openedAt: now }).returning();
    const rows = requests.flatMap((group, request) =>
      group.map(({ titleId, inputHash }, index) => ({ callId: made!.id, titleId, inputHash, request, number: index + 1 })),
    );
    for (const some of chunks(rows)) await tx.insert(categoryCallTitles).values(some);
    return made;
  });
}

export async function setBatchId(callId: Call['id'], batchId: string) {
  await getDb().update(categoryCalls).set({ batchId }).where(eq(categoryCalls.id, callId));
}

const byHost = (host: boolean) => (host ? eq : ne)(categoryRuns.provider, 'host');

/** The calls that are not answered yet: those of the server's script, or all others. */
export const openCalls = (host = false): Promise<Call[]> =>
  getDb()
    .select(getTableColumns(categoryCalls))
    .from(categoryCalls)
    .innerJoin(categoryRuns, eq(categoryRuns.id, categoryCalls.runId))
    .where(and(isNull(categoryCalls.closedAt), byHost(host)))
    .orderBy(asc(categoryCalls.id));

export const knownBatchIds = async () =>
  new Set((await getDb().select({ id: categoryCalls.batchId }).from(categoryCalls).where(isNotNull(categoryCalls.batchId))).map((one) => one.id));

export const readCallTitles = (callId: Call['id']) =>
  getDb()
    .select()
    .from(categoryCallTitles)
    .where(eq(categoryCallTitles.callId, callId))
    .orderBy(asc(categoryCallTitles.request), asc(categoryCallTitles.number));

export async function readRun(id: Run['id']): Promise<Run> {
  const [found] = await getDb().select().from(categoryRuns).where(eq(categoryRuns.id, id));
  return found!;
}

/**
 * Closes a call with what it cost and what came of each title, and puts its judgements in the place of earlier ones,
 * all in one write. A call that is closed already stays as it is.
 */
export function closeCall(
  call: Pick<Call, 'id' | 'runId'>,
  {
    costUsd,
    outcomes,
    judged = new Map(),
    probabilities = new Map(),
    changes = [],
    now,
  }: {
    costUsd: number;
    outcomes: ReadonlyMap<string, Outcome>;
    judged?: ReadonlyMap<string, readonly Named[]>;
    /** What Jev answered for each title, in the place of `judged`. */
    probabilities?: ReadonlyMap<string, readonly Probability[]>;
    changes?: readonly Omit<typeof categoryRunChanges.$inferInsert, 'runId'>[];
    now: Date;
  },
): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    const closed = await tx
      .update(categoryCalls)
      .set({ closedAt: now, costUsd })
      .where(and(eq(categoryCalls.id, call.id), isNull(categoryCalls.closedAt)))
      .returning({ id: categoryCalls.id });
    if (!closed.length) return false;
    for (const [outcome, group] of Map.groupBy(outcomes, ([, one]) => one)) {
      await tx
        .update(categoryCallTitles)
        .set({ outcome })
        .where(and(eq(categoryCallTitles.callId, call.id), inArray(categoryCallTitles.titleId, group.map(([titleId]) => titleId))));
    }
    const titleIds = [...judged.keys(), ...probabilities.keys()];
    if (titleIds.length) {
      await tx.delete(titleJudgements).where(inArray(titleJudgements.titleId, titleIds));
      for (const some of chunks(titleIds)) {
        await tx.insert(titleJudgements).values(some.map((titleId) => ({ titleId, callId: call.id })));
      }
      const rows = [...judged].flatMap(([titleId, named]) => named.map((one) => ({ titleId, ...one })));
      for (const some of chunks(rows)) await tx.insert(titleCategories).values(some);
      const answers = [...probabilities].flatMap(([titleId, given]) => given.map((one) => ({ titleId, ...one })));
      for (const some of chunks(answers)) await tx.insert(titleProbabilities).values(some);
    }
    for (const some of chunks(changes.map((one) => ({ ...one, runId: call.runId })))) {
      await tx.insert(categoryRunChanges).values(some).onConflictDoNothing();
    }
    return true;
  });
}

/** How many titles joined and left each category in the run. */
export const runChanges = (runId: Run['id']) =>
  getDb()
    .select({
      category: categoryRunChanges.category,
      joined: sql<number>`count(*) filter (where ${categoryRunChanges.joined})`.mapWith(Number),
      left: sql<number>`count(*) filter (where not ${categoryRunChanges.joined})`.mapWith(Number),
    })
    .from(categoryRunChanges)
    .where(eq(categoryRunChanges.runId, runId))
    .groupBy(categoryRunChanges.category)
    .orderBy(asc(categoryRunChanges.category));

/** What came of the run's titles so far, and what it has cost. */
export async function runProgress(runId: Run['id']) {
  const db = getDb();
  const outcomes = await db
    .select({ outcome: categoryCallTitles.outcome, titles: count() })
    .from(categoryCallTitles)
    .innerJoin(categoryCalls, eq(categoryCalls.id, categoryCallTitles.callId))
    .where(eq(categoryCalls.runId, runId))
    .groupBy(categoryCallTitles.outcome);
  const of = (outcome: CallTitle['outcome']) => outcomes.find((one) => one.outcome === outcome)?.titles ?? 0;
  const [money] = await db
    .select({ paid: sql<string>`coalesce(sum(${categoryCalls.costUsd}), 0)`.mapWith(Number), lastCall: max(categoryCalls.openedAt) })
    .from(categoryCalls)
    .where(eq(categoryCalls.runId, runId));
  return { judged: of('judged'), failed: of('failed'), waiting: of(null), ...money! };
}

/** The mean cost of a judged title in the batches so far, or nothing while they are too few to tell. */
export async function meanCostUsd(): Promise<number | undefined> {
  const [found] = await getDb()
    .select({
      cost: sql<string | null>`sum(${categoryCalls.costUsd})`,
      titles: sql<string>`sum((select count(*) from ${categoryCallTitles} where ${categoryCallTitles.callId} = ${categoryCalls.id} and ${categoryCallTitles.outcome} = 'judged'))`,
    })
    .from(categoryCalls)
    .where(and(eq(categoryCalls.batched, true), gte(categoryCalls.costUsd, 0.000001)));
  return found?.cost && Number(found.titles) >= 100 ? Number(found.cost) / Number(found.titles) : undefined;
}

/** Every correction with the title's name, for the check of a run. */
export const correctionsByName = (db: HouseholdDb) =>
  db
    .select({
      titleId: categoryCorrections.titleId,
      name: titles.name,
      category: categoryCorrections.category,
      belongs: categoryCorrections.belongs,
    })
    .from(categoryCorrections)
    .innerJoin(titles, eq(titles.imdbId, categoryCorrections.titleId))
    .orderBy(asc(categoryCorrections.category), asc(titles.name));

/** The judgements made under a wording of the definitions, to carry to another database. */
export async function readJudgements(ofVersion: number) {
  const db = getDb();
  const found = await db
    .select({ titleId: titleJudgements.titleId, inputHash: categoryCallTitles.inputHash, model: categoryRuns.model })
    .from(titleJudgements)
    .innerJoin(
      categoryCallTitles,
      and(eq(categoryCallTitles.callId, titleJudgements.callId), eq(categoryCallTitles.titleId, titleJudgements.titleId)),
    )
    .innerJoin(categoryCalls, eq(categoryCalls.id, titleJudgements.callId))
    .innerJoin(categoryRuns, eq(categoryRuns.id, categoryCalls.runId))
    .where(eq(categoryRuns.versionId, ofVersion))
    .orderBy(asc(titleJudgements.titleId));
  const named = Map.groupBy(await db.select().from(titleCategories).orderBy(asc(titleCategories.category)), (one) => one.titleId);
  return found.map((one) => ({
    ...one,
    categories: (named.get(one.titleId) ?? []).map(({ category, verdict, reason }) => ({ category, verdict, reason })),
  }));
}

/** Every run that is not over, of any kind. */
export const unfinishedRuns = () =>
  getDb().select().from(categoryRuns).where(isNull(categoryRuns.finishedAt)).orderBy(asc(categoryRuns.id));

/** Runs of the `new` or `listed` kind that are open: of the server's script, or left so by a stopped process. */
export const leftOpenRuns = (host = false) =>
  getDb().select().from(categoryRuns).where(and(isNull(categoryRuns.finishedAt), ne(categoryRuns.kind, 'all'), byHost(host)));
