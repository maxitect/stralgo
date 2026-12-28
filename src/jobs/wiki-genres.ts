import { eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import {
  imdbRatings,
  titles,
  titleWikidataGenres,
  titleWikipediaCategories,
  titleWikiReads,
  wikidataGenres,
  wikipediaCategories,
} from '../db/schema/index.js';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';
import { BusyError, WIKI_BATCH, type WikiClient, wikiClient } from '../sources/wiki.js';

// Replies in a row that do not parse, after which the service has changed and not one title is odd
const UNREADABLE = 3;
const DAY_MS = 86_400_000;

type Waiting = Pick<typeof titles.$inferSelect, 'imdbId'> & { readAt: Date | null; votes: number | null };
type Found = { titleId: string; item: string | null; genres?: ReadonlyMap<string, string>; categories?: readonly string[] };

/** Whether `--all` was asked for. Any other argument is refused. */
export function parseWikiArgs(args: string[]): boolean {
  return z.array(z.literal('--all')).parse(args).length > 0;
}

/**
 * What to ask about, in requests: the titles never asked about, those most voted first, then those read longest ago.
 * It goes by public facts alone and never by who watched what. The last request is filled up with titles that could
 * wait, so that a title that came in today is never asked about by itself. That it is new here can still be told by
 * whoever keeps all the requests, but not what brought it in.
 */
export function wikiRequests(all: readonly Waiting[], now: Date): string[][] {
  const readAt = (one: Waiting) => one.readAt?.getTime() ?? 0;
  const order = [...all].sort((a, b) => readAt(a) - readAt(b) || (b.votes ?? 0) - (a.votes ?? 0) || a.imdbId.localeCompare(b.imdbId));
  const due = order.filter((one) => readAt(one) < now.getTime() - params.wiki_refresh_days * DAY_MS).length;
  return Array.from({ length: Math.ceil(due / WIKI_BATCH) }, (_, i) =>
    order
      .slice(i * WIKI_BATCH, (i + 1) * WIKI_BATCH)
      .map(({ imdbId }) => imdbId)
      .sort(),
  );
}

/** Asks both services about the titles. A title is without the facts that nobody could name, and keeps what it had. */
async function read(client: WikiClient, titleIds: readonly string[]): Promise<Found[]> {
  const items = await client.fetchItems(titleIds);
  const categories = await client.fetchCategories([...new Set([...items.values()].flatMap(({ article }) => article ?? []))]);
  return titleIds.map((titleId) => {
    const found = items.get(titleId);
    if (!found) return { titleId, item: null };
    const { item, article, genres } = found;
    return { titleId, item, genres, categories: article ? categories.get(article) : [] };
  });
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

/** Makes what the titles are linked to match `pairs`, and says how many links came and went. */
async function link(tx: Tx, table: typeof titleWikidataGenres | typeof titleWikipediaCategories, titleIds: string[], pairs: [string, string | number][]) {
  const [column, type] =
    table === titleWikidataGenres ? [titleWikidataGenres.genreId, sql`text`] : [titleWikipediaCategories.categoryId, sql`integer`];
  const to = sql.identifier(column.name);
  const loaded = sql`unnest(${sql.param(pairs.map(([titleId]) => titleId))}::text[], ${sql.param(pairs.map(([, id]) => id))}::${type}[]) as loaded (title_id, id)`;
  const removed = await tx.execute(sql`
    delete from ${table} as held
    where held.title_id = any(${sql.param(titleIds)}::text[])
      and not exists (select from ${loaded} where loaded.title_id = held.title_id and loaded.id = held.${to})
  `);
  const added = await tx.execute(sql`insert into ${table} (title_id, ${to}) select title_id, id from ${loaded} on conflict do nothing`);
  return (removed.rowCount ?? 0) + (added.rowCount ?? 0);
}

/** Stores what was read of the titles in one write, and says how many of their facts came and went. */
const store = (found: readonly Found[], now: Date) =>
  getDb().transaction(async (tx) => {
    const names = [...new Map(found.flatMap(({ genres = [] }) => [...genres]))].map(([id, name]) => ({ id, name }));
    if (names.length) {
      await tx
        .insert(wikidataGenres)
        .values(names)
        .onConflictDoUpdate({
          target: wikidataGenres.id,
          set: { name: sql`excluded.name` },
          setWhere: sql`${wikidataGenres.name} <> excluded.name`,
        });
    }
    const said = [...new Set(found.flatMap(({ categories = [] }) => categories))];
    const known = () => tx.select().from(wikipediaCategories).where(inArray(wikipediaCategories.name, said));
    const stored = new Set((await known()).map(({ name }) => name));
    const missing = said.filter((name) => !stored.has(name));
    if (missing.length) await tx.insert(wikipediaCategories).values(missing.map((name) => ({ name }))).onConflictDoNothing();
    const ids = new Map((await known()).map(({ id, name }) => [name, id]));

    const read = <Kind extends 'genres' | 'categories'>(kind: Kind) => found.flatMap(({ titleId, [kind]: facts }) => (facts ? [{ titleId, facts }] : []));
    const [ofGenres, ofCategories] = [read('genres'), read('categories')];
    const changed =
      (await link(
        tx,
        titleWikidataGenres,
        ofGenres.map(({ titleId }) => titleId),
        ofGenres.flatMap(({ titleId, facts }) => [...facts.keys()].map((id): [string, string] => [titleId, id])),
      )) +
      (await link(
        tx,
        titleWikipediaCategories,
        ofCategories.map(({ titleId }) => titleId),
        ofCategories.flatMap(({ titleId, facts }) => facts.map((name): [string, number] => [titleId, ids.get(name)!])),
      ));
    await tx
      .insert(titleWikiReads)
      .values(found.map(({ titleId, item }) => ({ titleId, itemId: item, readAt: now })))
      .onConflictDoUpdate({
        target: titleWikiReads.titleId,
        set: { itemId: sql`coalesce(excluded.item_id, ${titleWikiReads.itemId})`, readAt: sql`excluded.read_at` },
      });
    return changed;
  });

const readWaiting = (): Promise<Waiting[]> =>
  getDb()
    .select({ imdbId: titles.imdbId, readAt: titleWikiReads.readAt, votes: imdbRatings.voteCount })
    .from(titles)
    .leftJoin(titleWikiReads, eq(titleWikiReads.titleId, titles.imdbId))
    .leftJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId));

/**
 * Stores Wikidata's genres and the categories of the English Wikipedia of the catalogue's titles (SPEC §4.1). Each
 * request is stored on its own, so that a run that ends early is taken up by the next. When a service refuses more, the
 * run ends, which is a failure only where it read nothing.
 */
export async function wikiGenres(all = false, now = new Date(), client: WikiClient = wikiClient(all ? Infinity : now.getTime() + params.wiki_minutes * 60_000)) {
  const requests = wikiRequests(await readWaiting(), now);
  const counts = { read: 0, written: 0, unknown: 0 };
  let unreadable = 0;
  for (const titleIds of requests) {
    try {
      const found = await read(client, titleIds);
      counts.written += await store(found, now);
      counts.read += found.length;
      counts.unknown += found.filter(({ item }) => !item).length;
      unreadable = 0;
    } catch (error) {
      if (error instanceof BusyError && counts.read) {
        console.log(`wiki-genres: ended early: ${errorMessage(error)}`);
        break;
      }
      const odd = error instanceof z.ZodError || error instanceof SyntaxError;
      if (!odd || ++unreadable >= UNREADABLE || titleIds === requests.at(-1)) throw error;
      console.warn(`wiki-genres: a reply cannot be read, its ${titleIds.length} titles wait: ${errorMessage(error)}`);
    }
  }
  const left = requests.flat().length - counts.read;
  console.log(`wiki-genres: ${counts.read} titles read, ${counts.unknown} without an item, ${counts.written} facts changed, ${left} left`);
  return { rowsRead: counts.read, rowsWritten: counts.written, rowsSkipped: counts.unknown };
}
