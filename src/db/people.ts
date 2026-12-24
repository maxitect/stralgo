import { and, asc, countDistinct, desc, eq, ilike, inArray, sql } from 'drizzle-orm';
import { getDb } from './index.js';
import { favouritePeople, imdbRatings, people, titlePeople, titles, viewers } from './schema/index.js';

type Favourite = Pick<typeof favouritePeople.$inferSelect, 'viewerId' | 'personId'>;

/** The favourites of the active viewers. */
export const readFavourites = () =>
  getDb()
    .select({ viewerId: favouritePeople.viewerId, personId: favouritePeople.personId, name: people.name })
    .from(favouritePeople)
    .innerJoin(people, eq(people.id, favouritePeople.personId))
    .innerJoin(viewers, eq(viewers.id, favouritePeople.viewerId))
    .where(eq(viewers.active, true))
    .orderBy(asc(viewers.position), asc(people.name), asc(people.id));

/** Adds a favourite. One already there is left as it is. */
export async function addFavourite(favourite: Favourite) {
  await getDb().insert(favouritePeople).values(favourite).onConflictDoNothing();
}

export async function removeFavourite({ viewerId, personId }: Favourite) {
  await getDb()
    .delete(favouritePeople)
    .where(and(eq(favouritePeople.viewerId, viewerId), eq(favouritePeople.personId, personId)));
}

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

/** Up to `limit` titles of each person, the most voted first: what tells two people of one name apart. */
export async function readKnownTitles(personIds: number[], limit: number): Promise<Map<number, string[]>> {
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
    .where(inArray(titlePeople.personId, personIds))
    .orderBy(sql`votes desc`, asc(titles.imdbId));
  return new Map(
    [...Map.groupBy(found, (row) => row.personId)].map(([personId, rows]) => [
      personId,
      rows.slice(0, limit).map((row) => row.name),
    ]),
  );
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
