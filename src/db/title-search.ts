import { desc, sql, type SQLWrapper } from 'drizzle-orm';
import { getDb } from './index.js';
import { imdbRatings, titles } from './schema/index.js';

// The letters that no decomposition reaches
const letters = (text: SQLWrapper) =>
  sql`translate(replace(replace(replace(${text}, 'ß', 'ss'), 'æ', 'ae'), 'œ', 'oe'), 'øłđ', 'old')`;

// Lower case, without accents and apostrophes, every other run of punctuation as one space. Built in, no extension
const fold = (text: SQLWrapper | string) =>
  sql<string>`btrim(regexp_replace(${letters(sql`regexp_replace(normalize(lower(${text}), NFD), '[\\u0300-\\u036f''’\`]', '', 'g')`)}, '[^[:alnum:]]+', ' ', 'g'))`;

/** Titles of the pool whose name holds the query: the name itself first, then those that start with it. */
export async function searchTitles(query: string, limit: number): Promise<string[]> {
  const db = getDb();
  const names = db.select({ titleId: titles.imdbId, folded: fold(titles.name).as('folded') }).from(titles).as('names');
  // In a subquery, so that the query is folded once
  const wanted = sql`(select ${fold(query)})`;
  const found = await db
    .select({ titleId: names.titleId })
    .from(names)
    .leftJoin(imdbRatings, sql`${imdbRatings.imdbId} = ${names.titleId}`)
    .where(sql`${wanted} <> '' and position(${wanted} in ${names.folded}) > 0`)
    .orderBy(
      desc(sql`${names.folded} = ${wanted}`),
      desc(sql`starts_with(${names.folded}, ${wanted})`),
      desc(sql`position(' ' || ${wanted} in ' ' || ${names.folded}) > 0`),
      sql`${imdbRatings.voteCount} desc nulls last`,
      names.titleId,
    )
    .limit(limit);
  return found.map(({ titleId }) => titleId);
}
