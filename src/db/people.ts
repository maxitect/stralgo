import { and, asc, countDistinct, desc, eq, inArray, isNotNull, isNull, ne, notInArray, or, type SQL, sql } from 'drizzle-orm';
import { notLatelyGone } from './tmdb-data.js';
import { params } from '../engine/params.js';
import { namedRoles, type tallyRoles } from '../engine/roles.js';
import { getDb, type HouseholdDb } from './index.js';
import { CAST_SHOWN } from './title-facts.js';
import { imdbRatings, libraryItems, people, personRoleTallies, personTastes, titleGenres, titlePeople, titles, viewers } from './schema/index.js';

/** The people the active viewers love, or name an all-time favourite (SPEC §5.3). */
export const readFavourites = (db: HouseholdDb) =>
  db
    .select({ viewerId: personTastes.viewerId, personId: personTastes.personId, name: people.name, answer: personTastes.answer })
    .from(personTastes)
    .innerJoin(people, eq(people.id, personTastes.personId))
    .innerJoin(viewers, eq(viewers.id, personTastes.viewerId))
    .where(and(eq(viewers.active, true), inArray(personTastes.answer, ['favourite', 'love'])))
    .orderBy(asc(viewers.position), asc(people.name), asc(people.id));

// Guests are left out (SPEC §5.3): a spot on a talk show is not what a person is known for
const asMoreThanGuest = or(ne(titlePeople.role, 'cast'), sql`coalesce(${titlePeople.billingOrder}, 0) < ${params.guest_billing_order}`);

export async function isKnownPerson(personId: number): Promise<boolean> {
  const found = await getDb().select({ id: people.id }).from(people).where(eq(people.id, personId));
  return found.length > 0;
}

export async function readNames(personIds: number[]): Promise<Map<number, string>> {
  const found = await getDb().select().from(people).where(inArray(people.id, personIds));
  return new Map(found.map(({ id, name }) => [id, name]));
}

/** Each person's titles, guest spots aside, the most voted first: what tells two people of one name apart. */
export async function readKnownTitles(personIds: number[]) {
  const found = await getDb()
    .selectDistinct({
      personId: titlePeople.personId,
      titleId: titles.imdbId,
      name: titles.name,
      votes: sql<number>`coalesce(${imdbRatings.voteCount}, 0)`.as('votes'),
    })
    .from(titlePeople)
    .innerJoin(titles, eq(titles.imdbId, titlePeople.titleId))
    .leftJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId))
    .where(and(inArray(titlePeople.personId, personIds), asMoreThanGuest))
    .orderBy(sql`votes desc`, asc(titles.imdbId));
  return Map.groupBy(found, (row) => row.personId);
}

const titlesWhere = (condition: SQL) => sql<number>`count(distinct ${titlePeople.titleId}) filter (where ${condition})`.mapWith(Number);

/** The portrait of each who has one, with what says whether they are known by face, guest spots aside. */
export const readPortraits = (personIds: number[]) =>
  getDb()
    .select({
      personId: people.id,
      profilePath: people.profilePath,
      titles: countDistinct(titlePeople.titleId),
      cast: titlesWhere(sql`${titlePeople.role} = 'cast'`),
      behind: titlesWhere(sql`${titlePeople.role} <> 'cast'`),
      topBilled: titlesWhere(sql`${titlePeople.role} = 'cast' and ${titlePeople.billingOrder} < ${params.taste_face_top_billed}`),
    })
    .from(people)
    .innerJoin(titlePeople, eq(titlePeople.personId, people.id))
    .where(and(inArray(people.id, personIds), isNotNull(people.profilePath), asMoreThanGuest))
    .groupBy(people.id);

/**
 * Those TMDB never told about, those most likely to be shown first: the ones _Tastes_ can ask about (answered
 * about, in the library or in enough titles), then the makers and first of the cast of titles that can reach a row, then
 * the rest. Within each, those of most titles first, guest spots aside.
 */
export async function readUnasked(db: HouseholdDb, limit: number): Promise<number[]> {
  const answered = sql`exists (select 1 from ${personTastes} where ${personTastes.personId} = ${people.id})`;
  const inLibrary = sql`exists (select 1 from ${libraryItems} where ${libraryItems.titleId} = ${titlePeople.titleId})`;
  const onTastes = sql`${answered} or count(distinct ${titlePeople.titleId}) >= ${params.taste_photo_min_titles} or coalesce(bool_or(${inLibrary}), false)`;
  const onCards = sql`coalesce(bool_or(${imdbRatings.averageRating} >= ${params.quality_floor} and ${imdbRatings.voteCount} >= ${params.min_votes}
    and (${titlePeople.role} <> 'cast' or ${titlePeople.billingOrder} < ${CAST_SHOWN})), false)`;
  const query = db
    .select({ personId: people.id })
    .from(people)
    .leftJoin(titlePeople, and(eq(titlePeople.personId, people.id), asMoreThanGuest))
    .leftJoin(imdbRatings, eq(imdbRatings.imdbId, titlePeople.titleId))
    .where(and(isNull(people.factsFetchedAt), notLatelyGone(people.goneAt)))
    .groupBy(people.id)
    .orderBy(sql`case when ${onTastes} then 0 when ${onCards} then 1 else 2 end`, desc(countDistinct(titlePeople.titleId)), asc(people.id))
    .$dynamic();
  const found = await (limit === Infinity ? query : query.limit(limit));
  return found.map(({ personId }) => personId);
}

/** Everybody TMDB told about and did not lately say it no longer has, with the day it told. */
export const readAsked = () =>
  getDb()
    .select({ personId: people.id, readAt: sql`${people.factsFetchedAt}`.mapWith(people.factsFetchedAt) })
    .from(people)
    .where(and(isNotNull(people.factsFetchedAt), notLatelyGone(people.goneAt)))
    .orderBy(asc(people.id));

type PersonFacts = Pick<typeof people.$inferInsert, 'name' | 'profilePath' | 'imdbId' | 'knownFor'> & {
  tallies: ReturnType<typeof tallyRoles>;
};

/** Stores what TMDB says of a person, or with nothing that it no longer has them, which leaves what is stored. */
export async function writePersonFacts(personId: number, found: PersonFacts | undefined) {
  if (!found) return void (await getDb().update(people).set({ goneAt: sql`now()` }).where(eq(people.id, personId)));
  const { tallies, ...facts } = found;
  await getDb().transaction(async (tx) => {
    await tx
      .update(people)
      .set({ ...facts, profileFetchedAt: sql`now()`, factsFetchedAt: sql`now()`, goneAt: null })
      .where(eq(people.id, personId));
    await tx.delete(personRoleTallies).where(eq(personRoleTallies.personId, personId));
    if (tallies.length) await tx.insert(personRoleTallies).values(tallies.map((one) => ({ personId, ...one })));
  });
}

/**
 * Each person's IMDb id and the line of what they do, such as "Actor, Director". Either is left out where TMDB has none
 * or was not asked yet.
 */
export async function readPeopleFacts(personIds: number[]) {
  const db = getDb();
  const found = await db
    .select({ id: people.id, imdbId: people.imdbId, knownFor: people.knownFor })
    .from(people)
    .where(inArray(people.id, personIds));
  const tallies = Map.groupBy(
    await db.select().from(personRoleTallies).where(inArray(personRoleTallies.personId, personIds)),
    ({ personId }) => personId,
  );
  return new Map(
    found.map(({ id, imdbId, knownFor }) => {
      const line = namedRoles(tallies.get(id) ?? [], knownFor)
        .map((role) => role[0]!.toUpperCase() + role.slice(1))
        .join(', ');
      return [id, { imdbId: imdbId ?? undefined, roles: line || undefined }];
    }),
  );
}

/** Those with most titles, guest spots aside, but for the `excluded`. */
export async function readMostSeenPeople(excluded: number[], limit: number): Promise<number[]> {
  const found = await getDb()
    .select({ personId: titlePeople.personId })
    .from(titlePeople)
    .where(and(notInArray(titlePeople.personId, excluded), asMoreThanGuest))
    .groupBy(titlePeople.personId)
    .orderBy(desc(countDistinct(titlePeople.titleId)), asc(titlePeople.personId))
    .limit(limit);
  return found.map(({ personId }) => personId);
}

// TMDB's genre ids. A voice in a cartoon does not make a comedian
const COMEDY = 35;
const ANIMATION = 16;

/** The performers whose parts are mostly in comedy, most such titles first, but for the `excluded`. */
export async function readComedians(excluded: number[], limit: number): Promise<number[]> {
  const inGenre = (genreId: number) =>
    sql<boolean>`exists (select 1 from ${titleGenres} where ${titleGenres.titleId} = ${titlePeople.titleId} and ${titleGenres.genreId} = ${genreId})`;
  const comedies = sql`count(*) filter (where ${inGenre(COMEDY)} and not ${inGenre(ANIMATION)})`;
  const found = await getDb()
    .select({ personId: titlePeople.personId })
    .from(titlePeople)
    .where(and(notInArray(titlePeople.personId, excluded), eq(titlePeople.role, 'cast'), asMoreThanGuest))
    .groupBy(titlePeople.personId)
    .having(sql`${comedies} >= ${params.taste_comedy_min_titles} and ${comedies} >= ${params.taste_comedy_share}::numeric * count(*)`)
    .orderBy(sql`${comedies} desc`, asc(titlePeople.personId))
    .limit(limit);
  return found.map(({ personId }) => personId);
}

/** Who is in each of the titles, in what role. */
export const readCredits = (titleIds: string[]) =>
  getDb().select().from(titlePeople).where(inArray(titlePeople.titleId, titleIds));

export async function readTitleNames(titleIds: string[]): Promise<Map<string, string>> {
  const found = await getDb()
    .select({ titleId: titles.imdbId, name: titles.name })
    .from(titles)
    .where(inArray(titles.imdbId, titleIds));
  return new Map(found.map(({ titleId, name }) => [titleId, name]));
}
