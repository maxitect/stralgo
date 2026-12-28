import { and, asc, count, eq, gt, inArray, isNull, lt, notExists, or, sql } from 'drizzle-orm';
import { params } from '../engine/params.js';
import { pruneDescriptionSearches } from './description-searches.js';
import { getDb } from './index.js';
import {
  additions,
  currentModel,
  lookupResults,
  lookupResultTitles,
  lookups,
  opinion,
  people,
  taste,
  titleEmbeddings,
  titlePeople,
  titles,
} from './schema/index.js';

type Lookup = typeof lookups.$inferSelect;
type Result = typeof lookupResults.$inferSelect;
type KnownTitle = typeof lookupResultTitles.$inferSelect;
type Addition = typeof additions.$inferSelect;
export type Found = Omit<Result, 'lookupId' | 'position'> & { known: Pick<KnownTitle, 'name' | 'year'>[] };

type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

/** Working data: what was asked more than a day ago goes, unless an addition still waits for the scheduler. */
export async function pruneLookups() {
  const db = getDb();
  const { rowCount } = await db.delete(lookups).where(
    or(
      lt(lookups.requestedAt, sql`now() - interval '7 days'`),
      and(
        lt(lookups.requestedAt, sql`now() - interval '1 day'`),
        notExists(
          db
            .select({ id: additions.id })
            .from(additions)
            .where(and(eq(additions.lookupId, lookups.id), isNull(additions.finishedAt))),
        ),
      ),
    ),
  );
  const { rowCount: described } = await pruneDescriptionSearches();
  return { rowsWritten: (rowCount ?? 0) + (described ?? 0) };
}

/** How many searches and additions the account has asked for in the last minute or day. */
async function asked(tx: Tx, userId: string, span: 'minute' | 'day') {
  const since = sql`now() - ${`1 ${span}`}::interval`;
  const [searches] = await tx
    .select({ count: count() })
    .from(lookups)
    .where(and(eq(lookups.userId, userId), gt(lookups.requestedAt, since)));
  const [picks] = await tx
    .select({ count: count() })
    .from(additions)
    .innerJoin(lookups, eq(lookups.id, additions.lookupId))
    .where(and(eq(lookups.userId, userId), gt(additions.requestedAt, since)));
  return searches!.count + picks!.count;
}

/** Runs `write` unless the account is at its limit, one request of it at a time so that none slips past. */
const limited = <T>(userId: string, write: (tx: Tx) => Promise<T>) =>
  getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`stralgo.lookup.${userId}`}))`);
    if ((await asked(tx, userId, 'minute')) >= params.lookups_per_minute) return 'limited' as const;
    if ((await asked(tx, userId, 'day')) >= params.lookups_per_day) return 'limited_day' as const;
    return write(tx);
  });

export const createLookup = (search: Pick<Lookup, 'userId' | 'viewerId' | 'subject' | 'query'>) =>
  limited(search.userId, async (tx) => {
    const [row] = await tx.insert(lookups).values(search).returning({ id: lookups.id });
    return row!.id;
  });

/** A lookup of this viewer's pages, or nothing. */
export async function readLookup(id: number, viewerId: number) {
  const db = getDb();
  const [lookup] = await db
    .select()
    .from(lookups)
    .where(and(eq(lookups.id, id), eq(lookups.viewerId, viewerId)));
  if (!lookup) return undefined;
  const results = await db.select().from(lookupResults).where(eq(lookupResults.lookupId, id)).orderBy(asc(lookupResults.position));
  const known = await db
    .select()
    .from(lookupResultTitles)
    .where(eq(lookupResultTitles.lookupId, id))
    .orderBy(asc(lookupResultTitles.position), asc(lookupResultTitles.rank));
  return {
    ...lookup,
    results: results.map((result) => ({ ...result, known: known.filter(({ position }) => position === result.position) })),
  };
}

/** Takes a search to run, or nothing when it is gone or done. */
export async function startLookup(id: number) {
  const [lookup] = await getDb()
    .update(lookups)
    .set({ startedAt: sql`now()` })
    .where(and(eq(lookups.id, id), isNull(lookups.finishedAt)))
    .returning();
  return lookup;
}

/** Stores what was found, all at once with the end of the search. */
export async function finishLookup(id: number, found: Found[]) {
  await getDb().transaction(async (tx) => {
    if (found.length) {
      await tx.insert(lookupResults).values(found.map((result, position) => ({ ...result, lookupId: id, position })));
    }
    const known = found.flatMap((result, position) =>
      result.known.map((title, rank) => ({ ...title, lookupId: id, position, rank })),
    );
    if (known.length) await tx.insert(lookupResultTitles).values(known);
    await tx.update(lookups).set({ finishedAt: sql`now()` }).where(eq(lookups.id, id));
  });
}

export async function failLookup(id: number) {
  await getDb().update(lookups).set({ finishedAt: sql`now()`, failed: true }).where(eq(lookups.id, id));
}

/** Keeps a result picked and answered. `unknown` when this viewer's pages hold no such result. */
export const createAddition = (
  userId: string,
  viewerId: number,
  { answer, ...pick }: Pick<Addition, 'lookupId' | 'position' | 'answeredAt'> & { answer: string },
) =>
  limited(userId, async (tx) => {
    const [result] = await tx
      .select({ subject: lookups.subject })
      .from(lookupResults)
      .innerJoin(lookups, eq(lookups.id, lookupResults.lookupId))
      .where(
        and(
          eq(lookupResults.lookupId, pick.lookupId),
          eq(lookupResults.position, pick.position),
          eq(lookups.viewerId, viewerId),
        ),
      );
    if (!result) return 'unknown' as const;
    // A title takes an opinion, a person a taste. Both know `skip`, so the lookup says which this is
    const answered =
      result.subject === 'title'
        ? { opinion: opinion.enumValues.find((one) => one === answer) }
        : { taste: taste.enumValues.find((one) => one === answer) };
    if (!answered.opinion && !answered.taste) return 'unknown' as const;
    const [row] = await tx.insert(additions).values({ ...pick, ...answered }).returning({ id: additions.id });
    return row!.id;
  });

const additionColumns = { addition: additions, result: lookupResults, viewerId: lookups.viewerId, userId: lookups.userId };

const selectAddition = () =>
  getDb()
    .select(additionColumns)
    .from(additions)
    .innerJoin(lookupResults, and(eq(lookupResults.lookupId, additions.lookupId), eq(lookupResults.position, additions.position)))
    .innerJoin(lookups, eq(lookups.id, additions.lookupId));

export async function readAddition(id: number, viewerId: number) {
  const [found] = await selectAddition().where(and(eq(additions.id, id), eq(lookups.viewerId, viewerId)));
  return found;
}

/** Takes an addition to run, or nothing when it is gone or done. */
export async function startAddition(id: number) {
  const [taken] = await getDb()
    .update(additions)
    .set({ startedAt: sql`now()` })
    .where(and(eq(additions.id, id), isNull(additions.finishedAt)))
    .returning({ id: additions.id });
  if (!taken) return undefined;
  const [found] = await selectAddition().where(eq(additions.id, id));
  return found;
}

export async function finishAddition(id: number, outcome: NonNullable<Addition['outcome']>, titleId: string | null = null) {
  await getDb().update(additions).set({ finishedAt: sql`now()`, outcome, titleId }).where(eq(additions.id, id));
}

/** The title holding the TMDB id. Films and series are numbered apart, so the type is part of it. */
export async function titleByTmdbId(type: (typeof titles.$inferSelect)['type'], tmdbId: number): Promise<string | undefined> {
  const [found] = await getDb()
    .select({ titleId: titles.imdbId })
    .from(titles)
    .where(and(eq(titles.type, type), eq(titles.tmdbId, tmdbId)));
  return found?.titleId;
}

export async function insertPerson(person: typeof people.$inferInsert) {
  await getDb().insert(people).values(person).onConflictDoNothing();
}

const unembedded = () =>
  notExists(
    getDb()
      .select({ titleId: titleEmbeddings.titleId })
      .from(titleEmbeddings)
      .where(and(eq(titleEmbeddings.titleId, titles.imdbId), eq(titleEmbeddings.modelId, currentModel.id))),
  );

/** Of the titles, those with details and no vector yet. */
export async function withoutVector(titleIds: string[]): Promise<string[]> {
  const found = await getDb()
    .select({ titleId: titles.imdbId })
    .from(titles)
    .where(and(inArray(titles.imdbId, titleIds), sql`${titles.enrichedAt} is not null`, unembedded()))
    .orderBy(asc(titles.imdbId));
  return found.map(({ titleId }) => titleId);
}

/** The titles naming the person that have no vector yet. */
export async function personTitlesWithoutVector(personId: number): Promise<string[]> {
  const found = await getDb()
    .select({ titleId: titlePeople.titleId })
    .from(titlePeople)
    .where(eq(titlePeople.personId, personId));
  return withoutVector([...new Set(found.map(({ titleId }) => titleId))]);
}
