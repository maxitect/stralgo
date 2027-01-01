import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { type homeRows, type installedRows, titleType } from '../db/schema/index.js';
import { splitRowId } from '../engine/rows.js';
import { shelfRowId } from '../engine/shelves.js';

// Films first. Both share one name, because Stremio adds the type to the name it shows
const split = (id: string, name: string) => titleType.enumValues.map((type) => ({ id: splitRowId(id, type), type, name }));

/** The household's own row, which the engine does not fill (SPEC §2.3). */
export const PICKED_ROW = 'picked';

/** The rows this household sees, in home-board order (SPEC §2.3). */
export function householdRows({ viewers, rows, curator }: Pick<z.infer<typeof configSchema>, 'viewers' | 'rows' | 'curator'>) {
  const single = viewers.length === 1;
  return [
    // What the household put there itself. It holds films and series, and stays empty until a title is added
    { id: PICKED_ROW, type: 'movie' as const, name: rows.picked },
    ...(single ? [] : split('for-us', rows.shared)),
    // Mixed, like `because`
    ...(curator.enabled ? [{ id: 'picks', type: 'movie' as const, name: rows.picks }] : []),
    ...viewers.flatMap(({ slug, name }) =>
      split(`for-${slug}`, (single ? rows.single : rows.viewer).replaceAll('{name}', () => name)),
    ),
    // It holds films and series, and a catalog declares one type
    { id: 'because', type: 'movie' as const, name: rows.because },
  ];
}

/** An all-time favourite that has a row to offer: what it is called, and who calls it that. */
export type Favourite = { key: string; name: string; viewers: string[] };

type Type = (typeof titleType.enumValues)[number];
type Stored = Omit<typeof homeRows.$inferSelect, 'householdId'>;

export type BoardRow = {
  id: string;
  type: Type;
  name: string;
  on: boolean;
  /** Set on a favourite's row: the slugs of the viewers who have the favourite. */
  favourite?: string[];
};

const listed = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!);

/** A favourite's name, with what it is where another has the same: a studio and a channel often do. */
function toldApart({ key, name }: Favourite, favourites: readonly Favourite[]) {
  const kind = /^(person|studio|channel)-\d+$/.exec(key)?.[1];
  return kind && favourites.some((other) => other.key !== key && other.name === name) ? `${name} (${kind})` : name;
}

/** A favourite that every viewer has is named for no one (SPEC §2.3). */
function favouriteRow(
  { key, name, viewers }: Favourite,
  household: Parameters<typeof householdRows>[0]['viewers'],
  stored: Stored | undefined,
): BoardRow {
  const mine = household.filter(({ slug }) => viewers.includes(slug));
  return {
    id: shelfRowId(key),
    // A channel airs series alone. What the catalog declares once it was on is stored
    type: stored?.type ?? (key.startsWith('channel-') ? 'series' : 'movie'),
    name: mine.length === household.length ? name : `${name} for ${listed(mine.map((viewer) => viewer.name))}`,
    on: stored?.shown ?? false,
    favourite: mine.map(({ slug }) => slug),
  };
}

/**
 * Every row there can be, in the order of the home board (SPEC §8.3): as the admin arranged them, and where nothing is
 * stored the main rows on, in their own order, and the favourites' off, below them. `favourites` come oldest first.
 */
export function boardRows(
  config: Parameters<typeof householdRows>[0],
  favourites: readonly Favourite[],
  stored: readonly Stored[],
): BoardRow[] {
  const byId = new Map(stored.map((row) => [row.rowId, row]));
  const main: BoardRow[] = householdRows(config).map((row) => ({ ...row, on: byId.get(row.id)?.shown ?? true }));
  const all = [...main, ...favourites.map((one) => favouriteRow({ ...one, name: toldApart(one, favourites) }, config.viewers, byId.get(shelfRowId(one.key))))];
  const at = (row: BoardRow) => byId.get(row.id)?.position;
  const ordered = all.filter((row) => at(row) != null).sort((a, b) => at(a)! - at(b)! || a.id.localeCompare(b.id));
  for (const [index, row] of all.entries()) {
    if (at(row) != null) continue;
    // A main row that came later goes after the one it follows of itself, a favourite's to the end
    const before = row.favourite ? ordered.at(-1) : all[index - 1];
    ordered.splice(before ? ordered.indexOf(before) + 1 : 0, 0, row);
  }
  return ordered;
}

/**
 * The board with the row one place up (-1) or down (1). A row that is on passes those that are off, which nobody sees,
 * to the next one that is on.
 */
export function movedRow(rows: readonly BoardRow[], id: string, by: -1 | 1): BoardRow[] {
  const from = rows.findIndex((row) => row.id === id);
  const row = rows[from];
  if (!row) return [...rows];
  let to = from + by;
  while (row.on && rows[to] && !rows[to]!.on) to += by;
  return rows[to] ? rows.toSpliced(from, 1).toSpliced(to, 0, row) : [...rows];
}

/**
 * The ids in their order, with the rows that have a place but are not there now (a curator switched off, a viewer or a
 * favourite gone) each after the one it followed, so that they come back to where they were.
 */
export function placesOf(rows: readonly BoardRow[], stored: readonly Stored[]): string[] {
  const ids = rows.map((row) => row.id);
  const before = stored.filter((row) => row.position != null).sort((a, b) => a.position! - b.position!);
  for (const [index, { rowId }] of before.entries()) {
    if (!ids.includes(rowId)) ids.splice(index ? ids.indexOf(before[index - 1]!.rowId) + 1 : 0, 0, rowId);
  }
  return ids;
}

type Installed = Pick<typeof installedRows.$inferSelect, 'rowId' | 'name'>;

/**
 * What differs between the rows that are on and those Stremio holds (SPEC §8.3). One that Stremio holds and that is off
 * is empty there, and so not shown: it needs no upgrade.
 */
export function upgradeState(on: readonly BoardRow[], installed: readonly Installed[]) {
  const held = new Map(installed.map((row) => [row.rowId, row.name]));
  const shown = new Set(on.map((row) => row.id));
  const lacks = on.filter((row) => !held.has(row.id));
  const renamed = on.filter((row) => held.has(row.id) && held.get(row.id) !== row.name);
  const common = installed.map((row) => row.rowId).filter((id) => shown.has(id));
  const reordered = on.filter((row) => held.has(row.id)).some((row, index) => row.id !== common[index]);
  return { lacks, renamed, reordered, needed: lacks.length > 0 || renamed.length > 0 || reordered };
}
