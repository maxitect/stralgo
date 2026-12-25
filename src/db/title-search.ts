import { asc, count, desc, eq, ilike, sql, type SQLWrapper } from 'drizzle-orm';
import { getDb } from './index.js';
import { companies, imdbRatings, networks, titleCompanies, titleNetworks, titles } from './schema/index.js';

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

/** A name in lower case without accents, runs of space as one, as `searchEntities` compares it. */
export const folded = (name: string) =>
  name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** The studios or channels of titles in the catalogue whose name holds `query`, those of most titles first. */
export async function searchEntities(kind: 'studio' | 'channel', query: string, limit: number): Promise<number[]> {
  const [table, links, id] =
    kind === 'studio'
      ? ([companies, titleCompanies, titleCompanies.companyId] as const)
      : ([networks, titleNetworks, titleNetworks.networkId] as const);
  // The person's own `%`, `_` and `\` are letters to look for, not wildcards
  const pattern = `%${folded(query).replace(/[\\%_]/g, '\\$&')}%`;
  const found = await getDb()
    .select({ id })
    .from(links)
    .innerJoin(table, eq(table.id, id))
    .where(ilike(sql`regexp_replace(normalize(${table.name}, NFD), '[\\u0300-\\u036f]', '', 'g')`, pattern))
    .groupBy(id)
    .orderBy(desc(count()), asc(id))
    .limit(limit);
  return found.map((one) => one.id);
}
