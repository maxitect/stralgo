import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, lt, lte, not, notExists, or, sql } from 'drizzle-orm';
import { correctedGenres } from '../engine/concepts.js';
import { SEEN_ANSWERS } from '../engine/seen.js';
import { ownWord } from './given.js';
import { getDb, type HouseholdDb } from './index.js';
import { categoryCorrections, currentModel, genres, imdbRatings, libraryItems, opinionDismissals, opinionsAskedAgain, titleEmbeddings, titleGenres, titleOpinions, titles, viewers } from './schema/index.js';
import { readSpans } from './title-years.js';

type Opinion = Omit<typeof titleOpinions.$inferInsert, 'householdId'>;
const key = ({ titleId, viewerId }: Pick<Opinion, 'titleId' | 'viewerId'>) =>
  and(eq(titleOpinions.titleId, titleId), eq(titleOpinions.viewerId, viewerId));

/** `same`: the answer and its age are as they were, so nothing but the look at it is new. */
type Previous = { opinion: Opinion['opinion'] | null; updatedAt: Date | null; same: boolean };

const toLookAt = and(isNull(titleOpinions.confirmedAt), inArray(titleOpinions.opinion, [...opinionsAskedAgain]))!;
// When the viewer last had a say, which decides between two answers. The age of one may count from earlier
const saidAt = sql`coalesce(${titleOpinions.confirmedAt}, ${titleOpinions.updatedAt})`;
const excludedSaidAt = sql`coalesce(excluded.confirmed_at, excluded.updated_at)`;
const at = (date: Date) => sql.param(date, titleOpinions.updatedAt);
const own = ownWord(titleOpinions, sql`${titleOpinions.opinion} = 'skip'`);
const givenNow = sql`excluded.given_by`;

/** Whether the viewer has said something of the title themselves, so that no one else may (SPEC §8.3). */
export async function hasOwnOpinion(db: HouseholdDb, answer: Pick<Opinion, 'titleId' | 'viewerId'>): Promise<boolean> {
  return (await db.$count(titleOpinions, and(key(answer), own))) > 0;
}

/** The titles the viewer has said something of themselves. */
export async function readOwnTitles(db: HouseholdDb, viewerId: number): Promise<Set<string>> {
  const found = await db
    .select({ titleId: titleOpinions.titleId })
    .from(titleOpinions)
    .where(and(eq(titleOpinions.viewerId, viewerId), own));
  return new Set(found.map(({ titleId }) => titleId));
}

/** A skip given for the viewer says nothing of them, so they are still asked. */
export const skippedForThem = ({ opinion, givenBy }: Pick<Opinion, 'opinion' | 'givenBy'>) => opinion === 'skip' && !!givenBy;

/**
 * Stores a viewer's answer. An older one than is stored is left out: it was queued, or comes from an export. One
 * given for them (`givenBy`) never replaces their own word, and their own replaces one given for them, however old.
 * `confirmedAt` is null for an answer of a page that did not offer every level. An answer to one that is asked about
 * again keeps its age (SPEC §5.2), as `keepAge` says of one that `toLookAt` does not name. Returns what a stored
 * answer wrote over, both fields null when there was none.
 */
export async function writeOpinion(
  db: HouseholdDb,
  { confirmedAt, ...answer }: Required<Omit<Opinion, 'createdAt' | 'confirmedAt' | 'givenBy'>> & Pick<Opinion, 'confirmedAt' | 'givenBy'>,
  keepAge = false,
): Promise<Previous | undefined> {
  const [previous] = await db
    .insert(titleOpinions)
    .values({ ...answer, createdAt: answer.updatedAt, confirmedAt: confirmedAt === undefined ? answer.updatedAt : confirmedAt })
    .onConflictDoUpdate({
      target: [titleOpinions.titleId, titleOpinions.viewerId],
      set: {
        opinion: sql`excluded.opinion`,
        updatedAt: sql`case when (${toLookAt} or ${keepAge}::boolean) and excluded.confirmed_at is not null then ${titleOpinions.updatedAt} else excluded.updated_at end`,
        confirmedAt: sql`excluded.confirmed_at`,
        givenBy: givenNow,
      },
      setWhere: or(
        and(lte(saidAt, excludedSaidAt), or(sql`${givenNow} is null`, not(own))),
        and(sql`${givenNow} is null`, isNotNull(titleOpinions.givenBy)),
      ),
    })
    .returning({
      opinion: sql`old.opinion`.mapWith(titleOpinions.opinion),
      updatedAt: sql`old.updated_at`.mapWith(titleOpinions.updatedAt),
      same: sql<boolean>`coalesce(old.opinion = new.opinion and old.updated_at = new.updated_at, false)`,
    });
  return previous;
}

/**
 * Puts back an answer that was asked about again, as if it had not been. One given since stays: it has a date of its
 * own, where a look at an old one leaves the date before the look.
 */
export async function restoreOpinion(
  db: HouseholdDb,
  answer: Pick<Opinion, 'titleId' | 'viewerId' | 'opinion'>,
  undoneAt: Date,
  givenBy: string | null = null,
) {
  await db
    .update(titleOpinions)
    .set({ opinion: answer.opinion, confirmedAt: null })
    .where(
      and(key(answer), lte(saidAt, at(undoneAt)), gt(titleOpinions.confirmedAt, titleOpinions.updatedAt), givenBy ? not(own) : undefined),
    );
}

/** Loads an exported row. It replaces only an older one, and keeps its own times. Returns whether it was written. */
export async function loadOpinion(db: HouseholdDb, row: Required<Omit<Opinion, 'givenBy'>> & Pick<Opinion, 'givenBy'>): Promise<boolean> {
  const written = await db
    .insert(titleOpinions)
    .values(row)
    .onConflictDoUpdate({
      target: [titleOpinions.titleId, titleOpinions.viewerId],
      set: {
        opinion: sql`excluded.opinion`,
        createdAt: sql`excluded.created_at`,
        updatedAt: sql`excluded.updated_at`,
        confirmedAt: sql`excluded.confirmed_at`,
        givenBy: givenNow,
      },
      setWhere: lt(saidAt, excludedSaidAt),
    })
    .returning({ titleId: titleOpinions.titleId });
  return written.length > 0;
}

/**
 * Makes the writers of one title's answers take turns. Each takes this before it touches the answer or its record,
 * so that two cannot wait on each other.
 */
export const lockTitle = (tx: HouseholdDb, titleId: string) =>
  tx.select({ id: titles.imdbId }).from(titles).where(eq(titles.imdbId, titleId)).for('no key update');

/**
 * Takes an answer back, unless a later one has replaced it. One that "Not for {viewer}" wrote over is taken back
 * too, so that undoing that does not bring it back.
 */
export async function deleteOpinion(db: HouseholdDb, answer: Pick<Opinion, 'titleId' | 'viewerId'>, undoneAt: Date, givenBy: string | null = null) {
  await db.transaction(async (tx) => {
    await lockTitle(tx, answer.titleId);
    await tx.delete(titleOpinions).where(and(key(answer), lte(saidAt, at(undoneAt)), givenBy ? not(own) : undefined));
    await tx
      .update(opinionDismissals)
      .set({ previousOpinion: null, previousUpdatedAt: null, previousGivenBy: null })
      .where(
        and(
          eq(opinionDismissals.titleId, answer.titleId),
          eq(opinionDismissals.viewerId, answer.viewerId),
          lte(opinionDismissals.previousUpdatedAt, undoneAt),
        ),
      );
  });
}

export async function countOpinions(db: HouseholdDb, viewerId: number): Promise<number> {
  const [row] = await db.select({ count: count() }).from(titleOpinions).where(eq(titleOpinions.viewerId, viewerId));
  return row!.count;
}

export const readOpinions = (db: HouseholdDb) =>
  db.select().from(titleOpinions).orderBy(asc(titleOpinions.titleId), asc(titleOpinions.viewerId));

export const readTitleOpinions = (db: HouseholdDb, titleId: string) =>
  db.select().from(titleOpinions).where(eq(titleOpinions.titleId, titleId));

export const readViewerOpinions = (db: HouseholdDb, viewerId: number) =>
  db
    .select()
    .from(titleOpinions)
    .where(eq(titleOpinions.viewerId, viewerId))
    .orderBy(desc(saidAt), asc(titleOpinions.titleId));

/** The viewer's answers from before the present levels that they have not looked at again, the latest first. */
export const readOpinionsToLookAt = (db: HouseholdDb, viewerId: number) =>
  db
    .select({ titleId: titleOpinions.titleId, opinion: titleOpinions.opinion, givenBy: titleOpinions.givenBy })
    .from(titleOpinions)
    .where(and(eq(titleOpinions.viewerId, viewerId), toLookAt))
    .orderBy(desc(titleOpinions.updatedAt), asc(titleOpinions.titleId));

export async function isKnownTitle(titleId: string): Promise<boolean> {
  const found = await getDb().select({ titleId: titles.imdbId }).from(titles).where(eq(titles.imdbId, titleId));
  return found.length > 0;
}

/** The titles outside the library that have a vector, most IMDb votes first. */
export const readQuestionPool = (db: HouseholdDb, size: number) =>
  db
    .select({ titleId: titles.imdbId, type: titles.type })
    .from(titles)
    .innerJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId))
    .innerJoin(titleEmbeddings, and(eq(titleEmbeddings.titleId, titles.imdbId), eq(titleEmbeddings.modelId, currentModel.id)))
    .where(notExists(db.select({ titleId: libraryItems.titleId }).from(libraryItems).where(eq(libraryItems.titleId, titles.imdbId))))
    .orderBy(desc(imdbRatings.voteCount), asc(titles.imdbId))
    .limit(size);

/** What the Rate page shows of each title, by IMDb id. */
export async function readTitleCards(db: HouseholdDb, titleIds: string[], { asTmdb = false } = {}) {
  const found = await db
    .select({ titleId: titles.imdbId, name: titles.name, type: titles.type, releaseDate: titles.releaseDate })
    .from(titles)
    .where(inArray(titles.imdbId, titleIds));
  const linked = await db
    .select({ titleId: titleGenres.titleId, id: genres.id, name: genres.name })
    .from(titleGenres)
    .innerJoin(genres, eq(genres.id, titleGenres.genreId))
    .where(inArray(titleGenres.titleId, titleIds))
    .orderBy(asc(genres.name));
  const corrected = asTmdb ? [] : await db.select().from(categoryCorrections).where(inArray(categoryCorrections.titleId, titleIds));
  const names = Map.groupBy(linked, ({ titleId }) => titleId);
  const said = Map.groupBy(corrected, ({ titleId }) => titleId);
  const spans = await readSpans(titleIds);
  return new Map(
    found.map(({ titleId, name, type, releaseDate }) => [
      titleId,
      { name, type, year: spans.get(titleId) ?? releaseDate?.slice(0, 4), genres: correctedGenres(names.get(titleId) ?? [], said.get(titleId) ?? []) },
    ]),
  );
}

/** Who of the household rated each title as seen, by title, the active viewers alone. */
export async function seenRaters(db: HouseholdDb, titleIds?: string[]) {
  const rows = await db
    .select({ titleId: titleOpinions.titleId, viewerId: titleOpinions.viewerId })
    .from(titleOpinions)
    .innerJoin(viewers, eq(viewers.id, titleOpinions.viewerId))
    .where(
      and(eq(viewers.active, true), inArray(titleOpinions.opinion, [...SEEN_ANSWERS]), titleIds && inArray(titleOpinions.titleId, titleIds)),
    );
  return new Map([...Map.groupBy(rows, (row) => row.titleId)].map(([titleId, of]) => [titleId, of.map(({ viewerId }) => viewerId)]));
}

/** The slugs of those of `household` who rated the title as seen, in its order. */
export async function raterSlugs(db: HouseholdDb, titleId: string, household: readonly { id: number; slug: string }[]) {
  const raters = (await seenRaters(db, [titleId])).get(titleId);
  return household.filter(({ id }) => raters?.includes(id)).map(({ slug }) => slug);
}
