import { and, asc, countDistinct, desc, eq, ilike, inArray, ne, notInArray, or, sql } from 'drizzle-orm';
import { params } from '../engine/params.js';
import { getDb } from './index.js';
import { imdbRatings, people, personTastes, titleGenres, titlePeople, titles, viewers } from './schema/index.js';

/** The people the active viewers love, or name an all-time favourite (SPEC §5.3). */
export const readFavourites = () =>
  getDb()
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

// Accents written apart from their letters, and runs of space as one
const folded = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
const foldedName = sql`regexp_replace(regexp_replace(normalize(${people.name}, NFD), '[\\u0300-\\u036f]', '', 'g'), '\\s+', ' ', 'g')`;

/** The people whose name holds `query`, accents and spacing aside, those in most titles first. */
export async function searchPeople(query: string, limit: number) {
  // The person's own `%`, `_` and `\` are letters to look for, not wildcards
  const pattern = `%${folded(query).replace(/[\\%_]/g, '\\$&')}%`;
  return getDb()
    .select({ personId: people.id, name: people.name, titles: countDistinct(titlePeople.titleId) })
    .from(people)
    .innerJoin(titlePeople, eq(titlePeople.personId, people.id))
    .where(ilike(foldedName, pattern))
    .groupBy(people.id)
    .orderBy(desc(countDistinct(titlePeople.titleId)), asc(people.name), asc(people.id))
    .limit(limit);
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
