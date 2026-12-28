import { and, eq, inArray } from 'drizzle-orm';
import type { WikiName } from '../engine/wiki-names.js';
import { getDb } from './index.js';
import { titleWikidataGenres, titleWikipediaCategories, wikidataGenres, wikipediaCategories } from './schema/index.js';

/** Which titles have a genre of Wikidata whose name `wanted` picks, among `titleIds` when they are given. */
export async function readWikidataGenres(wanted: (name: string) => boolean, titleIds?: string[]): Promise<WikiName[]> {
  const db = getDb();
  const names = new Map((await db.select().from(wikidataGenres)).flatMap(({ id, name }) => (wanted(name) ? [[id, name]] : [])));
  const { titleId, genreId } = titleWikidataGenres;
  const rows = await db
    .select()
    .from(titleWikidataGenres)
    .where(and(inArray(genreId, [...names.keys()]), titleIds && inArray(titleId, titleIds)));
  return rows.map((row) => ({ titleId: row.titleId, name: names.get(row.genreId)! }));
}

/** Which titles have an article that Wikipedia files under a category that `wanted` picks. */
export async function readWikipediaCategories(wanted: (name: string) => boolean, titleIds?: string[]): Promise<WikiName[]> {
  const db = getDb();
  const { titleId, categoryId } = titleWikipediaCategories;
  const all = titleIds
    ? await db
        .selectDistinct({ id: wikipediaCategories.id, name: wikipediaCategories.name })
        .from(wikipediaCategories)
        .innerJoin(titleWikipediaCategories, eq(categoryId, wikipediaCategories.id))
        .where(inArray(titleId, titleIds))
    : await db.select().from(wikipediaCategories);
  const names = new Map(all.flatMap(({ id, name }) => (wanted(name) ? [[id, name]] : [])));
  const rows = await db
    .select()
    .from(titleWikipediaCategories)
    .where(and(inArray(categoryId, [...names.keys()]), titleIds && inArray(titleId, titleIds)));
  return rows.map((row) => ({ titleId: row.titleId, name: names.get(row.categoryId)! }));
}
