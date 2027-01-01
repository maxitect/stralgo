import { asc, eq, inArray, sql } from 'drizzle-orm';
import { type BoardRow, boardRows, type Favourite, householdRows, movedRow, PICKED_ROW, placesOf } from '../addon/rows.js';
import { isShelfRow, personKey } from '../engine/shelves.js';
import { activeViewers } from './labels.js';
import type { HouseholdDb } from './index.js';
import { latestRun } from './latest-run.js';
import { homeRows, installedRows, titles } from './schema/index.js';
import { readStatedTastes } from './tastes.js';

type Config = Parameters<typeof householdRows>[0];

/** The all-time favourites of the active viewers, the oldest first, so that a new one comes below the others. */
export async function readFavouriteRows(db: HouseholdDb): Promise<(Favourite & { since: Date })[]> {
  const { people, concepts } = await readStatedTastes(db);
  const slugs = new Map((await activeViewers(db)).map(({ id, slug }) => [id, slug]));
  const answers = [
    ...concepts.map((one) => ({ ...one, key: one.concept })),
    ...people.map((one) => ({ ...one, key: personKey(one.personId) })),
  ].flatMap((one) => {
    const slug = slugs.get(one.viewerId);
    // One that was asked about again keeps its first date, and became a favourite at the second
    return one.answer === 'favourite' && slug ? [{ ...one, slug, since: one.confirmedAt ?? one.answeredAt }] : [];
  });
  return Array.from(Map.groupBy(answers, (one) => one.key), ([key, ofKey]) => ({
    key,
    name: ofKey[0]!.name,
    viewers: ofKey.map((one) => one.slug),
    since: new Date(Math.min(...ofKey.map((one) => one.since.getTime()))),
  })).sort((a, b) => a.since.getTime() - b.since.getTime() || a.key.localeCompare(b.key));
}

/** Every row there can be, as the admin arranged them (SPEC §8.3). */
export async function readBoard(db: HouseholdDb, config: Config): Promise<BoardRow[]> {
  return boardRows(config, await readFavouriteRows(db), await db.select().from(homeRows));
}

/**
 * The type a row's catalog is served under, or nothing where the row is off or there is none. It reads no taste, since a
 * client asks for every row in turn: a favourite that is one no more holds nothing from the next rebuild.
 */
export async function servedType(db: HouseholdDb, config: Config, id: string): Promise<BoardRow['type'] | undefined> {
  const [stored] = await db.select().from(homeRows).where(eq(homeRows.rowId, id));
  if (isShelfRow(id)) return stored?.shown ? (stored.type ?? undefined) : undefined;
  return (stored?.shown ?? true) ? householdRows(config).find((row) => row.id === id)?.type : undefined;
}

/** One change after another, so that two cannot mix their places. `work` gets the board as it is then. */
async function change(db: HouseholdDb, config: Config, work: (tx: HouseholdDb, rows: BoardRow[], stored: (typeof homeRows.$inferSelect)[]) => Promise<unknown>) {
  // Read before: a transaction must not wait for a second connection
  const favourites = await readFavouriteRows(db);
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`stralgo.home_rows.${db.household}`}))`);
    const stored = await tx.select().from(homeRows);
    await work(tx, boardRows(config, favourites, stored), stored);
  });
}

/** Stores the place of every row, so that none moves by itself afterwards, as when a favourite is answered again. */
async function writePlaces(tx: HouseholdDb, rows: BoardRow[], stored: (typeof homeRows.$inferSelect)[]) {
  const shown = new Map([...stored.map((row) => [row.rowId, row.shown] as const), ...rows.map((row) => [row.id, row.on] as const)]);
  await tx
    .insert(homeRows)
    .values(placesOf(rows, stored).map((rowId, position) => ({ rowId, shown: shown.get(rowId)!, position })))
    .onConflictDoUpdate({ target: [homeRows.householdId, homeRows.rowId], set: { position: sql`excluded.position` } });
}

/** The type of most of the row's titles. */
async function typeOfRow(db: HouseholdDb, { id, type }: BoardRow): Promise<BoardRow['type']> {
  const items = await latestRun(db, id);
  if (!items.length) return type;
  const found = await db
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
export async function setShown(db: HouseholdDb, config: Config, row: BoardRow, shown: boolean): Promise<void> {
  const type = row.favourite && shown ? await typeOfRow(db, row) : undefined;
  await change(db, config, async (tx, rows, stored) => {
    if (type) await writePlaces(tx, rows, stored);
    await tx
      .insert(homeRows)
      .values({ rowId: row.id, shown, type })
      .onConflictDoUpdate({
        target: [homeRows.householdId, homeRows.rowId],
        set: { shown, ...(type && { type: sql`coalesce(${homeRows.type}, excluded.type)` }) },
      });
  });
}

/** Moves a row one place up (-1) or down (1). */
export const moveRow = (db: HouseholdDb, config: Config, id: string, by: -1 | 1): Promise<void> =>
  change(db, config, (tx, rows, stored) => writePlaces(tx, movedRow(rows, id, by), stored));

/** The rows Stremio holds. Until the admin has said so once, those that an installation had before rows could be chosen. */
export async function readInstalled(db: HouseholdDb, config: Config) {
  const stored = await db.select().from(installedRows).orderBy(asc(installedRows.position));
  // The household's own row came later, so no installation has it until the admin says so
  const before = householdRows(config).filter((row) => row.id !== PICKED_ROW);
  return stored.length ? stored : before.map(({ id, name }, position) => ({ rowId: id, name, position }));
}

/** The admin says the addon was upgraded: Stremio holds the rows that are on. */
export async function saveInstalled(db: HouseholdDb, config: Config): Promise<void> {
  await change(db, config, async (tx, rows) => {
    const on = rows.filter((row) => row.on);
    await tx.delete(installedRows);
    if (on.length) await tx.insert(installedRows).values(on.map(({ id, name }, position) => ({ rowId: id, name, position })));
  });
}
