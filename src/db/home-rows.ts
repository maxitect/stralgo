import { asc, eq, inArray, sql } from 'drizzle-orm';
import { type BoardRow, boardRows, type Favourite, householdRows } from '../addon/rows.js';
import { isShelfRow, personKey } from '../engine/shelves.js';
import { activeViewers } from './labels.js';
import { getDb } from './index.js';
import { latestRun } from './latest-run.js';
import { homeRows, installedRows, titles } from './schema/index.js';
import { readStatedTastes } from './tastes.js';

type Config = Parameters<typeof householdRows>[0];
type Db = Pick<ReturnType<typeof getDb>, 'select'>;

/** The all-time favourites of the active viewers, the oldest first, so that a new one comes below the others. */
export async function readFavouriteRows(): Promise<(Favourite & { answeredAt: Date })[]> {
  const { people, concepts } = await readStatedTastes();
  const slugs = new Map((await activeViewers()).map(({ id, slug }) => [id, slug]));
  const answers = [
    ...concepts.map((one) => ({ ...one, key: one.concept })),
    ...people.map((one) => ({ ...one, key: personKey(one.personId) })),
  ].filter((one) => one.answer === 'favourite');
  return Array.from(Map.groupBy(answers, (one) => one.key), ([key, ofKey]) => ({
    key,
    name: ofKey[0]!.name,
    viewers: ofKey.map((one) => slugs.get(one.viewerId)!),
    answeredAt: new Date(Math.min(...ofKey.map((one) => one.answeredAt.getTime()))),
  })).sort((a, b) => a.answeredAt.getTime() - b.answeredAt.getTime() || a.key.localeCompare(b.key));
}

/** Every row there can be, as the admin arranged them (SPEC §8.3). */
export async function readBoard(config: Config, db: Db = getDb()): Promise<BoardRow[]> {
  const stored = await db.select().from(homeRows);
  return boardRows(config, await readFavouriteRows(), stored);
}

/**
 * The type a row's catalog is served under, or nothing where the row is off or there is none. It reads no taste, since a
 * client asks for every row in turn: a favourite that is one no more holds nothing from the next rebuild.
 */
export async function servedType(config: Config, id: string): Promise<BoardRow['type'] | undefined> {
  const [stored] = await getDb().select().from(homeRows).where(eq(homeRows.rowId, id));
  if (isShelfRow(id)) return stored?.shown ? (stored.type ?? undefined) : undefined;
  return (stored?.shown ?? true) ? householdRows(config).find((row) => row.id === id)?.type : undefined;
}

// One change after another, so that two cannot mix their places
const change = <T>(work: (tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0]) => Promise<T>) =>
  getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('stralgo.home_rows'))`);
    return work(tx);
  });

/** The type of most of the row's titles. */
async function typeOfRow({ id, type }: BoardRow): Promise<BoardRow['type']> {
  const items = await latestRun(id);
  if (!items.length) return type;
  const found = await getDb()
    .select({ type: titles.type })
    .from(titles)
    .where(
      inArray(
        titles.imdbId,
        items.map((item) => item.titleId),
      ),
    );
  return found.filter((one) => one.type === 'series').length * 2 > found.length ? 'series' : 'movie';
}

/** Turns a row on or off. Its type is chosen the first time a favourite's is turned on, and stays. */
export async function setShown(config: Config, row: BoardRow, shown: boolean): Promise<void> {
  const type = row.favourite && shown ? await typeOfRow(row) : undefined;
  await change(async (tx) => {
    await tx
      .insert(homeRows)
      .values({ rowId: row.id, shown, type })
      .onConflictDoUpdate({
        target: homeRows.rowId,
        set: { shown, ...(type && { type: sql`coalesce(${homeRows.type}, excluded.type)` }) },
      });
  });
}

/** Moves a row one place up (-1) or down (1). Every row's place is stored from then on. */
export async function moveRow(config: Config, id: string, by: -1 | 1): Promise<void> {
  await change(async (tx) => {
    const rows = await readBoard(config, tx);
    const from = rows.findIndex((row) => row.id === id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= rows.length) return;
    [rows[from], rows[to]] = [rows[to]!, rows[from]!];
    await tx
      .insert(homeRows)
      .values(rows.map(({ id, on }, position) => ({ rowId: id, shown: on, position })))
      .onConflictDoUpdate({ target: homeRows.rowId, set: { position: sql`excluded.position` } });
  });
}

/** The rows Stremio holds. Until the admin has said so once, those that an installation had before rows could be chosen. */
export async function readInstalled(config: Config) {
  const stored = await getDb().select().from(installedRows).orderBy(asc(installedRows.position));
  return stored.length ? stored : householdRows(config).map(({ id, name }, position) => ({ rowId: id, name, position }));
}

/** The admin says the addon was upgraded: Stremio holds the rows that are on. */
export async function saveInstalled(config: Config): Promise<void> {
  await change(async (tx) => {
    const on = (await readBoard(config, tx)).filter((row) => row.on);
    await tx.delete(installedRows);
    if (on.length) await tx.insert(installedRows).values(on.map(({ id, name }, position) => ({ rowId: id, name, position })));
  });
}
