import { and, asc, count, eq, gt, inArray, isNotNull, isNull, ne, notExists, or, sql } from 'drizzle-orm';
import { DatabaseError } from 'pg';
import { params } from '../engine/params.js';
import type { HouseholdDb } from './index.js';
import { loadOpinion, lockTitle } from './opinions.js';
import { correctAnswer, followRating, recordReplaced, undoRatings } from './replaced-opinions.js';
import {
  externalWatches,
  outsideItems,
  outsideMarks,
  outsidePlays,
  outsideRatings,
  outsideSources,
  titleOpinions,
  titles,
} from './schema/index.js';

export type Source = typeof outsideSources.$inferSelect;
export type Item = typeof outsideItems.$inferSelect;
type Play = typeof outsidePlays.$inferInsert;
type Rating = typeof outsideRatings.$inferInsert;

/** One title as a file or a service names it, with what it says of it. */
export type ReadItem = Pick<Item, 'name'> &
  Partial<Pick<Item, 'year' | 'type' | 'imdbId' | 'tmdbId'>> & {
    plays?: Pick<Play, 'season' | 'episode' | 'watchedAt'>[];
    rating?: Pick<Rating, 'rating' | 'ratedAt'>;
  };

// Rows to a statement, so that none passes PostgreSQL's limit of parameters
const CHUNK = 1000;

const chunked = <T>(rows: T[]): T[][] =>
  Array.from({ length: Math.ceil(rows.length / CHUNK) }, (_, index) => rows.slice(index * CHUNK, (index + 1) * CHUNK));

/** How a source's items are told apart, as the unique indexes of `outside_items` do. */
const identity = ({ imdbId, tmdbId, name, year, type }: ReadItem) =>
  imdbId ? `i:${imdbId}` : JSON.stringify(tmdbId ? [tmdbId, type ?? null] : [name, year ?? null, type ?? null]);

/**
 * Stores what was read of a source. Reading the same again writes nothing; a rating that changed at the source replaces
 * the one stored, and keeps `applied_at`, so that it is applied again, also where only its value changed. One of an
 * earlier date is an older log of the title, and is left out. An error says nothing of what was read: PostgreSQL's own
 * message can repeat a value, and errors are logged.
 */
export async function addItems(tx: HouseholdDb, sourceId: number, read: ReadItem[]): Promise<void> {
  try {
    await storeItems(tx, sourceId, read);
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    // eslint-disable-next-line preserve-caught-error -- the cause is what must not be logged
    throw new Error(`What was read could not be stored (${(cause instanceof DatabaseError && cause.code) || 'no code'})`);
  }
}

async function storeItems(tx: HouseholdDb, sourceId: number, read: ReadItem[]): Promise<void> {
  for (const rows of chunked(read)) {
    await tx
      .insert(outsideItems)
      .values(rows.map(({ name, year, type, imdbId, tmdbId }) => ({ sourceId, name, year, type, imdbId, tmdbId })))
      .onConflictDoNothing();
  }
  const stored = await tx.select().from(outsideItems).where(eq(outsideItems.sourceId, sourceId));
  const ids = new Map(stored.map((item) => [identity(item), item.id]));
  const withIds = read.map((item) => ({ item, itemId: ids.get(identity(item))! }));

  const plays = withIds.flatMap(({ item, itemId }) => (item.plays ?? []).map((play) => ({ ...play, itemId })));
  for (const rows of chunked(plays)) await tx.insert(outsidePlays).values(rows).onConflictDoNothing();

  // One row a statement and item, the last one read
  const ratings = new Map(withIds.flatMap(({ item, itemId }) => (item.rating ? [[itemId, { ...item.rating, itemId }]] : [])));
  for (const rows of chunked([...ratings.values()])) {
    await tx
      .insert(outsideRatings)
      .values(rows)
      .onConflictDoUpdate({
        target: outsideRatings.itemId,
        // Every writer of ratings goes through here: a new value is told apart from a new date
        set: {
          rating: sql`excluded.rating`,
          ratedAt: sql`excluded.rated_at`,
          revalued: sql`${outsideRatings.appliedAt} is not null and (${outsideRatings.revalued} or ${outsideRatings.rating} <> excluded.rating)`,
        },
        setWhere: sql`(excluded.rated_at, excluded.rating) is distinct from (${outsideRatings.ratedAt}, ${outsideRatings.rating})
          and excluded.rated_at >= ${outsideRatings.ratedAt}`,
      });
  }
}

/** A new source with its items, whole or not at all. */
export const addSource = (db: HouseholdDb, source: typeof outsideSources.$inferInsert, read: ReadItem[]) =>
  db.transaction(async (tx) => {
    const [added] = await tx.insert(outsideSources).values(source).returning({ id: outsideSources.id });
    await addItems(tx, added!.id, read);
    return added!.id;
  });

/** A new feed of a member, read by the job. False where the viewer has that member's already. */
export async function addFeed(db: HouseholdDb, source: Omit<typeof outsideSources.$inferInsert, 'kind'>): Promise<boolean> {
  const added = await db
    .insert(outsideSources)
    .values({ ...source, kind: 'letterboxd_feed' })
    .onConflictDoNothing()
    .returning({ id: outsideSources.id });
  return added.length > 0;
}

/** Stores what a source was read to say, unless it is removed meanwhile. */
export const storeRead = (db: HouseholdDb, sourceId: number, read: ReadItem[], at: Date) =>
  db.transaction(async (tx) => {
    const [held] = await tx
      .update(outsideSources)
      .set({ readAt: at, refusedStatus: null, refusedSince: null, refusedAt: null })
      .where(eq(outsideSources.id, sourceId))
      .returning({ id: outsideSources.id });
    if (held) await addItems(tx, sourceId, read);
  });

/** Notes that a source was not read: since when it has answered with this status, and when it last did. */
export async function noteRefusal(db: HouseholdDb, sourceId: number, status: number, at: Date): Promise<void> {
  await db
    .update(outsideSources)
    .set({
      refusedStatus: status,
      refusedSince: sql`case when ${outsideSources.refusedStatus} = ${status} then ${outsideSources.refusedSince}
        else ${at.toISOString()}::timestamptz end`,
      refusedAt: at,
    })
    .where(eq(outsideSources.id, sourceId));
}

export const readSources = (db: HouseholdDb) => db.select().from(outsideSources).orderBy(asc(outsideSources.id));

export const readWaitingItems = (db: HouseholdDb) =>
  db.select().from(outsideItems).where(eq(outsideItems.outcome, 'waiting')).orderBy(asc(outsideItems.id));

/** The item's title, or with nothing that it has none. */
export async function settleItem(db: HouseholdDb, itemId: number, titleId: string | null): Promise<void> {
  await db
    .update(outsideItems)
    .set({ titleId, outcome: titleId ? 'matched' : 'unmatched' })
    .where(eq(outsideItems.id, itemId));
}

/** Whether another item of the same viewer and title has a record of the kind. */
const sameElsewhere = (viewerId: number, titleId: string, itemId: number) =>
  and(eq(outsideSources.viewerId, viewerId), eq(outsideItems.titleId, titleId), ne(outsideItems.id, itemId));

/**
 * Takes the title's turn for what a source says of it. False once the source is removed: what it says is written no
 * more. The source is locked before the title, as `removeSource` does.
 */
async function takeTurn(tx: HouseholdDb, sourceId: number, titleId: string): Promise<boolean> {
  const held = await tx.select({ id: outsideSources.id }).from(outsideSources).where(eq(outsideSources.id, sourceId)).for('key share');
  if (!held.length) return false;
  await lockTitle(tx, titleId);
  return true;
}

/** A later play of what a source still owns moves the date of its mark. */
async function moveMarks(db: HouseholdDb): Promise<number> {
  const moved = await db.execute(sql`
    update ${externalWatches} set created_at = latest.at
    from (
      select i.title_id, s.id as source_id, s.viewer_id, max(p.watched_at) as at
      from ${outsideItems} i
      join ${outsideSources} s on s.id = i.source_id
      join ${outsidePlays} p on p.item_id = i.id
      where i.title_id is not null
      group by i.title_id, s.id
    ) latest
    where ${externalWatches.titleId} = latest.title_id and ${externalWatches.viewerId} = latest.viewer_id
      and ${externalWatches.outsideSourceId} = latest.source_id and ${externalWatches.createdAt} < latest.at`);
  return moved.rowCount ?? 0;
}

/**
 * Writes the mark of each item that counts as seen and never had one (SPEC §4.7): a film with a play, a series with
 * plays of enough different episodes. A mark that is there stays as it is. Returns the marks written or moved.
 */
export async function applyMarks(db: HouseholdDb): Promise<number> {
  const pending = await db
    .select({
      itemId: outsideItems.id,
      titleId: titles.imdbId,
      type: titles.type,
      viewerId: outsideSources.viewerId,
      sourceId: outsideSources.id,
      latest: sql`max(${outsidePlays.watchedAt})`.mapWith(outsidePlays.watchedAt),
      episodes: sql<number>`count(distinct (${outsidePlays.season}, ${outsidePlays.episode}))
        filter (where ${outsidePlays.season} is not null)`.mapWith(Number),
    })
    .from(outsideItems)
    .innerJoin(outsideSources, eq(outsideSources.id, outsideItems.sourceId))
    .innerJoin(titles, eq(titles.imdbId, outsideItems.titleId))
    .innerJoin(outsidePlays, eq(outsidePlays.itemId, outsideItems.id))
    .where(notExists(db.select({ one: sql`1` }).from(outsideMarks).where(eq(outsideMarks.itemId, outsideItems.id))))
    .groupBy(outsideItems.id, titles.imdbId, outsideSources.id)
    .orderBy(asc(outsideItems.id));

  let written = 0;
  for (const { itemId, titleId, type, viewerId, sourceId, latest, episodes } of pending) {
    if (type === 'series' && episodes < params.outside_series_min_episodes) continue;
    written += await db.transaction(async (tx) => {
      if (!(await takeTurn(tx, sourceId, titleId))) return 0;
      const recorded = await tx.insert(outsideMarks).values({ itemId }).onConflictDoNothing().returning();
      if (!recorded.length) return 0;
      // Written once by another source of theirs and gone since: the viewer took it back, and it stays back
      const [before] = await tx
        .select({ id: outsideItems.id })
        .from(outsideMarks)
        .innerJoin(outsideItems, eq(outsideItems.id, outsideMarks.itemId))
        .innerJoin(outsideSources, eq(outsideSources.id, outsideItems.sourceId))
        .where(sameElsewhere(viewerId, titleId, itemId))
        .limit(1);
      const standing = await tx.$count(
        externalWatches,
        and(eq(externalWatches.titleId, titleId), eq(externalWatches.viewerId, viewerId)),
      );
      if (before || standing) return 0;
      const made = await tx
        .insert(externalWatches)
        .values({ titleId, viewerId, createdAt: latest, outsideSourceId: sourceId })
        .onConflictDoNothing()
        .returning();
      return made.length;
    });
  }
  return written + (await moveMarks(db));
}

// SPEC §4.7, a rating out of ten as an answer. Never `favourite`, which doubles a title's weight (SPEC §5.3)
export const answerOf = (rating: number) =>
  rating >= 9 ? 'loved' : rating >= 7 ? 'liked' : rating >= 5 ? 'fine' : 'disliked';

/**
 * Writes each rating that is new or has changed at its source as the viewer's answer of that day. A later answer of
 * theirs stands, and the rating is not tried again until it changes. A new value of the same date changes only the answer
 * this source wrote. Returns the answers written.
 */
export async function applyRatings(db: HouseholdDb): Promise<number> {
  const pending = await db
    .select({
      itemId: outsideItems.id,
      titleId: titles.imdbId,
      viewerId: outsideSources.viewerId,
      sourceId: outsideSources.id,
      rating: outsideRatings.rating,
      ratedAt: outsideRatings.ratedAt,
      appliedAt: outsideRatings.appliedAt,
    })
    .from(outsideRatings)
    .innerJoin(outsideItems, eq(outsideItems.id, outsideRatings.itemId))
    .innerJoin(outsideSources, eq(outsideSources.id, outsideItems.sourceId))
    .innerJoin(titles, eq(titles.imdbId, outsideItems.titleId))
    .where(
      and(
        eq(outsideSources.ratings, true),
        or(isNull(outsideRatings.appliedAt), gt(outsideRatings.ratedAt, outsideRatings.appliedAt), and(eq(outsideRatings.revalued, true), eq(outsideRatings.ratedAt, outsideRatings.appliedAt))),
      ),
    )
    .orderBy(asc(outsideRatings.ratedAt), asc(outsideItems.id));

  let written = 0;
  for (const { itemId, titleId, viewerId, sourceId, rating, ratedAt, appliedAt } of pending) {
    written += await db.transaction(async (tx) => {
      if (!(await takeTurn(tx, sourceId, titleId))) return 0;
      // Locked, so that the answer recorded as replaced is the one written over
      const [standing] = await tx
        .select()
        .from(titleOpinions)
        .where(and(eq(titleOpinions.titleId, titleId), eq(titleOpinions.viewerId, viewerId)))
        .for('update');
      const applied = () => tx.update(outsideRatings).set({ appliedAt: ratedAt, revalued: false }).where(eq(outsideRatings.itemId, itemId));
      // Only the value is new, so it wins over nothing but what this source itself wrote (SPEC §4.7)
      if (appliedAt?.getTime() === ratedAt.getTime()) {
        const corrected = !!standing && (await correctAnswer(tx, sourceId, standing, answerOf(rating)));
        await followRating(tx, itemId, answerOf(rating), ratedAt);
        await applied();
        return Number(corrected);
      }
      // Applied by another source of theirs and gone since: the viewer took the answer back
      const [before] = standing
        ? []
        : await tx
            .select({ id: outsideItems.id })
            .from(outsideRatings)
            .innerJoin(outsideItems, eq(outsideItems.id, outsideRatings.itemId))
            .innerJoin(outsideSources, eq(outsideSources.id, outsideItems.sourceId))
            .where(and(sameElsewhere(viewerId, titleId, itemId), sql`${outsideRatings.appliedAt} >= ${ratedAt.toISOString()}`))
            .limit(1);
      const stored =
        !before &&
        (await loadOpinion(
          tx, {
            titleId,
            viewerId,
            opinion: answerOf(rating),
            createdAt: ratedAt,
            updatedAt: ratedAt,
            confirmedAt: ratedAt,
            givenBy: null,
          },
        ));
      if (stored) await recordReplaced(tx, { itemId, sourceId, titleId, viewerId }, standing);
      await followRating(tx, itemId, answerOf(rating), ratedAt);
      await applied();
      return Number(stored);
    });
  }
  return written;
}

/**
 * Of an answer: that a source wrote it and nobody has changed it since. An answer given or confirmed here has a time of
 * its own, or a giver. For a `where` alone: as a selected field Drizzle would leave out the names of its tables.
 */
export const sourceWritten = sql<boolean>`(
  ${titleOpinions.givenBy} is null
  and coalesce(${titleOpinions.confirmedAt}, ${titleOpinions.updatedAt}) = ${titleOpinions.updatedAt}
  and exists (
    select 1 from ${outsideRatings}
    join ${outsideItems} on ${outsideItems.id} = ${outsideRatings.itemId}
    join ${outsideSources} on ${outsideSources.id} = ${outsideItems.sourceId}
    where ${outsideItems.titleId} = ${titleOpinions.titleId}
      and ${outsideSources.viewerId} = ${titleOpinions.viewerId}
      and ${outsideRatings.appliedAt} = ${titleOpinions.updatedAt}
  )
)`;

/** The titles with an answer that a source wrote: what stralgo sent for one is neither changed nor taken back by it. */
export async function readSourceTitles(db: HouseholdDb): Promise<Set<string>> {
  const rows = await db.selectDistinct({ titleId: titleOpinions.titleId }).from(titleOpinions).where(sourceWritten);
  return new Set(rows.map(({ titleId }) => titleId));
}

/** Each source of the viewer, the latest first, with what became of its items. */
export async function listSources(db: HouseholdDb, viewerId: number) {
  const sources = await db
    .select()
    .from(outsideSources)
    .where(eq(outsideSources.viewerId, viewerId))
    .orderBy(sql`${outsideSources.id} desc`);
  const ids = sources.map(({ id }) => id);
  const outcomes = await db
    .select({ sourceId: outsideItems.sourceId, outcome: outsideItems.outcome, count: count() })
    .from(outsideItems)
    .where(inArray(outsideItems.sourceId, ids))
    .groupBy(outsideItems.sourceId, outsideItems.outcome);
  const marks = await db
    .select({ sourceId: externalWatches.outsideSourceId, count: count() })
    .from(externalWatches)
    .where(inArray(externalWatches.outsideSourceId, ids))
    .groupBy(externalWatches.outsideSourceId);
  const ratings = await db
    .select({ sourceId: outsideItems.sourceId, count: count() })
    .from(outsideRatings)
    .innerJoin(outsideItems, eq(outsideItems.id, outsideRatings.itemId))
    .where(and(inArray(outsideItems.sourceId, ids), isNotNull(outsideRatings.appliedAt)))
    .groupBy(outsideItems.sourceId);
  // The titles another source of theirs names too, by id or by name, year and type
  const { rows: shared } = await db.execute<{ source_id: number; count: number }>(sql`
    with items as (
      select i.* from ${outsideItems} i join ${outsideSources} s on s.id = i.source_id where s.viewer_id = ${viewerId}
    ), named as (
      select id, source_id, 'imdb' as by, imdb_id as value, true as counts from items where imdb_id is not null
      union all select id, source_id, 'title', title_id, true from items where title_id is not null
      union all select id, source_id, 'tmdb', json_build_array(tmdb_id, type)::text, true from items where tmdb_id is not null and type is not null
      union all select id, source_id, 'name', json_build_array(name, year, type)::text, imdb_id is null and tmdb_id is null from items
    ), shared as (
      select by, value from named group by by, value having count(distinct source_id) > 1
    )
    select source_id, count(distinct id)::int as count from named join shared using (by, value) where counts group by source_id`);

  return sources.map((source) => {
    const of = (outcome: Item['outcome']) =>
      outcomes.find((one) => one.sourceId === source.id && one.outcome === outcome)?.count ?? 0;
    return {
      ...source,
      matched: of('matched'),
      unmatched: of('unmatched'),
      waiting: of('waiting'),
      marks: marks.find((one) => one.sourceId === source.id)?.count ?? 0,
      ratingsTaken: ratings.find((one) => one.sourceId === source.id)?.count ?? 0,
      elsewhere: shared.find((one) => one.source_id === source.id)?.count ?? 0,
    };
  });
}

export const readUnmatched = (db: HouseholdDb, viewerId: number) =>
  db
    .selectDistinct({ name: outsideItems.name, year: outsideItems.year })
    .from(outsideItems)
    .innerJoin(outsideSources, eq(outsideSources.id, outsideItems.sourceId))
    .where(and(eq(outsideSources.viewerId, viewerId), eq(outsideItems.outcome, 'unmatched')))
    .orderBy(asc(outsideItems.name), asc(outsideItems.year));

/**
 * Removes a source of the viewer and what it brought (SPEC §4.7): the marks it still owns, and the answers it wrote that
 * nobody has changed and that no other source of theirs holds, what they replaced coming back. A mark that another
 * source of theirs has the plays for is that one's to write, with the next run of the job. Returns false where the viewer
 * has no such source.
 */
export const removeSource = (db: HouseholdDb, viewerId: number, sourceId: number) =>
  db.transaction(async (tx) => {
    const source = and(eq(outsideSources.id, sourceId), eq(outsideSources.viewerId, viewerId));
    const [found] = await tx.select({ id: outsideSources.id }).from(outsideSources).where(source).for('update');
    if (!found) return false;
    // The writers of one title's answers take turns, here all of the source's titles at once
    await tx.execute(sql`
      select 1 from ${titles}
      where ${titles.imdbId} in (select title_id from ${outsideItems} where source_id = ${sourceId})
      order by ${titles.imdbId} for no key update`);
    await undoRatings(tx, viewerId, sourceId);
    await tx.execute(sql`
      delete from ${outsideMarks} using ${outsideItems} i, ${outsideSources} s, ${externalWatches} w
      where i.id = ${outsideMarks.itemId} and s.id = i.source_id and s.viewer_id = ${viewerId} and s.id <> ${sourceId}
        and w.title_id = i.title_id and w.viewer_id = ${viewerId} and w.outside_source_id = ${sourceId}`);
    await tx.delete(outsideSources).where(source);
    return true;
  });
