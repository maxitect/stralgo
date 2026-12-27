import { and, asc, count, desc, eq, gt, inArray, isNull, lt, lte, notExists, sql } from 'drizzle-orm';
import { getDb } from './index.js';
import { currentModel, genres, imdbRatings, libraryItems, opinionDismissals, opinionsAskedAgain, titleEmbeddings, titleGenres, titleOpinions, titles } from './schema/index.js';

type Opinion = typeof titleOpinions.$inferInsert;
type Db = Pick<ReturnType<typeof getDb>, 'insert'>;

const key = ({ titleId, viewerId }: Pick<Opinion, 'titleId' | 'viewerId'>) =>
  and(eq(titleOpinions.titleId, titleId), eq(titleOpinions.viewerId, viewerId));

/** `same`: the answer and its age are as they were, so nothing but the look at it is new. */
type Previous = { opinion: Opinion['opinion'] | null; updatedAt: Date | null; same: boolean };

const toLookAt = and(isNull(titleOpinions.confirmedAt), inArray(titleOpinions.opinion, [...opinionsAskedAgain]))!;
// When the viewer last had a say, which decides between two answers. The age of one may count from earlier
const saidAt = sql`coalesce(${titleOpinions.confirmedAt}, ${titleOpinions.updatedAt})`;
const excludedSaidAt = sql`coalesce(excluded.confirmed_at, excluded.updated_at)`;
const at = (date: Date) => sql.param(date, titleOpinions.updatedAt);

/**
 * Stores a viewer's answer. An older one than is stored is left out: it was queued, or comes from an export.
 * `confirmedAt` is null for an answer of a page that did not offer every level. An answer to one that is asked about
 * again keeps its age (SPEC §5.2), as `keepAge` says of one that `toLookAt` does not name. Returns what a stored answer wrote over, both fields null when there was none.
 */
export async function writeOpinion(
  { confirmedAt, ...answer }: Required<Omit<Opinion, 'createdAt' | 'confirmedAt'>> & Pick<Opinion, 'confirmedAt'>,
  db: Db = getDb(),
  keepAge = false,
): Promise<Previous | undefined> {
  const [previous] = await db
    .insert(titleOpinions)
    .values({ ...answer, createdAt: answer.updatedAt, confirmedAt: confirmedAt === undefined ? answer.updatedAt : confirmedAt })
    .onConflictDoUpdate({
      target: [titleOpinions.titleId, titleOpinions.viewerId],
      set: {
        opinion: sql`excluded.opinion`,
        updatedAt: sql`case when (${toLookAt} or ${sql.raw(String(keepAge))}) and excluded.confirmed_at is not null then ${titleOpinions.updatedAt} else excluded.updated_at end`,
        confirmedAt: sql`excluded.confirmed_at`,
      },
      setWhere: lte(saidAt, excludedSaidAt),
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
export async function restoreOpinion(answer: Pick<Opinion, 'titleId' | 'viewerId' | 'opinion'>, undoneAt: Date) {
  await getDb()
    .update(titleOpinions)
    .set({ opinion: answer.opinion, confirmedAt: null })
    .where(and(key(answer), lte(saidAt, at(undoneAt)), gt(titleOpinions.confirmedAt, titleOpinions.updatedAt)));
}

/** Loads an exported row. It replaces only an older one, and keeps its own times. Returns whether it was written. */
export async function loadOpinion(row: Required<Opinion>, db: Db = getDb()): Promise<boolean> {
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
      },
      setWhere: lt(saidAt, excludedSaidAt),
    })
    .returning({ titleId: titleOpinions.titleId });
  return written.length > 0;
}

export type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

/**
 * Makes the writers of one title's answers take turns. Each takes this before it touches the answer or its record,
 * so that two cannot wait on each other.
 */
export const lockTitle = (tx: Tx, titleId: string) =>
  tx.select({ id: titles.imdbId }).from(titles).where(eq(titles.imdbId, titleId)).for('no key update');

/**
 * Takes an answer back, unless a later one has replaced it. One that "Not for {viewer}" wrote over is taken back
 * too, so that undoing that does not bring it back.
 */
export async function deleteOpinion(answer: Pick<Opinion, 'titleId' | 'viewerId'>, undoneAt: Date) {
  await getDb().transaction(async (tx) => {
    await lockTitle(tx, answer.titleId);
    await tx.delete(titleOpinions).where(and(key(answer), lte(saidAt, at(undoneAt))));
    await tx
      .update(opinionDismissals)
      .set({ previousOpinion: null, previousUpdatedAt: null })
      .where(
        and(
          eq(opinionDismissals.titleId, answer.titleId),
          eq(opinionDismissals.viewerId, answer.viewerId),
          lte(opinionDismissals.previousUpdatedAt, undoneAt),
        ),
      );
  });
}

export async function countOpinions(viewerId: number): Promise<number> {
  const [row] = await getDb().select({ count: count() }).from(titleOpinions).where(eq(titleOpinions.viewerId, viewerId));
  return row!.count;
}

export const readOpinions = () =>
  getDb().select().from(titleOpinions).orderBy(asc(titleOpinions.titleId), asc(titleOpinions.viewerId));

export const readViewerOpinions = (viewerId: number) =>
  getDb()
    .select()
    .from(titleOpinions)
    .where(eq(titleOpinions.viewerId, viewerId))
    .orderBy(desc(saidAt), asc(titleOpinions.titleId));

/** The viewer's answers from before the present levels that they have not looked at again, the latest first. */
export const readOpinionsToLookAt = (viewerId: number) =>
  getDb()
    .select({ titleId: titleOpinions.titleId, opinion: titleOpinions.opinion })
    .from(titleOpinions)
    .where(and(eq(titleOpinions.viewerId, viewerId), toLookAt))
    .orderBy(desc(titleOpinions.updatedAt), asc(titleOpinions.titleId));

export async function isKnownTitle(titleId: string): Promise<boolean> {
  const found = await getDb().select({ titleId: titles.imdbId }).from(titles).where(eq(titles.imdbId, titleId));
  return found.length > 0;
}

/** The titles outside the library that have a vector, most IMDb votes first. */
export const readQuestionPool = (size: number) =>
  getDb()
    .select({ titleId: titles.imdbId, type: titles.type })
    .from(titles)
    .innerJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId))
    .innerJoin(titleEmbeddings, and(eq(titleEmbeddings.titleId, titles.imdbId), eq(titleEmbeddings.modelId, currentModel.id)))
    .where(notExists(getDb().select({ titleId: libraryItems.titleId }).from(libraryItems).where(eq(libraryItems.titleId, titles.imdbId))))
    .orderBy(desc(imdbRatings.voteCount), asc(titles.imdbId))
    .limit(size);

/** What the Rate page shows of each title, by IMDb id. */
export async function readTitleCards(titleIds: string[]) {
  const db = getDb();
  const found = await db
    .select({ titleId: titles.imdbId, name: titles.name, type: titles.type, releaseDate: titles.releaseDate })
    .from(titles)
    .where(inArray(titles.imdbId, titleIds));
  const linked = await db
    .select({ titleId: titleGenres.titleId, name: genres.name })
    .from(titleGenres)
    .innerJoin(genres, eq(genres.id, titleGenres.genreId))
    .where(inArray(titleGenres.titleId, titleIds))
    .orderBy(asc(genres.name));
  const names = Map.groupBy(linked, ({ titleId }) => titleId);
  return new Map(
    found.map(({ titleId, name, type, releaseDate }) => [
      titleId,
      { name, type, year: releaseDate?.slice(0, 4), genres: (names.get(titleId) ?? []).map((genre) => genre.name) },
    ]),
  );
}
